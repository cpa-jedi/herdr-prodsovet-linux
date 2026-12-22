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
export const GUARD_SEND_TIMEOUT_MS = 75000;
const GUARD_CLOCK_SKEW_MS = 5000;
const GUARD_LAUNCH_WINDOW_MS = 120000;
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

function parseGuardFile(rawText) {
  if (rawText === null || rawText === undefined) {
    return { status: "missing", notified: {} };
  }
  if (typeof rawText !== "string" || !rawText.trim()) {
    return { status: "error", notified: {} };
  }
  try {
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { status: "error", notified: {} };
    }
    const src = parsed.notified;
    if (!src || typeof src !== "object" || Array.isArray(src)) {
      return { status: "error", notified: {} };
    }
    const out = {};
    for (const [id, val] of Object.entries(src)) {
      if (typeof id === "string" && id && typeof val === "number" && Number.isFinite(val) && val > 0) {
        out[id] = Math.floor(val);
      }
    }
    return { status: "ok", notified: out };
  } catch {
    return { status: "error", notified: {} };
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

function projectNameFromTerminal(term) {
  const raw = typeof term?.where === "string" ? term.where.trim() : "";
  if (!raw) return "";
  return raw.split(" / ")[0].trim();
}

function toEpochMs(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  return value < 1e11 ? Math.round(value * 1000) : Math.round(value);
}

export async function inspectCodexTerminal(
  sessionCwd,
  terminals,
  { home = null, resolvePath = null, sessionStartedMs = null, getCreatedMs = null } = {},
) {
  const missing = { status: "no-terminal", address: null, parent: null, project: "" };
  if (!Array.isArray(terminals) || !terminals.length || typeof sessionCwd !== "string" || !sessionCwd.trim()) {
    return missing;
  }
  const startMs = toEpochMs(sessionStartedMs);
  if (startMs === null) return missing;

  const cache = new Map();
  const resolver = resolvePath ?? ((p) => resolvePhysicalPath(p, cache));
  const targetExpanded = expandHomePath(sessionCwd, home);
  const targetPhys = await resolver(targetExpanded);
  if (!targetPhys) return missing;

  const byAddr = new Map();
  for (const term of terminals) {
    if (term && typeof term === "object" && typeof term.address === "string" && term.address) {
      byAddr.set(term.address, term);
    }
  }

  const sameCwd = [];
  for (const term of terminals) {
    if (!term || typeof term !== "object") continue;
    if (term.state !== "live") continue;
    const agent = typeof term.agent === "string" ? term.agent.trim().toLowerCase() : "";
    if (!CODEX_AGENT_KEYS.has(agent)) continue;
    if (typeof term.address !== "string" || !SAFE_ADDRESS_RE.test(term.address)) continue;
    if (typeof term.cwd !== "string" || !term.cwd.trim()) continue;
    const termPhys = await resolver(expandHomePath(term.cwd, home));
    if (!termPhys || termPhys !== targetPhys) continue;
    sameCwd.push(term);
  }
  if (!sameCwd.length) return missing;

  const eligible = [];
  for (const term of sameCwd) {
    let createdMs = toEpochMs(term.created_ms);
    if (createdMs === null && typeof getCreatedMs === "function") {
      createdMs = toEpochMs(await getCreatedMs(term.address));
    }
    if (createdMs === null) {
      // Cannot prove whether this Codex terminal existed before the session started.
      return missing;
    }
    if (createdMs - GUARD_CLOCK_SKEW_MS <= startMs && startMs <= createdMs + GUARD_LAUNCH_WINDOW_MS) {
      eligible.push(term);
    }
  }
  // Require an unambiguous match among live Codex terminals started within the launch window.
  if (eligible.length !== 1) return missing;

  const match = eligible[0];
  const project = projectNameFromTerminal(match);
  const parent = typeof match.parent === "string" ? match.parent.trim() : "";
  if (!parent || !SAFE_ADDRESS_RE.test(parent) || parent === match.address) {
    return { status: "no-parent", address: match.address, parent: null, project };
  }
  const parentTerm = byAddr.get(parent);
  if (!parentTerm || parentTerm.state !== "live") {
    return { status: "no-parent", address: match.address, parent: null, project };
  }
  return { status: "matched", address: match.address, parent, project };
}

export async function findCodexTerminal(sessionCwd, terminals, opts = {}) {
  const res = await inspectCodexTerminal(sessionCwd, terminals, opts);
  if (res.status !== "matched") return null;
  return res.project
    ? { address: res.address, parent: res.parent, project: res.project }
    : { address: res.address, parent: res.parent };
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
    this.guardNotified = {};
    this.guardInfo = new Map();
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
    if (typeof herdr.readTextFile !== "function") return { status: "error", raw: null, notified: {} };
    try {
      const raw = await herdr.readTextFile(GUARD_FILE());
      const parsed = parseGuardFile(raw);
      return { status: parsed.status, raw, notified: parsed.notified };
    } catch {
      return { status: "error", raw: null, notified: {} };
    }
  }

  async writeGuardUpdates(updates) {
    if (!Object.keys(updates).length) return true;
    if (typeof herdr.writeTextFile !== "function") return false;
    await ensureDataDir();
    for (let attempt = 0; attempt < 2; attempt++) {
      const state = await this.readGuardFile();
      if (state.status === "error") return false;
      const merged = { ...this.guardNotified };
      for (const [id, val] of Object.entries(state.notified)) {
        const cur = typeof merged[id] === "number" ? merged[id] : 0;
        if (val > cur) merged[id] = val;
      }
      let changed = false;
      for (const [id, level] of Object.entries(updates)) {
        const diskCur = typeof state.notified[id] === "number" ? state.notified[id] : 0;
        if (level > diskCur) {
          const cur = typeof merged[id] === "number" ? merged[id] : 0;
          merged[id] = Math.max(cur, level);
          changed = true;
        }
      }
      if (!changed && state.status === "ok") {
        this.guardNotified = merged;
        return true;
      }
      try {
        await herdr.writeTextFile(GUARD_FILE(), serializeGuardState(merged), state.raw);
        this.guardNotified = merged;
        return true;
      } catch {
        // Retry once on CAS conflict; return false if still failing so caller skips send.
      }
    }
    return false;
  }

  async checkCodexGuard(snapshot) {
    if (this.disabled || !snapshot || typeof snapshot !== "object") return;
    const heavy = Array.isArray(snapshot.codexHeavy) ? snapshot.codexHeavy : [];
    const warnTokens = this.config?.codexSessionWarnTokens ?? DEFAULT_CODEX_SESSION_WARN_TOKENS;
    if (!heavy.length || !(warnTokens > 0)) {
      if (this.guardInfo.size) {
        this.guardInfo.clear();
        this.notifyAll();
      }
      return;
    }
    if (typeof herdr.hc !== "function" && typeof herdr.exec !== "function") return;

    const activeIds = new Set();
    let infoChanged = false;
    const setInfo = (session, info) => {
      const prevInfo = this.guardInfo.get(session);
      if (
        !prevInfo ||
        prevInfo.terminal !== info.terminal ||
        prevInfo.project !== info.project ||
        prevInfo.sent !== info.sent ||
        prevInfo.reason !== info.reason
      ) {
        this.guardInfo.set(session, info);
        infoChanged = true;
      }
    };

    try {
      const state = await this.readGuardFile();
      if (state.status === "error") {
        // File exists but is unreadable/corrupt: never overwrite or spam notifications.
        return;
      }
      for (const [id, val] of Object.entries(state.notified)) {
        const cur = typeof this.guardNotified[id] === "number" ? this.guardNotified[id] : 0;
        if (val > cur) this.guardNotified[id] = val;
      }

      const startedMap =
        snapshot.codexHeavyStartedMs && typeof snapshot.codexHeavyStartedMs === "object" && !Array.isArray(snapshot.codexHeavyStartedMs)
          ? snapshot.codexHeavyStartedMs
          : {};

      const pending = [];
      const lookupOnly = [];
      for (const entry of heavy) {
        if (!entry || typeof entry !== "object") continue;
        const session = typeof entry.session === "string" ? entry.session.trim() : "";
        const cwd = typeof entry.cwd === "string" ? entry.cwd.trim() : "";
        const tokens = entry.tokens;
        if (!session || !cwd) continue;
        activeIds.add(session);
        const level = codexWarnLevel(tokens, warnTokens);
        if (level <= 0) continue;
        const prev = typeof this.guardNotified[session] === "number" ? this.guardNotified[session] : 0;
        const startedMs = toEpochMs(startedMap[session]);
        if (level <= prev) {
          // After restart, resolve terminal/project once for tooltip without re-sending.
          if (!this.guardInfo.has(session)) {
            if (startedMs === null) {
              setInfo(session, { terminal: null, project: "", sent: null, reason: "already-notified" });
            } else {
              lookupOnly.push({ session, cwd, startedMs });
            }
          }
          continue;
        }
        if (startedMs === null) {
          setInfo(session, { terminal: null, project: "", sent: false, reason: "no-terminal" });
          continue;
        }
        pending.push({ session, cwd, tokens, level, startedMs });
      }
      for (const key of [...this.guardInfo.keys()]) {
        if (!activeIds.has(key)) {
          this.guardInfo.delete(key);
          infoChanged = true;
        }
      }
      if (!pending.length && !lookupOnly.length) return;

      const lsRes = await hcRun(["ls", "--json"], GUARD_TIMEOUT_MS);
      if (lsRes?.code !== 0) {
        for (const item of lookupOnly) {
          setInfo(item.session, { terminal: null, project: "", sent: null, reason: "already-notified" });
        }
        return;
      }
      const terminals = parseHcTerminals(lsRes.stdout);
      if (!terminals.length) {
        for (const item of pending) {
          setInfo(item.session, { terminal: null, project: "", sent: false, reason: "no-terminal" });
        }
        for (const item of lookupOnly) {
          setInfo(item.session, { terminal: null, project: "", sent: null, reason: "already-notified" });
        }
        return;
      }

      const home = typeof herdr.home === "function" ? herdr.home() : null;
      const pathCache = new Map();
      const createdCache = new Map();
      const resolvePath = (p) => resolvePhysicalPath(p, pathCache, GUARD_TIMEOUT_MS);
      const getCreatedMs = async (address) => {
        if (createdCache.has(address)) return createdCache.get(address);
        let value = null;
        try {
          const res = await hcRun(["get", address, "--json"], GUARD_TIMEOUT_MS);
          if (res?.code === 0 && typeof res.stdout === "string" && res.stdout.trim()) {
            const parsed = JSON.parse(res.stdout);
            value = toEpochMs(parsed?.created_ms);
          }
        } catch {
          value = null;
        }
        createdCache.set(address, value);
        return value;
      };

      for (const item of lookupOnly) {
        const res = await inspectCodexTerminal(item.cwd, terminals, {
          home,
          resolvePath,
          sessionStartedMs: item.startedMs,
          getCreatedMs,
        });
        setInfo(item.session, {
          terminal: res.address,
          project: res.project || "",
          sent: null,
          reason: "already-notified",
        });
      }

      for (const item of pending) {
        const res = await inspectCodexTerminal(item.cwd, terminals, {
          home,
          resolvePath,
          sessionStartedMs: item.startedMs,
          getCreatedMs,
        });
        if (res.status === "no-terminal") {
          setInfo(item.session, { terminal: null, project: "", sent: false, reason: "no-terminal" });
          continue;
        }
        if (res.status === "no-parent") {
          setInfo(item.session, { terminal: res.address, project: res.project || "", sent: false, reason: "no-parent" });
          continue;
        }

        const project = res.project || "";
        // Persist threshold BEFORE sending so a timeout (possible delivery) or IO failure never spams.
        const prev = typeof this.guardNotified[item.session] === "number" ? this.guardNotified[item.session] : 0;
        if (item.level <= prev) continue;
        this.guardNotified[item.session] = item.level;
        const saved = await this.writeGuardUpdates({ [item.session]: item.level });
        if (!saved) {
          setInfo(item.session, { terminal: res.address, project, sent: false, reason: "send-failed" });
          continue;
        }

        const msg = `⚠ Сторож Codex: сессия ${res.address} (${item.cwd}) набрала ${formatTokensShort(item.tokens)} входных токенов. Каждый следующий шаг в ней дороже прежнего и ест общий лимит Codex. Текущий шаг не прерывай. Когда он закончится, запиши итог и оставшиеся исправления в отчёт или файл задачи. Потом закрой эту сессию и продолжай в новой, дав ей этот файл.`;
        let sent = false;
        let reason = "send-failed";
        try {
          const sendRes = await hcRun(["send", res.parent, msg], GUARD_SEND_TIMEOUT_MS);
          if (sendRes?.code === 0) {
            sent = true;
            reason = "sent";
          }
        } catch {
          // Timeout or transport error may still deliver (draft wait up to 60s): keep recorded threshold.
          sent = null;
          reason = "unconfirmed";
        }
        setInfo(item.session, { terminal: res.address, project, sent, reason });
      }
    } catch {
      // Never break the limits poller or UI block when hc is unavailable or fails.
    } finally {
      if (infoChanged) this.notifyAll();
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
