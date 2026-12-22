// SPDX-License-Identifier: Apache-2.0
// Single shared limits poller and limits-panel.json loader/auto-creator.
import * as herdr from "herdr";
import { python, onWindows } from "./filesystem.js";
import {
  DEFAULT_CODEX_SESSION_WARN_TOKENS,
  defaultLimitsPanelConfig,
  parseLimitsPanelConfig,
  serializeDefaultLimitsPanelConfig,
} from "./limits-config.js";

export const POLL_MS = 180000;
export const SHARED_LIMITS_KEY = "prodsovet.limits.v1";
export const GUARD_TIMEOUT_MS = 5000;
const GUARD_VERSION = 1;
const GUARD_MAX_ENTRIES = 500;
const SAFE_ADDRESS_RE = /^[A-Za-z0-9_.:/-]+$/;
const CODEX_AGENT_KEYS = new Set(["codex", "codex-cli"]);

const DATA_DIR = () => `${herdr.appHome()}/data/prodsovet`;
const CONFIG_FILE = () => `${DATA_DIR()}/limits-panel.json`;
const GUARD_FILE = () => `${DATA_DIR()}/codex-guard.json`;

export function codexWarnLevel(tokens, warnTokens = DEFAULT_CODEX_SESSION_WARN_TOKENS) {
  if (typeof tokens !== "number" || !Number.isFinite(tokens)) return 0;
  if (typeof warnTokens !== "number" || !Number.isFinite(warnTokens) || warnTokens <= 0) return 0;
  if (tokens < warnTokens) return 0;
  let level = Math.floor(warnTokens);
  if (level <= 0) return 0;
  while (level * 2 <= tokens) level *= 2;
  return level;
}

export function formatTokensShort(v) {
  if (typeof v !== "number" || !Number.isFinite(v)) return "0";
  if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `${Math.round(v / 1e3)}k`;
  return `${Math.max(0, Math.round(v))}`;
}

export function expandHomePath(rawPath, home = null) {
  if (typeof rawPath !== "string" || !rawPath.trim()) return "";
  const text = rawPath.trim();
  const base = typeof home === "string" && home ? home.replace(/[/\\]+$/, "") : "";
  if (!base) return text;
  if (text === "~") return base;
  if (text.startsWith("~/") || text.startsWith("~\\")) {
    return base + text.slice(1);
  }
  return text;
}

export function normalizeGuardPath(rawPath) {
  if (typeof rawPath !== "string" || !rawPath.trim()) return "";
  const text = rawPath.trim();
  if (/^[A-Za-z]:(?:[\\/]|$)/.test(text)) {
    const win = text.replace(/\//g, "\\").replace(/\\{2,}/g, "\\");
    return win.length <= 3 ? win.toLowerCase() : win.replace(/\\+$/, "").toLowerCase();
  }
  const collapsed = text.replace(/\/{2,}/g, "/");
  return collapsed.length > 1 ? collapsed.replace(/\/+$/, "") : collapsed;
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error("timeout"));
    }, ms);
    Promise.resolve(promise).then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function hcRun(args, timeout = GUARD_TIMEOUT_MS) {
  const call = typeof herdr.hc === "function"
    ? herdr.hc(args)
    : herdr.exec("hc", args, { timeout });
  return withTimeout(call, timeout);
}

async function resolvePhysicalPath(rawPath, cache, timeout = GUARD_TIMEOUT_MS) {
  if (!rawPath) return "";
  if (cache.has(rawPath)) return cache.get(rawPath);
  const fallback = normalizeGuardPath(rawPath);
  let resolved = fallback;
  if (!onWindows() && typeof herdr.exec === "function") {
    try {
      const r = await withTimeout(herdr.exec("pwd", ["-P"], { cwd: rawPath, timeout }), timeout);
      if (r?.code === 0 && typeof r.stdout === "string" && r.stdout.trim()) {
        resolved = normalizeGuardPath(r.stdout.trimEnd());
      }
    } catch {
      resolved = fallback;
    }
  }
  cache.set(rawPath, resolved);
  return resolved;
}

function parseGuardState(rawText) {
  if (!rawText || typeof rawText !== "string") return {};
  try {
    const parsed = JSON.parse(rawText);
    const src = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed.notified : null;
    if (!src || typeof src !== "object" || Array.isArray(src)) return {};
    const out = {};
    for (const [id, val] of Object.entries(src)) {
      if (typeof id === "string" && id && typeof val === "number" && Number.isFinite(val) && val > 0) {
        out[id] = Math.floor(val);
      }
    }
    return out;
  } catch {
    return {};
  }
}

function serializeGuardState(notified) {
  const entries = Object.entries(notified);
  const capped = entries.length > GUARD_MAX_ENTRIES ? entries.slice(-GUARD_MAX_ENTRIES) : entries;
  const clean = {};
  for (const [id, val] of capped) {
    clean[id] = Math.floor(val);
  }
  return JSON.stringify({ version: GUARD_VERSION, notified: clean }, null, 2) + "\n";
}

function parseHcTerminals(stdout) {
  if (typeof stdout !== "string" || !stdout.trim()) return [];
  try {
    const parsed = JSON.parse(stdout);
    if (Array.isArray(parsed)) return parsed;
    if (parsed && typeof parsed === "object" && Array.isArray(parsed.terminals)) return parsed.terminals;
    return [];
  } catch {
    return [];
  }
}

export async function findCodexTerminal(sessionCwd, terminals, { home = null, resolvePath = null } = {}) {
  if (!Array.isArray(terminals) || !terminals.length || typeof sessionCwd !== "string" || !sessionCwd.trim()) {
    return null;
  }
  const cache = new Map();
  const resolver = resolvePath ?? ((p) => resolvePhysicalPath(p, cache));
  const targetExpanded = expandHomePath(sessionCwd, home);
  const targetPhys = await resolver(targetExpanded);
  if (!targetPhys) return null;

  const byAddr = new Map();
  for (const term of terminals) {
    if (term && typeof term === "object" && typeof term.address === "string" && term.address) {
      byAddr.set(term.address, term);
    }
  }

  for (const term of terminals) {
    if (!term || typeof term !== "object") continue;
    if (term.state && term.state !== "live") continue;
    const agent = typeof term.agent === "string" ? term.agent.trim().toLowerCase() : "";
    if (!CODEX_AGENT_KEYS.has(agent)) continue;
    if (typeof term.address !== "string" || !SAFE_ADDRESS_RE.test(term.address)) continue;
    if (typeof term.cwd !== "string" || !term.cwd.trim()) continue;
    const termPhys = await resolver(expandHomePath(term.cwd, home));
    if (!termPhys || termPhys !== targetPhys) continue;
    const parent = typeof term.parent === "string" ? term.parent.trim() : "";
    if (!parent || !SAFE_ADDRESS_RE.test(parent)) continue;
    const parentTerm = byAddr.get(parent);
    if (parentTerm && parentTerm.state && parentTerm.state !== "live") continue;
    return { address: term.address, parent };
  }
  return null;
}

async function ensureDataDir() {
  const dir = DATA_DIR();
  try {
    if (onWindows()) {
      await herdr.exec(
        "powershell",
        ["-NoProfile", "-Command", "New-Item -ItemType Directory -Force -Path $args[0] | Out-Null", dir],
        { timeout: 8000 },
      );
    } else {
      await herdr.exec("mkdir", ["-p", dir], { timeout: 8000 });
    }
  } catch { /* best effort */ }
}

function spawnIndependent(cx, body) {
  if (cx && typeof cx.spawn === "function") {
    return cx.spawn((acx) => body(acx), { owner: null });
  }
  body(null);
  return { cancel() {}, is_done: () => true };
}

export class LimitsService {
  constructor() {
    this.config = defaultLimitsPanelConfig();
    this.configStatus = "missing";
    this.data = null;
    this.lastAttemptAt = -Infinity;
    this.inFlight = null;
    this.subscribers = new Set();
    this.configReady = false;
  }

  get disabled() {
    return typeof herdr.checking === "function" ? herdr.checking() : false;
  }

  snapshot() {
    if (this.data) return this.data;
    const fromShared = typeof herdr.shared === "function" ? herdr.shared(SHARED_LIMITS_KEY) : null;
    return fromShared && typeof fromShared === "object" ? fromShared : null;
  }

  notifyAll() {
    for (const sub of [...this.subscribers]) {
      try { sub.notify(); } catch { this.subscribers.delete(sub); }
    }
  }

  attach(cx) {
    if (cx && typeof cx.notify === "function") this.subscribers.add(cx);
    if (this.disabled) return;
    if (!this.data) {
      const fromShared = typeof herdr.shared === "function" ? herdr.shared(SHARED_LIMITS_KEY) : null;
      if (fromShared && typeof fromShared === "object") {
        this.data = fromShared;
        if (typeof fromShared.at === "number" && this.lastAttemptAt === -Infinity) {
          this.lastAttemptAt = fromShared.at * 1000;
        }
      }
    }
    if (cx?.timer?.every) {
      cx.timer.every(POLL_MS, (timerCx) => this.refresh(timerCx));
    }
    this.refresh(cx);
  }

  detach(cx) {
    if (cx) this.subscribers.delete(cx);
  }

  async ensureConfig() {
    if (typeof herdr.readTextFile !== "function") {
      this.config = defaultLimitsPanelConfig();
      this.configStatus = "ok";
      return CONFIG_FILE();
    }
    let text = null;
    let readFailed = false;
    try {
      text = await herdr.readTextFile(CONFIG_FILE());
    } catch {
      readFailed = true;
    }
    if (!readFailed && text === null) {
      const initial = serializeDefaultLimitsPanelConfig();
      this.config = defaultLimitsPanelConfig();
      this.configStatus = "ok";
      if (!this.configReady && typeof herdr.writeTextFile === "function") {
        try {
          await ensureDataDir();
          await herdr.writeTextFile(CONFIG_FILE(), initial, null);
          this.configReady = true;
        } catch { /* best effort; keep defaults in memory */ }
      }
      return CONFIG_FILE();
    }
    if (!readFailed) {
      const parsed = parseLimitsPanelConfig(text);
      this.config = parsed.config;
      this.configStatus = parsed.status;
      this.configReady = true;
    }
    return CONFIG_FILE();
  }

  async readGuardFile() {
    if (typeof herdr.readTextFile !== "function") return { raw: null, notified: {} };
    try {
      const raw = await herdr.readTextFile(GUARD_FILE());
      return { raw, notified: parseGuardState(raw) };
    } catch {
      return { raw: null, notified: {} };
    }
  }

  async writeGuardUpdates(updates) {
    if (!Object.keys(updates).length || typeof herdr.writeTextFile !== "function") return;
    await ensureDataDir();
    for (let attempt = 0; attempt < 2; attempt++) {
      const { raw, notified } = await this.readGuardFile();
      let changed = false;
      for (const [id, level] of Object.entries(updates)) {
        const cur = typeof notified[id] === "number" ? notified[id] : 0;
        if (level > cur) {
          notified[id] = level;
          changed = true;
        }
      }
      if (!changed) return;
      try {
        await herdr.writeTextFile(GUARD_FILE(), serializeGuardState(notified), raw);
        return;
      } catch {
        // Retry once on CAS conflict; swallow transient IO failures.
      }
    }
  }

  async checkCodexGuard(snapshot) {
    if (this.disabled || !snapshot || typeof snapshot !== "object") return;
    const heavy = Array.isArray(snapshot.codexHeavy) ? snapshot.codexHeavy : [];
    const warnTokens = this.config?.codexSessionWarnTokens ?? DEFAULT_CODEX_SESSION_WARN_TOKENS;
    if (!heavy.length || !(warnTokens > 0)) return;
    if (typeof herdr.hc !== "function" && typeof herdr.exec !== "function") return;

    try {
      const { notified } = await this.readGuardFile();
      const pending = [];
      for (const entry of heavy) {
        if (!entry || typeof entry !== "object") continue;
        const session = typeof entry.session === "string" ? entry.session.trim() : "";
        const cwd = typeof entry.cwd === "string" ? entry.cwd.trim() : "";
        const tokens = entry.tokens;
        if (!session || !cwd) continue;
        const level = codexWarnLevel(tokens, warnTokens);
        if (level <= 0) continue;
        const prev = typeof notified[session] === "number" ? notified[session] : 0;
        if (level <= prev) continue;
        pending.push({ session, cwd, tokens, level });
      }
      if (!pending.length) return;

      const lsRes = await hcRun(["ls", "--json"], GUARD_TIMEOUT_MS);
      if (lsRes?.code !== 0) return;
      const terminals = parseHcTerminals(lsRes.stdout);
      if (!terminals.length) return;

      const home = typeof herdr.home === "function" ? herdr.home() : null;
      const pathCache = new Map();
      const resolvePath = (p) => resolvePhysicalPath(p, pathCache, GUARD_TIMEOUT_MS);
      const updates = {};

      for (const item of pending) {
        const match = await findCodexTerminal(item.cwd, terminals, { home, resolvePath });
        if (!match) continue;
        const msg = `Сторож Codex: сессия ${match.address} (${item.cwd}) набрала ${formatTokensShort(item.tokens)} входных токенов. Закрой её (hc kill/rm) и следующий раунд веди в новой сессии — правила ролей.`;
        try {
          const sendRes = await hcRun(["send", match.parent, msg], GUARD_TIMEOUT_MS);
          if (sendRes?.code === 0) updates[item.session] = item.level;
        } catch {
          // Transient hc send failure: do not record so next timer tick retries.
        }
      }

      if (Object.keys(updates).length) {
        await this.writeGuardUpdates(updates);
      }
    } catch {
      // Never break the limits poller or UI block when hc is unavailable or fails.
    }
  }

  refresh(cx = null, { force = false } = {}) {
    if (this.disabled) return Promise.resolve(this.snapshot());
    if (this.inFlight) return this.inFlight;
    const now = Date.now();
    if (!force && this.lastAttemptAt > -Infinity && now - this.lastAttemptAt < POLL_MS - 1000) {
      return Promise.resolve(this.snapshot());
    }
    this.lastAttemptAt = now;

    let resolveRun;
    const promise = new Promise((res) => { resolveRun = res; });
    this.inFlight = promise;

    spawnIndependent(cx, async () => {
      try {
        const configPath = await this.ensureConfig();
        const r = await python(
          [`${herdr.appHome()}/mods/prodsovet/limits.py`, "--panel-config", configPath],
          { timeout: 40000 },
        );
        if (r?.code === 0 && typeof r.stdout === "string" && r.stdout.trim()) {
          const parsed = JSON.parse(r.stdout);
          this.data = parsed;
          if (typeof herdr.setShared === "function") {
            herdr.setShared(SHARED_LIMITS_KEY, parsed);
          }
          this.notifyAll();
          await this.checkCodexGuard(parsed);
        }
      } catch {
        // Keep last cached limits snapshot on transient failure.
      } finally {
        if (this.inFlight === promise) this.inFlight = null;
        resolveRun(this.snapshot());
      }
    });

    return promise;
  }
}

export const limitsService = new LimitsService();
