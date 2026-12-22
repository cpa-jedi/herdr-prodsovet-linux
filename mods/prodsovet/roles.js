// SPDX-License-Identifier: Apache-2.0
// Roles service: CAS-backed read/write of data/prodsovet/roles.json with
// key-level operation queue, maintenance of roles-rules.md, focus-throttled
// reload, and shared physical-path + Git project key resolution.
//
// Shared I/O tasks are spawned with `{ owner: null }` so closing a transient view
// (such as OPEN PROJECT) never cancels shared service state; cancelled tasks are
// also detected via `task.is_done()` and recovered safely.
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

function spawnIndependent(cx, body) {
  if (cx && typeof cx.spawn === "function") {
    return cx.spawn(acx => body(acx), { owner: null });
  }
  body(null);
  return { cancel() {}, is_done: () => true };
}

function parseLiveCoreTerminal(det, expectedAddress) {
  if (!det || typeof det !== "object" || det.code !== 0 || typeof det.stdout !== "string") return null;
  let t;
  try { t = JSON.parse(det.stdout); } catch { return null; }
  if (
    t === null || typeof t !== "object" || Array.isArray(t) ||
    t.address !== expectedAddress ||
    t.state !== "live" ||
    !Number.isSafeInteger(t.created_ms) ||
    typeof t.cwd !== "string" || !R.isAbsolutePath(t.cwd)
  ) return null;
  if ("argv" in t && !Array.isArray(t.argv)) return null;
  if ("labels" in t && t.labels !== null && (typeof t.labels !== "object" || Array.isArray(t.labels))) return null;
  return t;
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
    this.refreshState = null;  // { promise, settle, task, settled }
    this.writeQueue = Promise.resolve();
    this.writeActive = null;   // { task, settled }
    this.writeEpoch = 0;
    this.committing = 0;
    this.subscribers = new Set();
    this.physHomeCache = null; // { raw, path, at }
    this.physPaths = new Map(); // rawPath -> { path, at }
    this.termProjects = new Map();
    this.termInFlight = new Map(); // address -> { gen, task, settled }
    this.termSeq = 0;
    this.termCwds = new Map(); // address -> { createdMs, cwd, at }
  }

  get disabled() {
    const checking = typeof herdr.checking === "function" ? herdr.checking() : false;
    return checking || typeof herdr.readTextFile !== "function" || typeof herdr.writeTextFile !== "function";
  }

  // Compatibility getter for callers/tests inspecting pending refresh.
  get refreshPromise() {
    return this.refreshState?.promise ?? null;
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

  // Releases any shared wait whose underlying task was cancelled without running finally.
  recoverCancelledWaits() {
    if (this.refreshState && !this.refreshState.settled && this.refreshState.task?.is_done?.()) {
      const stale = this.refreshState;
      this.refreshState = null;
      stale.settled = true;
      stale.settle(this.data);
    }
    if (this.writeActive && !this.writeActive.settled && this.writeActive.task?.is_done?.()) {
      const stale = this.writeActive;
      this.writeActive = null;
      stale.settled = true;
      if (stale.entered && !stale.exited) {
        this.committing = Math.max(0, this.committing - 1);
      }
      this.writeEpoch++;
      stale.reject(new Error(L("Role save was cancelled.", "Сохранение роли было отменено.")));
    }
    for (const [addr, entry] of [...this.termInFlight.entries()]) {
      if (!entry.settled && entry.task?.is_done?.()) {
        this.termInFlight.delete(addr);
      }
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
    this.recoverCancelledWaits();
  }

  refreshOnFocus(cx = null) {
    if (this.disabled) return;
    if (herdr.window?.()?.active === false) return;
    if (Date.now() - this.lastLoadedAt < FOCUS_REFRESH_MS) return;
    this.refresh(cx);
  }

  // Returns a Promise that settles only when the file read completes (never resolves to Task).
  // Runs in an owner-independent task (`owner: null`) and recovers if cancelled.
  refresh(cx = null, { force = false } = {}) {
    this.recoverCancelledWaits();
    if (this.disabled) {
      this.data = R.emptyRoles();
      this.loaded = true;
      return Promise.resolve(this.data);
    }
    if (!force && this.loaded && Date.now() - this.lastLoadedAt < FOCUS_REFRESH_MS) {
      return Promise.resolve(this.data);
    }
    if (this.refreshState) return this.refreshState.promise;

    let settle;
    const promise = new Promise(resolve => { settle = resolve; });
    const state = { promise, settle, task: null, settled: false };
    this.refreshState = state;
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
        if (this.refreshState === state) this.refreshState = null;
        state.settled = true;
        settle(this.data);
        if (notifyNeeded) this.notifyAll(acx);
      }
    };

    try {
      state.task = spawnIndependent(cx, body);
    } catch {
      if (this.refreshState === state) this.refreshState = null;
      state.settled = true;
      settle(this.data);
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

  async _executeCommit(opsOrBuilder, acx = null, active = null) {
    if (this.disabled) throw new Error(L("Roles storage is unavailable.", "Хранилище ролей недоступно."));
    this.committing++;
    let notifyNeeded = false;
    const isBuilder = typeof opsOrBuilder === "function";
    const fixedOps = isBuilder ? null : R.coalesceOperations(opsOrBuilder);
    let lastErr = null;
    try {
      for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt++) {
        if (active?.settled) return this.data;
        let diskText = null;
        try {
          diskText = await herdr.readTextFile(ROLES_FILE());
        } catch (e) {
          if (active?.settled) return this.data;
          this.readOnly = true;
          this.error = "unreadable";
          this.errorMessage = String(e?.message ?? e);
          notifyNeeded = true;
          throw new Error(L("Could not read roles.json.", "Не удалось прочитать roles.json."));
        }
        if (active?.settled) return this.data;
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
        // Builder operations (click cycling) are recomputed from fresh data on every CAS attempt;
        // explicit operation arrays (e.g. OPEN PROJECT) replay as-is.
        let multi = false;
        let ops = fixedOps;
        if (isBuilder) {
          const built = opsOrBuilder(parsed.data);
          if (built === "multi") {
            multi = true;
            ops = [];
          } else {
            ops = R.coalesceOperations(built);
          }
        }
        if (!ops.length) {
          this.data = parsed.data;
          this.text = diskText;
          this.readOnly = false;
          this.error = null;
          this.errorMessage = null;
          this.loaded = true;
          this.lastLoadedAt = Date.now();
          this.writeEpoch++;
          notifyNeeded = true;
          return multi ? "multi" : this.data;
        }
        const nextData = R.applyOperations(parsed.data, ops);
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
        if (active?.settled) return this.data;
        try {
          await herdr.writeTextFile(ROLES_FILE(), nextText, diskText);
        } catch (e) {
          lastErr = e;
          continue;
        }
        if (active?.settled) return this.data;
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
      if (!active?.settled) this.committing = Math.max(0, this.committing - 1);
      if (notifyNeeded && !active?.settled) this.notifyAll(acx);
    }
  }

  _enqueueWrite(cx, taskBody) {
    this.recoverCancelledWaits();
    const p = this.writeQueue.then(() => new Promise((resolve, reject) => {
      const active = { task: null, settled: false, reject, entered: false, exited: false };
      this.writeActive = active;
      try {
        active.task = spawnIndependent(cx, async acx => {
          active.entered = true;
          try {
            const res = await taskBody(acx, active);
            if (!active.settled) resolve(res);
          } catch (err) {
            if (!active.settled) reject(err);
          } finally {
            active.exited = true;
            active.settled = true;
            if (this.writeActive === active) this.writeActive = null;
          }
        });
      } catch (err) {
        active.settled = true;
        if (this.writeActive === active) this.writeActive = null;
        reject(err);
      }
    }));
    this.writeQueue = p.catch(() => {});
    return p;
  }

  // Serialized key-level operation queue executed inside owner-independent tasks
  // (`owner: null`) so closing the initiating view never leaves the tail wedged.
  commit(opsOrBuilder, cx = null) {
    return this._enqueueWrite(cx, (acx, active) => this._executeCommit(opsOrBuilder, acx, active));
  }

  cycleProjectRole(projectKey, agentType, acx = null) {
    return this.commit(freshData => {
      const cur = R.resolveRole(freshData, agentType, projectKey);
      const nextState = R.nextProjectState(cur.projectState);
      if (nextState === "multi") return "multi";
      return [{ scope: "project", projectKey, agentType, value: nextState }];
    }, acx);
  }

  // Click-time freshness check executed INSIDE the write queue right before building/writing the op:
  // requires a valid fresh `hc get` confirmation (matching address, created_ms, state:"live",
  // absolute cwd), cross-checks `terminals()`, then resolves physical path and Git identity.
  verifyAndCycleProjectRole({ address, rawCwd = null, machine = null, createdMs = null, expectedKey, agentType }, cx = null) {
    if (machine != null || (typeof address === "string" && address.includes("/"))) {
      return Promise.resolve({ ok: false, reason: "remote" });
    }
    return this._enqueueWrite(cx, async (acx, active) => {
      let hcObj = null;
      let hcOk = false;
      try {
        const det = await hcRun(["get", address, "--json"]);
        hcObj = parseLiveCoreTerminal(det, address);
        if (hcObj) hcOk = true;
      } catch {
        hcObj = null;
        hcOk = false;
      }

      if (!hcOk || !Number.isSafeInteger(createdMs) || hcObj.created_ms !== createdMs || (rawCwd && hcObj.cwd !== rawCwd)) {
        this.termProjects.delete(address);
        this.termCwds.delete(address);
        this.notifyAll(acx);
        return { ok: false, reason: "stale-terminal" };
      }

      const effectiveCwd = hcObj.cwd;
      const effectiveCreatedMs = hcObj.created_ms;
      this.termCwds.set(address, { createdMs: effectiveCreatedMs, cwd: effectiveCwd, at: Date.now() });

      if (typeof herdr.terminals === "function") {
        const allTerms = herdr.terminals();
        if (Array.isArray(allTerms) && allTerms.length > 0) {
          const curTerm = allTerms.find(t => t && t.address === address);
          if (curTerm) {
            if (curTerm.state && curTerm.state !== "live") {
              this.termProjects.delete(address);
              this.termCwds.delete(address);
              this.notifyAll(acx);
              return { ok: false, reason: "stale-terminal" };
            }
            const tCreatedMs = Number.isSafeInteger(curTerm.created_ms) ? curTerm.created_ms : null;
            const tCwd = typeof curTerm.cwd === "string" && curTerm.cwd.trim() ? curTerm.cwd : null;
            if ((tCreatedMs !== null && tCreatedMs !== effectiveCreatedMs) || (tCwd && tCwd !== effectiveCwd)) {
              this.termProjects.delete(address);
              this.termCwds.delete(address);
              this.notifyAll(acx);
              return { ok: false, reason: "stale-terminal" };
            }
          }
        }
      }
      const physHome = await this.physicalHome(true);
      const physCwd = await this.physicalPath(effectiveCwd, null, true);
      if (!physHome || !physCwd) {
        this.termProjects.set(address, { createdMs: effectiveCreatedMs, rawCwd: effectiveCwd, status: "unavailable", projectKey: null, checkedAt: Date.now() });
        this.notifyAll(acx);
        return { ok: false, reason: "unavailable" };
      }
      if (R.isHomePath(physCwd, physHome)) {
        this.termProjects.set(address, { createdMs: effectiveCreatedMs, rawCwd: effectiveCwd, status: "home", projectKey: null, checkedAt: Date.now() });
        this.notifyAll(acx);
        return { ok: false, reason: "home" };
      }
      const meta = await inspectCheckout(herdr.exec, physCwd, null);
      const freshKey = R.projectKey({ cwd: physCwd, home: physHome, on: null, meta });
      const metaRoot = meta?.main || R.stripTrailingDotGit(meta?.repo) || meta?.root;
      const status = freshKey ? "ready" : R.isHomePath(metaRoot, physHome) ? "home" : "unavailable";
      this.termProjects.set(address, { createdMs: effectiveCreatedMs, rawCwd: effectiveCwd, status, projectKey: freshKey, checkedAt: Date.now() });
      if (!freshKey) {
        this.notifyAll(acx);
        return { ok: false, reason: status };
      }
      if (freshKey !== expectedKey) {
        this.notifyAll(acx);
        return { ok: false, reason: "stale-target", actualKey: freshKey };
      }
      const outcome = await this._executeCommit(freshData => {
        const cur = R.resolveRole(freshData, agentType, freshKey);
        const nextState = R.nextProjectState(cur.projectState);
        if (nextState === "multi") return "multi";
        return [{ scope: "project", projectKey: freshKey, agentType, value: nextState }];
      }, acx, active);
      if (outcome === "multi") return { ok: false, reason: "multi" };
      return { ok: true, projectKey: freshKey };
    });
  }

  resolve(agentOrProgram, projKey = null) {
    return R.resolveRole(this.data, agentOrProgram, projKey);
  }

  async physicalPath(rawPath, on = null, fresh = false) {
    if (!rawPath || on != null) return rawPath;
    if (!fresh) {
      const cached = this.physPaths.get(rawPath);
      if (cached && Date.now() - cached.at < PATH_TTL_MS) return cached.path;
    }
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
  async physicalHome(fresh = false) {
    const raw = typeof herdr.home === "function" ? herdr.home() : null;
    if (!raw) return null;
    if (!fresh && this.physHomeCache && this.physHomeCache.raw === raw && Date.now() - this.physHomeCache.at < PATH_TTL_MS) {
      return this.physHomeCache.path;
    }
    const resolved = await this.physicalPath(raw, null, fresh);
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
    this.recoverCancelledWaits();
    if (machine != null || (typeof address === "string" && address.includes("/"))) {
      return { status: "remote", projectKey: null };
    }
    const now = Date.now();
    const cwdRec = this.termCwds.get(address);
    const validFallbackCwd = cwdRec && cwdRec.createdMs === createdMs && (now - cwdRec.at < READY_RETRY_MS)
      ? cwdRec.cwd
      : null;
    const cwd = rawCwd || validFallbackCwd || null;
    const cached = this.termProjects.get(address);
    if (cached && cached.createdMs === createdMs && cached.rawCwd === cwd) {
      const ttl = cached.status === "unavailable" ? UNAVAILABLE_RETRY_MS : READY_RETRY_MS;
      if (now - cached.checkedAt < ttl) return cached;
    }
    // Expired or mismatched key must return `pending` (badge disabled) until confirmed.
    this.termProjects.delete(address);
    if (this.termInFlight.has(address)) return { status: "pending", projectKey: null };
    if (typeof herdr.exec !== "function") return { status: "unavailable", projectKey: null };

    const gen = ++this.termSeq;
    const entry = { gen, task: null, settled: false };
    this.termInFlight.set(address, entry);

    const run = async acx => {
      try {
        let effectiveCwd = rawCwd || validFallbackCwd || null;
        if (!effectiveCwd) {
          try {
            const det = await hcRun(["get", address, "--json"]);
            if (!det.code && det.stdout) {
              const obj = JSON.parse(det.stdout);
              if (typeof obj?.cwd === "string" && obj.cwd.trim()) {
                effectiveCwd = obj.cwd;
                this.termCwds.set(address, { createdMs, cwd: effectiveCwd, at: Date.now() });
              }
            }
          } catch { /* fall through */ }
        }
        if (this.termInFlight.get(address)?.gen !== gen) return;
        if (!effectiveCwd) {
          this.termProjects.set(address, { createdMs, rawCwd: null, status: "unavailable", projectKey: null, checkedAt: Date.now() });
          return;
        }
        const physHome = await this.physicalHome();
        const physCwd = await this.physicalPath(effectiveCwd, null);
        if (this.termInFlight.get(address)?.gen !== gen) return;
        if (!physHome || !physCwd) {
          this.termProjects.set(address, { createdMs, rawCwd: effectiveCwd, status: "unavailable", projectKey: null, checkedAt: Date.now() });
          return;
        }
        if (R.isHomePath(physCwd, physHome)) {
          this.termProjects.set(address, { createdMs, rawCwd: effectiveCwd, status: "home", projectKey: null, checkedAt: Date.now() });
          return;
        }
        const meta = await inspectCheckout(herdr.exec, physCwd, null);
        if (this.termInFlight.get(address)?.gen !== gen) return;
        const key = R.projectKey({ cwd: physCwd, home: physHome, on: null, meta });
        const metaRoot = meta?.main || R.stripTrailingDotGit(meta?.repo) || meta?.root;
        const status = key
          ? "ready"
          : R.isHomePath(metaRoot, physHome)
            ? "home"
            : "unavailable";
        this.termProjects.set(address, { createdMs, rawCwd: effectiveCwd, status, projectKey: key, checkedAt: Date.now() });
      } finally {
        entry.settled = true;
        if (this.termInFlight.get(address) === entry) this.termInFlight.delete(address);
        this.notifyAll(acx);
      }
    };

    try {
      entry.task = spawnIndependent(cx, run);
    } catch {
      entry.settled = true;
      if (this.termInFlight.get(address) === entry) this.termInFlight.delete(address);
    }
    return { status: "pending", projectKey: null };
  }
}

export const roles = new RolesService();
