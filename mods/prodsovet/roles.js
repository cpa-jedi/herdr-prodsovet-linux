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
const PATH_TTL_MS = 15000;
const READY_RETRY_MS = 15000;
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
    this.rulesError = null;
    this.lastLoadedAt = -Infinity;
    this.lastRulesCheckAt = -Infinity;
    this.refreshPromise = null;
    this.writeQueue = Promise.resolve();
    this.writeEpoch = 0;
    this.committing = 0;
    this.subscribers = new Set();
    this.physHomeCache = null; // { raw, path, at }
    this.physPaths = new Map(); // rawPath -> { path, at }
    this.termProjects = new Map();
    this.termInFlight = new Set();
    this.termCwds = new Map(); // address -> { createdMs, cwd }
  }

  get disabled() {
    const checking = typeof herdr.checking === "function" ? herdr.checking() : false;
    return checking || typeof herdr.readTextFile !== "function" || typeof herdr.writeTextFile !== "function";
  }

  register(acx) {
    if (acx && typeof acx.notify === "function") this.subscribers.add(acx);
  }

  unregister(acx) {
    if (acx) this.subscribers.delete(acx);
  }

  notifyAll(extraAcx = null) {
    for (const sub of [...this.subscribers]) {
      try { sub.notify(); } catch { this.subscribers.delete(sub); }
    }
    if (extraAcx && !this.subscribers.has(extraAcx) && typeof extraAcx.notify === "function") {
      try { extraAcx.notify(); } catch { /* view closed */ }
    }
  }

  resetCache() {
    this.physHomeCache = null;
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

  attach(acx = null) {
    this.register(acx);
    if (this.disabled) return;
    if (acx?.timer?.every) {
      acx.timer.every(FOCUS_REFRESH_MS, timerAcx => this.refreshOnFocus(timerAcx));
    }
    this.refresh(acx, { force: true });
  }

  detach(acx = null) {
    this.unregister(acx);
  }

  refreshOnFocus(cx = null) {
    if (this.disabled) return;
    if (herdr.window?.()?.active === false) return;
    if (Date.now() - this.lastLoadedAt < FOCUS_REFRESH_MS) return;
    this.refresh(cx);
  }

  // Returns a Promise that settles only when the file read completes (never resolves to Task).
  // Uses only AsyncContext after await, and discards reads started before a newer commit.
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

    let settle;
    const promise = new Promise(resolve => { settle = resolve; });
    this.refreshPromise = promise;
    const startEpoch = this.writeEpoch;

    const body = async acx => {
      let notifyNeeded = false;
      try {
        let text = null;
        let readFailed = false;
        let readErr = null;
        try {
          text = await herdr.readTextFile(ROLES_FILE());
        } catch (e) {
          readFailed = true;
          readErr = e;
        }
        // Discard stale read if a write commit began or published while reading.
        if (this.writeEpoch !== startEpoch || this.committing > 0) return;
        if (readFailed) {
          this.readOnly = true;
          this.error = "unreadable";
          this.errorMessage = String(readErr?.message ?? readErr);
          this.loaded = true;
          this.lastLoadedAt = Date.now();
          notifyNeeded = true;
        } else {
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
          notifyNeeded = true;
        }
        if (Date.now() - this.lastRulesCheckAt > RULES_CHECK_MS) {
          await this.ensureRulesFile();
          if (this.rulesError) notifyNeeded = true;
        }
      } finally {
        if (this.refreshPromise === promise) this.refreshPromise = null;
        settle(this.data);
        if (notifyNeeded) this.notifyAll(acx);
      }
    };

    if (cx && typeof cx.spawn === "function") {
      try {
        cx.spawn(acx => body(acx));
      } catch {
        if (this.refreshPromise === promise) this.refreshPromise = null;
        settle(this.data);
      }
    } else {
      body(null);
    }
    return promise;
  }

  async ensureRulesFile() {
    if (this.disabled) return false;
    this.lastRulesCheckAt = Date.now();
    const want = R.renderRulesMarkdown({ dataDir: DATA_DIR() });
    if (R.byteLength(want) > R.MAX_BYTES) {
      this.rulesError = L("roles-rules.md exceeds the size limit.", "roles-rules.md превышает допустимый размер.");
      return false;
    }
    let lastErr = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      let current = null;
      try { current = await herdr.readTextFile(RULES_FILE()); } catch (e) {
        this.rulesError = L(`Could not read roles-rules.md: ${e?.message ?? e}`, `Не удалось прочитать roles-rules.md: ${e?.message ?? e}`);
        return false;
      }
      if (current === want) {
        this.rulesError = null;
        return false;
      }
      if (current === null) await ensureDataDir();
      try {
        await herdr.writeTextFile(RULES_FILE(), want, current);
        this.rulesError = null;
        return true;
      } catch (e) {
        lastErr = e;
      }
    }
    this.rulesError = L(`Could not update roles-rules.md: ${lastErr?.message ?? lastErr ?? "CAS conflict"}`, `Не удалось обновить roles-rules.md: ${lastErr?.message ?? lastErr ?? "CAS conflict"}`);
    return false;
  }

  // Serialized key-level operation queue: accepts either static ops or a builder
  // `freshData => ops` evaluated on the fresh disk state at the start of this turn.
  // Never calls notify() inside the CAS try/catch block.
  commit(opsOrBuilder, acx = null) {
    const run = async () => {
      if (this.disabled) throw new Error(L("Roles storage is unavailable.", "Хранилище ролей недоступно."));
      this.committing++;
      let notifyNeeded = false;
      let resolvedOps = typeof opsOrBuilder === "function" ? null : R.coalesceOperations(opsOrBuilder);
      let lastErr = null;
      try {
        for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt++) {
          let diskText = null;
          try {
            diskText = await herdr.readTextFile(ROLES_FILE());
          } catch (e) {
            this.readOnly = true;
            this.error = "unreadable";
            this.errorMessage = String(e?.message ?? e);
            notifyNeeded = true;
            throw new Error(L("Could not read roles.json.", "Не удалось прочитать roles.json."));
          }
          const parsed = R.parseRoles(diskText);
          if (parsed.status === "newer") {
            this.readOnly = true;
            this.error = "newer";
            this.text = diskText;
            this.errorMessage = L(`roles.json uses newer format version ${parsed.version}.`, `roles.json имеет более новую версию формата (${parsed.version}).`);
            notifyNeeded = true;
            throw new Error(this.errorMessage);
          }
          if (parsed.status === "corrupt") {
            this.readOnly = true;
            this.error = "corrupt";
            this.text = diskText;
            this.errorMessage = L("roles.json is invalid; existing file was left untouched.", "Файл roles.json повреждён; файл на диске не перезаписан.");
            notifyNeeded = true;
            throw new Error(this.errorMessage);
          }
          if (resolvedOps === null) {
            resolvedOps = R.coalesceOperations(opsOrBuilder(parsed.data));
          }
          if (!resolvedOps.length) {
            this.data = parsed.data;
            this.text = diskText;
            this.readOnly = false;
            this.error = null;
            this.errorMessage = null;
            this.loaded = true;
            this.lastLoadedAt = Date.now();
            this.writeEpoch++;
            notifyNeeded = true;
            return this.data;
          }
          const nextData = R.applyOperations(parsed.data, resolvedOps);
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
            this.writeEpoch++;
            notifyNeeded = true;
            return nextData;
          }
          if (diskText === null) await ensureDataDir();
          try {
            await herdr.writeTextFile(ROLES_FILE(), nextText, diskText);
          } catch (e) {
            lastErr = e;
            continue;
          }
          this.data = nextData;
          this.text = nextText;
          this.readOnly = false;
          this.error = null;
          this.errorMessage = null;
          this.loaded = true;
          this.lastLoadedAt = Date.now();
          this.writeEpoch++;
          this.invalidateCards();
          notifyNeeded = true;
          return nextData;
        }
        this.error = "write";
        this.errorMessage = String(lastErr?.message ?? lastErr ?? L("Failed to save roles.json after concurrent edits.", "Не удалось сохранить roles.json после одновременной правки."));
        notifyNeeded = true;
        throw new Error(this.errorMessage);
      } finally {
        this.committing--;
        if (notifyNeeded) this.notifyAll(acx);
      }
    };
    const p = this.writeQueue.then(run, run);
    this.writeQueue = p.catch(() => {});
    return p;
  }

  cycleProjectRole(projectKey, agentType, acx = null) {
    return this.commit(freshData => {
      const cur = R.resolveRole(freshData, agentType, projectKey);
      const nextState = R.nextProjectState(cur.projectState);
      return [{ scope: "project", projectKey, agentType, value: nextState }];
    }, acx);
  }

  resolve(agentOrProgram, projKey = null) {
    return R.resolveRole(this.data, agentOrProgram, projKey);
  }

  async physicalPath(rawPath, on = null) {
    if (!rawPath || on != null) return rawPath;
    const cached = this.physPaths.get(rawPath);
    if (cached && Date.now() - cached.at < PATH_TTL_MS) return cached.path;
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
        this.physPaths.set(rawPath, { path: resolved, at: Date.now() });
        return resolved;
      }
    } catch { /* fall through */ }
    return null;
  }

  // Never substitutes raw home() if physical resolution fails.
  async physicalHome() {
    const raw = typeof herdr.home === "function" ? herdr.home() : null;
    if (!raw) return null;
    if (this.physHomeCache && this.physHomeCache.raw === raw && Date.now() - this.physHomeCache.at < PATH_TTL_MS) {
      return this.physHomeCache.path;
    }
    const resolved = await this.physicalPath(raw, null);
    if (!resolved) return null;
    this.physHomeCache = { raw, path: resolved, at: Date.now() };
    return resolved;
  }

  async resolveProjectKey({ cwd, on = null, meta = null }) {
    if (on != null && on !== "") return null;
    const physHome = await this.physicalHome();
    if (!physHome) return null;
    return R.projectKey({ cwd, home: physHome, on, meta });
  }

  inspectTerminalProject(cx, address, rawCwd = null, machine = null, createdMs = null) {
    if (machine != null || (typeof address === "string" && address.includes("/"))) {
      return { status: "remote", projectKey: null };
    }
    const cwdRec = this.termCwds.get(address);
    const fallbackCwd = cwdRec && cwdRec.createdMs === createdMs ? cwdRec.cwd : null;
    const cwd = rawCwd || fallbackCwd || null;
    const cached = this.termProjects.get(address);
    if (cached && cached.createdMs === createdMs && cached.rawCwd === cwd) {
      const ttl = cached.status === "unavailable" ? UNAVAILABLE_RETRY_MS : READY_RETRY_MS;
      if (Date.now() - cached.checkedAt < ttl) return cached;
      if (this.termInFlight.has(address)) return cached;
    }
    if (this.termInFlight.has(address)) return { status: "pending", projectKey: null };
    if (typeof herdr.exec !== "function") return { status: "unavailable", projectKey: null };

    this.termInFlight.add(address);
    const run = async acx => {
      try {
        let effectiveCwd = cwd;
        if (!effectiveCwd) {
          try {
            const det = await hcRun(["get", address, "--json"]);
            if (!det.code && det.stdout) {
              const obj = JSON.parse(det.stdout);
              if (typeof obj?.cwd === "string" && obj.cwd.trim()) {
                effectiveCwd = obj.cwd;
                this.termCwds.set(address, { createdMs, cwd: effectiveCwd });
              }
            }
          } catch { /* fall through */ }
        }
        if (!effectiveCwd) {
          this.termProjects.set(address, { createdMs, rawCwd: null, status: "unavailable", projectKey: null, checkedAt: Date.now() });
          return;
        }
        const physHome = await this.physicalHome();
        const physCwd = await this.physicalPath(effectiveCwd, null);
        if (!physHome || !physCwd) {
          this.termProjects.set(address, { createdMs, rawCwd: effectiveCwd, status: "unavailable", projectKey: null, checkedAt: Date.now() });
          return;
        }
        if (R.isHomePath(physCwd, physHome)) {
          this.termProjects.set(address, { createdMs, rawCwd: effectiveCwd, status: "home", projectKey: null, checkedAt: Date.now() });
          return;
        }
        const meta = await inspectCheckout(herdr.exec, physCwd, null);
        const key = R.projectKey({ cwd: physCwd, home: physHome, on: null, meta });
        const metaRoot = meta?.main || R.stripTrailingDotGit(meta?.repo) || meta?.root;
        const status = key
          ? "ready"
          : R.isHomePath(metaRoot, physHome)
            ? "home"
            : "unavailable";
        this.termProjects.set(address, { createdMs, rawCwd: effectiveCwd, status, projectKey: key, checkedAt: Date.now() });
      } finally {
        this.termInFlight.delete(address);
        this.notifyAll(acx);
      }
    };
    if (cx && typeof cx.spawn === "function") {
      try {
        cx.spawn(acx => run(acx));
      } catch {
        this.termInFlight.delete(address);
      }
    } else {
      run(null);
    }
    return cached && cached.createdMs === createdMs && cached.rawCwd === cwd ? cached : { status: "pending", projectKey: null };
  }
}

export const roles = new RolesService();
