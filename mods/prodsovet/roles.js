// SPDX-License-Identifier: Apache-2.0
// Roles service: CAS-backed read/write of data/prodsovet/roles.json with
// key-level operation queue, maintenance of roles-rules.md, focus-throttled
// reload, and shared physical-path + Git project key resolution.
//
// `herdr` is read as a namespace: test stubs and older hosts without
// readTextFile/writeTextFile/checking keep roles read-only/inactive cleanly.
import * as herdr from "herdr";
import { L } from "./appearance.js";
import { onWindows, localOperation } from "./filesystem.js";
import { inspectCheckout } from "./project-model.js";
import * as R from "./roles-model.js";

const DATA_DIR = () => `${herdr.appHome()}/data/prodsovet`;
const ROLES_FILE = () => `${DATA_DIR()}/roles.json`;
const RULES_FILE = () => `${DATA_DIR()}/roles-rules.md`;

const FOCUS_REFRESH_MS = 2000;
const RULES_CHECK_MS = 60000;
const UNAVAILABLE_RETRY_MS = 15000;
const MAX_CAS_ATTEMPTS = 5;

const hcRun = args => (typeof herdr.hc === "function" ? herdr.hc(args) : herdr.exec("hc", args, { timeout: 10000 }));

async function ensureDataDir() {
  const dir = DATA_DIR();
  try {
    if (onWindows()) {
      await herdr.exec("powershell", ["-NoProfile", "-Command", "New-Item -ItemType Directory -Force -Path $args[0] | Out-Null", dir], { timeout: 8000 });
    } else {
      await herdr.exec("mkdir", ["-p", dir], { timeout: 8000 });
    }
  } catch { /* best effort */ }
}

export class RolesService {
  constructor() {
    this.data = R.emptyRoles();
    this.text = null;
    this.loaded = false;
    this.readOnly = false;
    this.error = null;         // "corrupt" | "newer" | "unreadable" | "write" | null
    this.errorMessage = null;
    this.lastLoadedAt = -Infinity;
    this.lastRulesCheckAt = -Infinity;
    this.refreshPromise = null;
    this.writeQueue = Promise.resolve();
    this.physHomeRaw = null;
    this.physHome = null;
    this.physPaths = new Map();
    this.termProjects = new Map();
    this.termInFlight = new Set();
    this.termCwds = new Map();
  }

  get disabled() {
    const checking = typeof herdr.checking === "function" ? herdr.checking() : false;
    return checking || typeof herdr.readTextFile !== "function" || typeof herdr.writeTextFile !== "function";
  }

  resetCache() {
    this.physHomeRaw = null;
    this.physHome = null;
    this.physPaths.clear();
    this.termProjects.clear();
    this.termInFlight.clear();
    this.termCwds.clear();
  }

  invalidateCards() {
    for (const [addr, info] of this.termProjects.entries()) {
      if (info.status === "unavailable") this.termProjects.delete(addr);
    }
  }

  attach(cx = null) {
    if (this.disabled) return;
    this.refresh(cx, { force: true });
  }

  refreshOnFocus(cx = null) {
    if (this.disabled) return;
    if (herdr.window?.()?.active === false) return;
    if (Date.now() - this.lastLoadedAt < FOCUS_REFRESH_MS) return;
    this.refresh(cx);
  }

  refresh(cx = null, { force = false } = {}) {
    if (this.disabled) {
      this.data = R.emptyRoles();
      this.loaded = true;
      return Promise.resolve(this.data);
    }
    if (!force && this.loaded && Date.now() - this.lastLoadedAt < FOCUS_REFRESH_MS) {
      return Promise.resolve(this.data);
    }
    if (this.refreshPromise) return this.refreshPromise;

    const run = async () => {
      let text = null;
      try {
        text = await herdr.readTextFile(ROLES_FILE());
      } catch (e) {
        this.readOnly = true;
        this.error = "unreadable";
        this.errorMessage = String(e?.message ?? e);
        this.loaded = true;
        this.lastLoadedAt = Date.now();
        cx?.notify?.();
        return this.data;
      }
      const parsed = R.parseRoles(text);
      if (parsed.status === "newer") {
        this.readOnly = true;
        this.error = "newer";
        this.text = text;
        this.errorMessage = L(`roles.json uses newer format version ${parsed.version}.`, `roles.json имеет более новую версию формата (${parsed.version}).`);
      } else if (parsed.status === "corrupt") {
        this.readOnly = true;
        this.error = "corrupt";
        this.text = text;
        this.errorMessage = L("roles.json is invalid; edit or fix it on disk before saving.", "Файл roles.json повреждён — исправь его на диске перед сохранением.");
      } else {
        this.data = parsed.data;
        this.text = text;
        this.readOnly = false;
        this.error = null;
        this.errorMessage = null;
      }
      this.loaded = true;
      this.lastLoadedAt = Date.now();
      if (Date.now() - this.lastRulesCheckAt > RULES_CHECK_MS) {
        this.ensureRulesFile().catch(() => {});
      }
      cx?.notify?.();
      return this.data;
    };

    const p = cx?.spawn ? cx.spawn(() => run()) : run();
    this.refreshPromise = Promise.resolve(p).finally(() => {
      this.refreshPromise = null;
    });
    return this.refreshPromise;
  }

  async ensureRulesFile() {
    if (this.disabled) return false;
    this.lastRulesCheckAt = Date.now();
    const want = R.renderRulesMarkdown({ dataDir: DATA_DIR() });
    if (R.byteLength(want) > R.MAX_BYTES) return false;
    for (let attempt = 0; attempt < 2; attempt++) {
      let current = null;
      try { current = await herdr.readTextFile(RULES_FILE()); } catch { return false; }
      if (current === want) return false;
      if (current === null) await ensureDataDir();
      try {
        await herdr.writeTextFile(RULES_FILE(), want, current);
        return true;
      } catch {
        // Retry once on CAS conflict.
      }
    }
    return false;
  }

  // Serialized key-level operation queue: re-reads before write and on CAS conflict,
  // replaying only this commit's operations without overwriting corrupt/newer files.
  commit(ops, cx = null) {
    const queuedOps = R.coalesceOperations(ops);
    const run = async () => {
      if (this.disabled) throw new Error(L("Roles storage is unavailable.", "Хранилище ролей недоступно."));
      if (!queuedOps.length) return this.data;
      let lastErr = null;
      for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt++) {
        let diskText = null;
        try {
          diskText = await herdr.readTextFile(ROLES_FILE());
        } catch (e) {
          this.readOnly = true;
          this.error = "unreadable";
          this.errorMessage = String(e?.message ?? e);
          cx?.notify?.();
          throw new Error(L("Could not read roles.json.", "Не удалось прочитать roles.json."));
        }
        const parsed = R.parseRoles(diskText);
        if (parsed.status === "newer") {
          this.readOnly = true;
          this.error = "newer";
          this.text = diskText;
          this.errorMessage = L(`roles.json uses newer format version ${parsed.version}.`, `roles.json имеет более новую версию формата (${parsed.version}).`);
          cx?.notify?.();
          throw new Error(this.errorMessage);
        }
        if (parsed.status === "corrupt") {
          this.readOnly = true;
          this.error = "corrupt";
          this.text = diskText;
          this.errorMessage = L("roles.json is invalid; existing file was left untouched.", "Файл roles.json повреждён; файл на диске не перезаписан.");
          cx?.notify?.();
          throw new Error(this.errorMessage);
        }
        const nextData = R.applyOperations(parsed.data, queuedOps);
        const nextText = R.serializeRoles(nextData);
        if (R.byteLength(nextText) > R.MAX_BYTES) {
          throw new Error(L("roles.json exceeds the size limit.", "roles.json превышает допустимый размер."));
        }
        if (diskText !== null && diskText === nextText) {
          this.data = nextData;
          this.text = diskText;
          this.readOnly = false;
          this.error = null;
          this.errorMessage = null;
          this.loaded = true;
          this.lastLoadedAt = Date.now();
          cx?.notify?.();
          return nextData;
        }
        if (diskText === null) await ensureDataDir();
        try {
          await herdr.writeTextFile(ROLES_FILE(), nextText, diskText);
          this.data = nextData;
          this.text = nextText;
          this.readOnly = false;
          this.error = null;
          this.errorMessage = null;
          this.loaded = true;
          this.lastLoadedAt = Date.now();
          this.invalidateCards();
          cx?.notify?.();
          return nextData;
        } catch (e) {
          lastErr = e;
        }
      }
      this.error = "write";
      this.errorMessage = String(lastErr?.message ?? lastErr ?? L("Failed to save roles.json after concurrent edits.", "Не удалось сохранить roles.json после одновременной правки."));
      cx?.notify?.();
      throw new Error(this.errorMessage);
    };
    const p = this.writeQueue.then(run, run);
    this.writeQueue = p.catch(() => {});
    return p;
  }

  resolve(agentOrProgram, projKey = null) {
    return R.resolveRole(this.data, agentOrProgram, projKey);
  }

  async physicalPath(rawPath, on = null) {
    if (!rawPath || on != null) return rawPath;
    if (this.physPaths.has(rawPath)) return this.physPaths.get(rawPath);
    try {
      let resolved = null;
      if (onWindows(on)) {
        const res = await localOperation({ action: "resolve", path: rawPath });
        resolved = res?.path ?? null;
      } else {
        const res = await herdr.exec("pwd", ["-P"], { cwd: rawPath, on, timeout: 8000 });
        if (!res.code) resolved = res.stdout.trimEnd();
      }
      if (resolved) {
        this.physPaths.set(rawPath, resolved);
        return resolved;
      }
    } catch { /* fall through */ }
    return null;
  }

  async physicalHome() {
    const raw = typeof herdr.home === "function" ? herdr.home() : null;
    if (!raw) return null;
    if (this.physHomeRaw === raw && this.physHome) return this.physHome;
    const resolved = await this.physicalPath(raw, null);
    this.physHomeRaw = raw;
    this.physHome = resolved || raw;
    return this.physHome;
  }

  async resolveProjectKey({ cwd, on = null, meta = null }) {
    if (on != null && on !== "") return null;
    const physHome = await this.physicalHome();
    return R.projectKey({ cwd, home: physHome, on, meta });
  }

  inspectTerminalProject(cx, address, rawCwd = null, machine = null) {
    if (machine != null || (typeof address === "string" && address.includes("/"))) {
      return { status: "remote", projectKey: null };
    }
    const cwd = rawCwd || this.termCwds.get(address) || null;
    const cached = this.termProjects.get(address);
    if (cached && cached.rawCwd === cwd) {
      if (cached.status !== "unavailable" || Date.now() - cached.checkedAt < UNAVAILABLE_RETRY_MS) {
        return cached;
      }
    }
    if (this.termInFlight.has(address)) return { status: "pending", projectKey: null };
    if (typeof herdr.exec !== "function") return { status: "unavailable", projectKey: null };

    this.termInFlight.add(address);
    const run = async () => {
      try {
        let effectiveCwd = cwd;
        if (!effectiveCwd) {
          try {
            const det = await hcRun(["get", address, "--json"]);
            if (!det.code && det.stdout) {
              const obj = JSON.parse(det.stdout);
              if (typeof obj?.cwd === "string" && obj.cwd.trim()) {
                effectiveCwd = obj.cwd;
                this.termCwds.set(address, effectiveCwd);
              }
            }
          } catch { /* fall through */ }
        }
        if (!effectiveCwd) {
          this.termProjects.set(address, { rawCwd: null, status: "unavailable", projectKey: null, checkedAt: Date.now() });
          return;
        }
        const physHome = await this.physicalHome();
        const physCwd = await this.physicalPath(effectiveCwd, null);
        if (!physCwd) {
          this.termProjects.set(address, { rawCwd: effectiveCwd, status: "unavailable", projectKey: null, checkedAt: Date.now() });
          return;
        }
        if (R.isHomePath(physCwd, physHome)) {
          this.termProjects.set(address, { rawCwd: effectiveCwd, status: "home", projectKey: null, checkedAt: Date.now() });
          return;
        }
        const meta = await inspectCheckout(herdr.exec, physCwd, null);
        const key = R.projectKey({ cwd: physCwd, home: physHome, on: null, meta });
        const status = key
          ? "ready"
          : R.isHomePath(meta?.main || meta?.root, physHome)
            ? "home"
            : "unavailable";
        this.termProjects.set(address, { rawCwd: effectiveCwd, status, projectKey: key, checkedAt: Date.now() });
      } finally {
        this.termInFlight.delete(address);
        cx?.notify?.();
      }
    };
    if (cx?.spawn) cx.spawn(() => run());
    else run();
    return { status: "pending", projectKey: null };
  }
}

export const roles = new RolesService();
