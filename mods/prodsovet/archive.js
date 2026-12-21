// SPDX-License-Identifier: Apache-2.0
// ARCHIVE tab: the archive service (one owner per app, a journal file,
// timers through cx) and the closed-session cards. The rules live in
// archive-model.js; this file only reads Herdr, writes the journal and draws.
//
// The herdr module is read as a namespace: older hosts and test stubs may
// lack hc/writeTextFile/checking, and then the archive simply stays off.
import { div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import * as herdr from "herdr";
import { appearance, fontSize, L, radius } from "./appearance.js";
import { python, workspace, spaceLabel } from "./filesystem.js";
import { pathKey, checkoutBranch } from "./project-model.js";
import * as A from "./archive-model.js";
import { SESSION_NAMES_KEY, customSessionName } from "./session-names.js";

const px = name => `mods/prodsovet/art/px/${name}.svg`;
const FILE = () => `${herdr.appHome()}/data/prodsovet/archive.json`;
const RESOLVER = () => `${herdr.appHome()}/mods/prodsovet/sessions.py`;
const MAX_BYTES = 900 * 1024; // readTextFile reads at most 1 MiB
const BATCH_MS = 5000, CORE_EVERY_MS = 120000, PRUNE_EVERY_MS = 3600000, OBSERVE_MS = 200;
const ICONS = {
  claude: { path: "icons/claude.svg", tint: false },
  antigravity: { path: "icons/antigravity.svg", tint: false },
  hermes: { path: "icons/hermes.svg", tint: true },
  shell: { path: "icons/shell.svg", tint: true },
  other: { path: "icons/program.svg", tint: true },
};

const hcRun = args => (typeof herdr.hc === "function" ? herdr.hc(args) : herdr.exec("hc", args, { timeout: 30000 }));

class ArchiveService {
  constructor() {
    this.disabled = true;
    this.owner = null;
    this.journal = null;
    this.text = null;        // the file as last read or written (CAS)
    this.loaded = false;
    this.loading = false;
    this.readOnly = false;
    this.note = null;        // "newer" | "unreadable" | "write" | null
    this.dirty = false;
    this.urgent = false;
    this.writing = false;
    this.writingPromise = null;
    this.lastWrite = 0;
    this.lastObserve = 0;
    this.lastPrune = 0;
    this.mem = { seen: new Set() };
    this.lastSeen = new Map();
    this.spaceMeta = new Map();
    this.coreAt = Infinity;
    this.coreBusy = false;
    this.coreAgain = false;
    this.coreState = "idle";  // idle | ok | unknown
    this.lastCore = 0;
    this.resolving = false;
    this.resolverMissing = false;
    this.resolverCheckedAt = 0;
    this.seq = 0;
    this.shownOnce = false;
    this.busyKeys = new Set();
    this.copies = new Map();
    this.loadState = null;
    this.coreTask = null;
    this.resolveTask = null;
    this.writeState = null;
    this.observeState = null;
    this.pendingRenderSnapshots = [];
    this.urgentObservePending = false;
    this.lastObservedTerms = new Map();
  }

  termSig(t) {
    return `${t.created_ms}:${t.pid ?? ""}:${t.program?.key ?? ""}:${t.program?.agent ? 1 : 0}:${t.foreground?.pid ?? ""}:${t.foreground?.name ?? ""}`;
  }

  hasUnseenTransition(all) {
    if (this.disabled || !this.loaded || !Array.isArray(all)) return false;
    let liveCount = 0;
    for (const t of all) {
      if (!t || t.state !== "live" || typeof t.address !== "string") continue;
      liveCount++;
      if (this.lastObservedTerms.get(t.address) !== this.termSig(t)) return true;
    }
    return liveCount !== this.lastObservedTerms.size;
  }

  scheduleFromRender(all, spaceList = null, paneList = null) {
    if (!this.hasUnseenTransition(all)) return;
    if (this.pendingRenderSnapshots.length >= 8) this.pendingRenderSnapshots.shift();
    this.pendingRenderSnapshots.push({
      terminals: [...all],
      spaces: spaceList ? [...spaceList] : null,
      panes: paneList ? [...paneList] : null,
    });
    this.requestUrgentObserve();
  }

  requestUrgentObserve() {
    if (this.disabled || !this.loaded) return;
    this.urgentObservePending = true;
    this.recoverCancelledTasks();
    const ownerCx = this.copies.get(this.owner);
    if (!ownerCx || this.observeState) return;
    const token = { task: null };
    this.observeState = token;
    token.task = ownerCx.spawn(async acx => {
      try {
        await Promise.resolve();
        if (this.observeState !== token || this.disabled || !this.loaded || !this.urgentObservePending) return;
        this.urgentObservePending = false;
        let notified = this.drainPendingSnapshots(acx);
        const obs = this.observe(acx, null, null, true, false);
        const exited = A.confirmExits(this.journal, Date.now());
        if (exited) this.mark(true);
        if (obs?.notify || exited) notified = true;
        if (this.urgent) this.flush(acx);
        if (notified) acx.notify();
      } finally {
        if (this.observeState === token) this.observeState = null;
      }
    });
  }

  drainPendingSnapshots(cx) {
    let notified = false;
    while (this.pendingRenderSnapshots.length) {
      const snap = this.pendingRenderSnapshots.shift();
      const obs = this.observe(cx, snap.terminals, null, true, false, snap);
      if (obs?.notify) notified = true;
    }
    return notified;
  }

  recoverCancelledTasks() {
    if (this.loading && this.loadState?.task?.is_done?.()) {
      this.loading = false;
      this.loadState = null;
    }
    if (this.coreBusy && this.coreTask?.task?.is_done?.()) {
      this.coreBusy = false;
      this.coreTask = null;
      this.coreAt = Math.min(this.coreAt, Date.now());
    }
    if (this.resolving && this.resolveTask?.task?.is_done?.()) {
      this.resolving = false;
      this.resolveTask = null;
    }
    if (this.writing && (this.writeState?.task?.is_done?.() || (this.writeState?.fromRelease && !this.copies.has(this.writeState.owner) && Date.now() - this.writeState.startedAt >= 250))) {
      this.writing = false;
      this.writingPromise = null;
      this.writeState = null;
      this.dirty = true;
    }
    if (this.observeState?.task?.is_done?.()) {
      this.observeState = null;
    }
  }

  // Every copy with role "projects" attaches; one of them owns the work.
  attach(copy, cx) {
    const checking = typeof herdr.checking === "function" ? herdr.checking() : false;
    this.disabled = checking || typeof herdr.writeTextFile !== "function" || typeof herdr.readTextFile !== "function";
    if (this.disabled) return;
    this.copies.set(copy, cx);
    cx.timer.every(OBSERVE_MS, cx => this.tick(cx, copy));
    this.tick(cx, copy);
  }

  async release(copy, cx = null) {
    this.copies.delete(copy);
    if (this.owner !== copy) return;
    this.owner = null;
    this.recoverCancelledTasks();
    if (this.readOnly || !this.loaded || this.disabled) return;
    const isLast = this.copies.size === 0;
    const runBounded = async (work) => {
      if (isLast && cx?.timer?.after) {
        let settled = false;
        await Promise.race([
          work.finally(() => { settled = true; }),
          new Promise(resolve => cx.timer.after(200, () => { if (!settled) resolve(); })),
        ]);
      } else {
        await work;
      }
    };
    if (!this.writing) {
      if (this.dirty) {
        await runBounded(this.flushNow(null, { task: null, fromRelease: true, owner: copy, startedAt: Date.now() }));
      }
      return;
    }
    if (!isLast || !this.dirty) return;
    await runBounded((async () => {
      try { if (this.writingPromise) await this.writingPromise; } catch { /* handled by active flush */ }
      this.recoverCancelledTasks();
      if (!this.writing && this.dirty && !this.readOnly && !this.disabled) {
        await this.flushNow(null, { task: null, fromRelease: true, owner: copy, startedAt: Date.now() });
      }
    })());
  }

  tick(cx, copy) {
    if (this.disabled) return;
    if (!this.owner) this.owner = copy;
    if (this.owner !== copy) return;
    this.recoverCancelledTasks();
    if (!this.loaded) { this.load(cx); return; }
    const j = this.journal, now = Date.now();
    this.urgentObservePending = false;
    let notified = this.drainPendingSnapshots(cx);
    const obs = this.observe(cx, null, null, true, false);
    const exited = A.confirmExits(j, now);
    if (exited) this.mark(true);
    if (obs?.notify || exited) notified = true;
    if (now - this.lastPrune > PRUNE_EVERY_MS) { this.lastPrune = now; if (A.prune(j, now)) this.mark(false); }
    if (herdr.window?.()?.visible !== false && now - this.lastCore > CORE_EVERY_MS) this.coreAt = Math.min(this.coreAt, now);
    if (now >= this.coreAt) this.core(cx);
    this.resolve(cx, now);
    if (this.urgent || (this.dirty && now - this.lastWrite > BATCH_MS)) this.flush(cx);
    if (notified) cx.notify();
  }

  mark(urgent) { this.dirty = true; if (urgent) this.urgent = true; }

  load(cx) {
    if (this.loading) return;
    this.loading = true;
    const token = { task: null };
    this.loadState = token;
    token.task = cx.spawn(async cx => {
      try {
        let text = null, failed = false;
        try { text = await herdr.readTextFile(FILE()); } catch { failed = true; }
        if (this.loadState !== token) return;
        if (failed) {
          // Present but unreadable (too big, no access): never overwrite it.
          this.readOnly = true; this.note = "unreadable"; this.journal = A.emptyJournal();
        } else {
          const r = A.loadJournal(text);
          if (r.status === "newer") { this.readOnly = true; this.note = "newer"; this.journal = A.emptyJournal(); }
          else {
            this.journal = r.journal;
            if (r.status === "corrupt") {
              try { await herdr.writeTextFile(`${FILE()}.bad-${Date.now()}`, text, null); } catch { /* best effort */ }
              if (this.loadState !== token) return;
              this.mark(true);
            }
            if (r.status === "migrated") this.mark(true);
          }
        }
        this.text = text;
        this.loaded = true;
        this.loading = false;
        this.loadState = null;
        this.lastPrune = 0;
        this.coreAt = Date.now();
        this.drainPendingSnapshots(cx);
        this.observe(cx, null, null, true, false);
        cx.notify();
      } finally {
        if (this.loadState === token) {
          this.loading = false;
          this.loadState = null;
        }
      }
    });
  }

  refreshSpaceMeta(spaceList = herdr.spaces(), paneList = herdr.panes()) {
    const cache = this.owner?.projects?.cache ?? herdr.shared?.("projects.checkouts.v1") ?? {};
    this.spaceMeta = new Map(spaceList.map(space => {
      const cwd = workspace(space.id, { persist: false, spaces: spaceList, panes: paneList }).cwd || space.folder;
      const label = spaceLabel(space, { persist: false, spaces: spaceList, panes: paneList });
      const meta = cache[pathKey(space.machine, cwd)];
      const tabs = new Set(space.tabs.map(t => t.id));
      const branch = checkoutBranch(space, meta?.root || cwd, paneList.filter(p => tabs.has(p.tab)));
      return [space.id, { space, cwd, label, meta, branch }];
    }));
  }

  // One snapshot of live terminals: generations, launches, enrichment.
  // Called only from owner timer/tasks (never during render).
  observe(cx, all = null, entries = null, fromTimer = false, notifyUi = true, snapMeta = null) {
    if (this.disabled || !this.loaded) return null;
    const now = Date.now();
    if (!fromTimer && now - this.lastObserve < OBSERVE_MS) return null;
    this.lastObserve = now;
    const spaceList = snapMeta?.spaces ?? herdr.spaces();
    const paneList = snapMeta?.panes ?? herdr.panes();
    if (entries) this.spaceMeta = new Map(entries.map(e => [e.space.id, e]));
    else this.refreshSpaceMeta(spaceList, paneList);
    const j = this.journal;
    const termList = all ?? herdr.terminals();
    const nextObserved = new Map();
    for (const t of termList ?? []) {
      if (t && t.state === "live" && typeof t.address === "string") nextObserved.set(t.address, this.termSig(t));
    }
    this.lastObservedTerms = nextObserved;
    const snap = A.snapshot({
      terminals: termList,
      panes: paneList,
      spaces: spaceList,
      machines: herdr.machines(),
      sessionNames: herdr.shared?.(SESSION_NAMES_KEY),
    });
    const r = A.observe(j, snap, now, this.mem);
    for (const o of snap.terms.values()) this.lastSeen.set(o.tk, now);
    const enriched = this.enrich();
    const launches = A.checkLaunches(j, snap.terms, now);
    for (const ev of launches) {
      this.busyKeys.delete(ev.key);
      if (!ev.ok) herdr.notify({ title: L("Could not resume", "Не удалось возобновить"), body: L("The program did not start in the new tab. The card stays in the archive.", "Программа не запустилась в новой вкладке. Карточка осталась в архиве."), level: "warning" });
      this.mark(true);
    }
    if (r.urgent) this.mark(true);
    else if (r.changed || enriched.changed) this.mark(false);
    if (r.vanished.length) this.coreAt = Math.min(this.coreAt, now + 1000);
    const shouldNotify = Boolean(r.urgent || launches.length || enriched.closedChanged);
    if (notifyUi && shouldNotify && cx) cx.notify();
    return { ...r, enriched: enriched.changed, closedChanged: enriched.closedChanged, notify: shouldNotify };
  }

  // Project and checkout from the cache, branch from Herdr's live metadata.
  // Live records track updates; closed records without metadata fill in once.
  enrich() {
    let changed = false, closedChanged = false;
    const apply = (e, m) => {
      const meta = m.meta ?? {};
      const root = meta.root ?? null, project = meta.repo ? meta.main?.replace(/[/\\]+$/, "").split(/[/\\]/).pop() ?? null : m.label ?? null;
      const branch = m.branch ?? null;
      if (e.checkoutRoot !== root || e.project !== project || e.branch !== branch) {
        e.checkoutRoot = root; e.project = project; e.branch = branch; changed = true;
        return true;
      }
      return false;
    };
    for (const cur of Object.values(this.journal.live)) {
      const e = cur.key ? this.journal.entries[cur.key] : null;
      const m = e && this.spaceMeta.get(e.space);
      if (m) apply(e, m);
    }
    for (const e of Object.values(this.journal.entries)) {
      if (e.state !== "closed" || e.project !== null || e.checkoutRoot !== null || e.branch !== null) continue;
      const m = this.spaceMeta.get(e.space);
      if (m && apply(e, m)) closedChanged = true;
    }
    return { changed, closedChanged };
  }

  ready(machine) {
    const list = herdr.machines();
    const m = list.find(x => (x.name ?? null) === (machine ?? null));
    return m ? m.layout === "ready" : machine == null;
  }

  core(cx) {
    if (this.coreBusy) { this.coreAgain = true; return; }
    this.coreBusy = true;
    this.coreAt = Infinity;
    const sentAt = Date.now();
    const token = { task: null };
    this.coreTask = token;
    token.task = cx.spawn(async cx => {
      try {
        const prevState = this.coreState;
        let res = null;
        try { res = await hcRun(["ls", "--all", "--json"]); } catch { res = null; }
        if (this.coreTask !== token) return;
        const list = A.parseCoreList(res);
        if (!list) {
          this.coreState = "unknown";
          if (prevState !== "unknown") cx.notify();
          return;
        }
        this.coreState = "ok";
        const j = this.journal;
        const r = A.reconcile(j, list, { sentAt, now: Date.now(), ready: m => this.ready(m), seenSince: (tk, at) => (this.lastSeen.get(tk) ?? 0) > at });
        const details = [];
        for (const address of r.need) {
          try { const d = A.parseCoreTerminal(await hcRun(["get", address, "--json"])); if (d) details.push(d); } catch { /* next pass */ }
          if (this.coreTask !== token) return;
        }
        const applied = A.applyDetails(j, details, Date.now());
        if (applied || r.urgent) { this.mark(true); this.flush(cx); }
        if (r.need.length >= A.DETAILS_PER_PASS) this.coreAgain = true;
        if (applied || r.urgent || prevState !== "ok") cx.notify();
      } finally {
        if (this.coreTask === token) {
          this.coreBusy = false;
          this.coreTask = null;
          this.lastCore = Date.now();
          if (this.coreAgain) { this.coreAgain = false; this.coreAt = Math.min(this.coreAt, Date.now() + 1000); }
        }
      }
    });
  }

  resolve(cx, now) {
    if (this.resolving || this.readOnly) return;
    const j = this.journal;
    const cand = A.resolveCandidates(j, now);
    if (!cand.length) return;
    const req = A.buildResolverRequest(j, cand, `${now.toString(36)}-${++this.seq}`);
    if (!req.entries.length || !A.validateRequest(req)) return;
    const sent = A.resolverContext(j, req);
    this.resolving = true;
    const token = { task: null };
    this.resolveTask = token;
    token.task = cx.spawn(async cx => {
      try {
        // Without sessions.py the archive works on: resume opens a new session.
        if (this.resolverMissing && Date.now() - this.resolverCheckedAt < 300000) { A.deferResolver(j, req, Date.now(), 300000); return; }
        let present = false;
        try { present = (await herdr.readTextFile(RESOLVER())) != null; } catch { present = false; }
        if (this.resolveTask !== token) return;
        this.resolverCheckedAt = Date.now();
        this.resolverMissing = !present;
        if (!present) { A.deferResolver(j, req, Date.now(), 300000); return; }
        let res = null;
        try { res = await python([RESOLVER(), JSON.stringify(req)], { timeout: 15000 }); } catch { res = null; }
        if (this.resolveTask !== token) return;
        const results = A.parseResolverOutput(req, res);
        if (!results) { A.deferResolver(j, req, Date.now(), 60000); return; }
        const stats = { matched: false, updated: false };
        const settled = A.applyResolver(j, req, results, Date.now(), sent, stats);
        const changed = stats.matched || settled;
        if (changed) {
          this.mark(true);
          this.flush(cx);
          cx.notify();
        } else if (stats.updated) {
          this.mark(false);
        }
      } finally {
        if (this.resolveTask === token) {
          this.resolving = false;
          this.resolveTask = null;
        }
      }
    });
  }

  // Serialized, atomic, compare-and-swap; each write takes the current state.
  flush(cx) {
    this.recoverCancelledTasks();
    if (this.writing || !this.dirty || this.readOnly || !this.loaded) return;
    const token = { task: null };
    this.writeState = token;
    token.task = cx.spawn(async cx => { await this.flushNow(cx, token); });
  }

  async flushNow(cx = null, token = null) {
    this.recoverCancelledTasks();
    if (this.writingPromise && (!token || this.writeState !== token)) {
      try { await this.writingPromise; } catch { /* handled by active flush */ }
      this.recoverCancelledTasks();
    }
    if (token?.task && this.writeState !== token) return;
    if (this.writing || !this.dirty || this.readOnly || !this.loaded || this.disabled) {
      if (token && this.writeState === token) this.writeState = null;
      return;
    }
    const activeToken = token ?? { task: null };
    this.writeState = activeToken;
    this.writingPromise = (async () => {
      this.writing = true;
      const prevNote = this.note;
      try {
        for (let attempt = 0; attempt < 2 && this.dirty && !this.readOnly && !this.disabled; attempt++) {
          if (this.writeState !== activeToken) break;
          this.dirty = false;
          this.urgent = false;
          try {
            A.trim(this.journal, MAX_BYTES);
            const next = A.saveJournal(this.journal);
            if (A.byteLength(next) > MAX_BYTES) {
              this.note = "write";
              break;
            }
            await herdr.writeTextFile(FILE(), next, this.text);
            if (this.writeState !== activeToken) { this.dirty = true; break; }
            this.text = next;
            this.lastWrite = Date.now();
            if (this.note === "write") this.note = null;
          } catch {
            if (this.writeState !== activeToken) { this.dirty = true; break; }
            // CAS conflict or missing dir: re-read, check version, merge by card/marks, and retry.
            this.dirty = true;
            this.note = "write";
            const oldText = this.text;
            if (oldText === null) await ensureDataDir();
            if (this.writeState !== activeToken) break;
            let diskText = null;
            try { diskText = await herdr.readTextFile(FILE()); } catch { if (oldText !== null) break; }
            if (this.writeState !== activeToken) break;
            if (diskText != null && diskText !== oldText) {
              const r = A.loadJournal(diskText);
              if (r.status === "newer") {
                this.readOnly = true;
                this.note = "newer";
                this.dirty = false;
                this.urgent = false;
                this.text = diskText;
                herdr.notify({ title: L("Archive read-only", "Архив только для чтения"), body: L("The archive was updated by another version of the mod.", "Архив обновлён другой версией мода."), level: "warning" });
                break;
              }
              if (r.status === "ok" || r.status === "migrated") this.journal = A.mergeJournals(r.journal, this.journal);
              this.text = diskText;
              continue;
            }
            if (oldText !== null) break;
          }
        }
        if (this.writeState === activeToken && this.note !== prevNote && cx) cx.notify();
      } finally {
        if (this.writeState === activeToken) {
          this.writing = false;
          this.writingPromise = null;
          this.writeState = null;
        }
      }
    })();
    await this.writingPromise;
  }

  // ------------------------------------------------------------ actions

  setHidden(key, hidden, cx) {
    if (!this.loaded || this.readOnly) return;
    if (A.setHidden(this.journal, key, hidden)) { this.mark(true); this.flush(cx); }
    cx.notify();
  }

  resume(key, cx) {
    if (!this.loaded || this.readOnly || this.busyKeys.has(key)) return;
    const j = this.journal, e = j.entries[key];
    if (!e || !A.beginLaunch(j, key, Date.now())) return;
    this.busyKeys.add(key);
    this.mark(true);
    this.flush(cx);
    cx.notify();
    cx.spawn(async cx => {
      const fail = (body) => {
        A.failLaunch(j, key);
        this.busyKeys.delete(key);
        this.mark(true);
        this.flush(cx);
        herdr.notify({ title: L("Could not resume", "Не удалось возобновить"), body, level: "warning" });
        cx.notify();
      };
      const errorText = (code) => {
        if (code === "no-folder") return L("Folder not found.", "Папка не найдена.");
        if (code === "offline") return L("Machine is unreachable.", "Машина недоступна.");
        return L("Launch error.", "Ошибка запуска.");
      };
      const machine = e.machine ?? null;
      const roots = new Map([...this.spaceMeta.values()].map(m => [m.space.id, m.meta?.root ?? null]));
      const target = A.chooseTarget(e, herdr.spaces(), { checkoutOf: s => roots.get(s.id) ?? null, keyOf: pathKey });
      let folder;
      if (machine) {
        if (!this.ready(machine)) return fail(errorText("offline"));
        const remotePath = [e.lastCwd, e.launchCwd].find(A.isAbsolutePath);
        if (!remotePath) return fail(errorText("no-folder"));
        folder = { folder: remotePath, fallback: false };
      } else {
        let exists = {}, home = null;
        try {
          for (const p of [e.lastCwd, e.launchCwd]) {
            if (!A.isAbsolutePath(p) || p in exists) continue;
            exists[p] = await folderExists(p);
          }
          home = herdr.home();
        } catch { exists = null; }
        folder = A.chooseFolder(e, exists, home);
        if (folder.error) return fail(errorText(folder.error));
      }
      const [command, args] = A.launchArgs(e, target, folder.folder, e.project);
      A.touchLaunch(j, key, Date.now(), folder.folder);
      let res;
      try { res = await herdr.exec("herdr-app", ["do", command, JSON.stringify(args)], { timeout: 20000 }); }
      catch {
        A.launchUncertain(j, key, Date.now());
        this.requestUrgentObserve();
        this.mark(true);
        this.flush(cx);
        cx.notify();
        return;
      }
      const ans = A.parseDoResult(res);
      if (ans.error === "no-answer" || ans.error === "bad-answer") {
        A.launchUncertain(j, key, Date.now());
        this.requestUrgentObserve();
        this.mark(true);
        this.flush(cx);
        cx.notify();
        return;
      }
      if (ans.error) return fail(errorText(ans.error));
      A.launchStarted(j, key, ans, Date.now());
      this.mark(true);
      this.flush(cx);
      if (folder.fallback) herdr.notify({ title: L("Opened in the home folder", "Открыто в домашней папке"), body: L("The session's folder no longer exists.", "Папки сессии больше нет."), level: "info" });
      cx.notify();
    });
  }

  shown() {
    if (this.shownOnce || !this.loaded) return;
    this.shownOnce = true;
    this.coreAt = Math.min(this.coreAt, Date.now());
  }
}

async function ensureDataDir() {
  const dir = `${herdr.appHome()}/data/prodsovet`;
  try {
    if (herdr.window?.()?.platform === "windows") {
      await herdr.exec("powershell", ["-NoProfile", "-Command", "New-Item -ItemType Directory -Force -Path $args[0] | Out-Null", dir], { timeout: 8000 });
    } else {
      await herdr.exec("mkdir", ["-p", dir], { timeout: 8000 });
    }
  } catch { /* best effort */ }
}

async function folderExists(path) {
  if (herdr.window?.()?.platform === "windows") {
    const r = await herdr.exec("powershell", ["-NoProfile", "-Command", "if (Test-Path -LiteralPath $args[0] -PathType Container) { exit 0 } else { exit 1 }", path], { timeout: 8000 });
    return r.code === 0;
  }
  const r = await herdr.exec("test", ["-d", path], { timeout: 8000 });
  return r.code === 0;
}

// Module code is shared by every copy: one service for the app.
export const archive = new ArchiveService();

// ------------------------------------------------------------ view

const pad = n => String(n).padStart(2, "0");
function stamp(ms) {
  if (!ms) return "";
  const d = new Date(ms), now = new Date();
  const day = `${pad(d.getDate())}.${pad(d.getMonth() + 1)}${d.getFullYear() !== now.getFullYear() ? `.${d.getFullYear()}` : ""}`;
  return `${day} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function badge(e) {
  if (e.reason === "exit") return L("exited (/exit)", "вышел (/exit)");
  if (e.reason === "crash") return L("crash", "сбой");
  return L("closed", "закрыта");
}

const RESUME_NOTE = {
  continues: () => L("continues the conversation", "продолжит разговор"),
  "continues-approx": () => L("continues the conversation?", "продолжит разговор?"),
  "starts-afresh": () => L("starts afresh", "начнёт заново"),
};
const RESUME_ACTION = {
  resume: () => L("Resume", "Возобновить"),
  "start-afresh": () => L("Start afresh", "Запустить заново"),
  "open-terminal": () => L("Open terminal", "Открыть терминал"),
};

function hintText(e) {
  const lines = [];
  const folder = e.lastCwd || e.launchCwd;
  if (folder) lines.push(L(`Folder: ${folder}`, `Папка: ${folder}`));
  if (e.machine) lines.push(L(`Machine: ${e.machine}`, `Машина: ${e.machine}`));
  if (e.reason === "crash" && e.coreReason) lines.push(L(`Reason: ${e.coreReason}`, `Причина: ${e.coreReason}`));
  if (A.KINDS.includes(e.kind)) {
    const beh = A.resumeBehavior(e);
    if (beh.note !== "starts-afresh") {
      lines.push(`ID: ${e.sessionId}`);
      if (beh.note === "continues-approx") lines.push(L("ID found from history (may be approximate)", "ID найден по истории (может быть неточным)"));
    } else {
      lines.push(L("ID not found: resume starts a new session", "ID не найден: будет новая сессия"));
    }
  }
  const hints = A.resumeHints(e);
  if (e.flags?.length) lines.push(L(`Flags: ${e.flags.join(" ")}`, `Флаги: ${e.flags.join(" ")}`));
  if (hints.includes("flags-unparsed")) lines.push(L("Launch flags not recognized: resume uses none", "Флаги исходного запуска не распознаны: возобновление без них"));
  if (hints.includes("no-flags")) lines.push(L("Launch flags unknown", "Флаги исходного запуска неизвестны"));
  if (hints.includes("flags-partial")) lines.push(L("Only the leading options were kept", "Сохранены только начальные опции запуска"));
  if (!A.KINDS.includes(e.kind)) lines.push(L("Resume opens a shell in this folder", "Возобновление откроет shell в этой папке"));
  return lines.join("\n");
}

function kindIcon(kind, size, color) {
  const ic = ICONS[kind] ?? ICONS.other;
  return ic.tint ? svg(ic.path).size(size).flex_none().text_color(color) : image(ic.path).w(size).h(size).flex_none();
}

export class ArchiveView {
  constructor() { this.view = "main"; this.limit = 100; this.open = new Set(); }

  button(t, id, label, act, primary = false, disabled = false, ui = null) {
    const rScale = ui ? ui.rScale : radius(1);
    const fMeta = ui ? ui.fMeta : fontSize("agents.meta");
    return div().id(id).h(20).px(6).flex_none().flex().items_center().rounded(4 * rScale).border_1()
      .border_color(disabled ? t.border : primary ? t.foreground : t.border).text_size(fMeta)
      .text_color(disabled ? t.dim : primary ? t.foreground : t.muted)
      .when(disabled, el => el.opacity(0.5))
      .when(!disabled, el => el.cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { cx.stop_propagation(); act(cx); }))
      .child(label);
  }

  row(t, e, view, nested = false, sessionNames = undefined, ui = null) {
    const rScale = ui ? ui.rScale : radius(1);
    const fBody = ui ? ui.fBody : fontSize("agents.body");
    const fMeta = ui ? ui.fMeta : fontSize("agents.meta");
    const fCompact = ui ? ui.fCompact : fontSize("agents.compact");
    const mark = archive.journal.marks[e.key];
    const launching = Boolean(archive.journal.launching?.[e.key]);
    const resumed = mark && typeof mark === "object" && mark.resumedBy;
    const names = sessionNames === undefined ? herdr.shared?.(SESSION_NAMES_KEY) : sessionNames;
    const name = customSessionName(names, e.address) || A.displayName(e);
    const meta = [e.project, e.branch && !["main", "master", "trunk", "develop", "dev"].includes(e.branch) ? e.branch : null, e.machine].filter(Boolean).join(" · ");
    const beh = A.resumeBehavior(e);
    const noteText = !resumed && beh.note ? RESUME_NOTE[beh.note]() : null;
    const btnLabel = launching ? L("Starting…", "Запуск…") : RESUME_ACTION[beh.action]();
    const resumeBtn = this.button(t, `arc-resume-${e.key}`, btnLabel, cx => archive.resume(e.key, cx), true, Boolean(launching || resumed) || archive.readOnly, ui);
    if (nested) {
      return h_flex().id(`arc-${e.key}`).min_h(26).pl(26).pr(6).py(2).flex_none().gap(8).items_center()
        .rounded(6 * rScale).hover(s => s.bg(t.hover)).tooltip(hintText(e))
        .child(kindIcon(e.kind, 14, t.muted))
        .child(div().flex_1().min_w(0).truncate().text_size(fCompact).text_color(t.foreground).child(name))
        .child(resumeBtn);
    }
    const actionBtn = view === "hidden"
      ? this.button(t, `arc-return-${e.key}`, L("Return", "Вернуть"), cx => archive.setHidden(e.key, false, cx), false, archive.readOnly, ui)
      : this.button(t, `arc-hide-${e.key}`, L("Hide", "Скрыть"), cx => archive.setHidden(e.key, true, cx), false, archive.readOnly, ui);
    return v_flex().id(`arc-${e.key}`).px(6).py(6).flex_none().gap(4)
      .rounded(6 * rScale).hover(s => s.bg(t.hover)).tooltip(hintText(e))
      .child(h_flex().min_w(0).gap(8).items_center()
        .child(kindIcon(e.kind, 18, t.muted))
        .child(v_flex().flex_1().min_w(0).gap(1)
          .child(div().min_w(0).truncate().text_size(fBody).text_color(t.foreground).child(name))
          .when(Boolean(meta), el => el.child(div().min_w(0).truncate().text_size(fMeta).text_color(t.dim).child(meta))))
        .child(div().flex_none().text_size(fMeta).text_color(t.dim).child(stamp(A.closedAt(e)))))
      .child(h_flex().min_w(0).pl(26).gap(6).items_center()
        .child(div().flex_none().px(4).border_1().rounded(3 * rScale)
          .border_color(!resumed && e.reason === "crash" ? t.blocked : t.border)
          .text_size(fMeta)
          .text_color(resumed ? t.muted : e.reason === "crash" ? t.blocked : t.dim)
          .child(resumed ? L("resumed", "возобновлена") : badge(e)))
        .when(Boolean(noteText), el => el.child(div().flex_1().min_w(0).truncate()
          .text_size(fMeta)
          .text_color(beh.note === "starts-afresh" ? t.dim : t.muted)
          .child(noteText))))
      .child(h_flex().min_w(0).pl(26).gap(6).items_center()
        .child(div().flex_1())
        .child(resumeBtn)
        .child(actionBtn));
  }

  // Rows for the column: a header with the hidden-list switch, then the cards.
  rows(t, cx) {
    const rows = [];
    if (archive.disabled) {
      rows.push(div().px(10).pt(10).text_size(fontSize("agents.meta")).text_color(t.dim).child(L("The archive needs a newer Herdr.", "Для архива нужна более новая версия Herdr.")));
      return rows;
    }
    if (!archive.loaded) {
      rows.push(div().px(10).pt(10).text_size(fontSize("agents.meta")).text_color(t.dim).child(L("Loading…", "Загрузка…")));
      return rows;
    }
    archive.shown();
    const now = Date.now();
    const sessionNames = herdr.shared?.(SESSION_NAMES_KEY) ?? {};
    const ui = {
      rScale: radius(1),
      fBody: fontSize("agents.body"),
      fMeta: fontSize("agents.meta"),
      fCompact: fontSize("agents.compact"),
    };
    const { items, total, hiddenCount, helpersByRoot } = A.cardsPage(archive.journal, now, this.view, this.limit);
    rows.push(h_flex().h(28).px(8).flex_none().gap(6).items_center().font_family(appearance().fonts.mono)
      .text_size(ui.fMeta).text_color(t.dim)
      .child(div().flex_1().min_w(0).truncate().child(this.view === "hidden" ? L("HIDDEN AND RESUMED", "СКРЫТЫЕ И ВОЗОБНОВЛЁННЫЕ") : L("CLOSED", "ЗАКРЫТЫЕ")))
      .child(div().id("arc-switch").flex_none().cursor_pointer().hover(s => s.text_color(t.foreground))
        .on_click((_e, cx) => { this.view = this.view === "hidden" ? "main" : "hidden"; this.limit = 100; cx.notify(); })
        .child(this.view === "hidden" ? L("← back", "← назад") : L(`hidden (${hiddenCount})`, `скрытые (${hiddenCount})`))));
    const notes = [];
    if (archive.note === "newer") notes.push(L("The archive file is from a newer version: read only.", "Файл архива от более новой версии: только чтение."));
    if (archive.note === "unreadable") notes.push(L("The archive file could not be read: read only.", "Файл архива не прочитан: только чтение."));
    if (archive.note === "write") notes.push(L("The archive could not be saved yet; retrying.", "Архив пока не сохранён, повторяю."));
    if (archive.coreState === "unknown") notes.push(L("Could not check with herdr-core; nothing was closed by it.", "Не удалось сверить с herdr-core; по нему ничего не закрыто."));
    for (const n of notes) rows.push(div().px(10).pb(4).text_size(ui.fMeta).text_color(t.blocked).child(n));
    if (!total) {
      rows.push(div().px(10).pt(6).text_size(ui.fMeta).text_color(t.dim).child(this.view === "hidden"
        ? L("Nothing hidden.", "Скрытых нет.")
        : L("Closed sessions and terminals show up here.", "Здесь появятся закрытые сессии и терминалы.")));
      return rows;
    }
    for (const e of items) {
      rows.push(this.row(t, e, this.view, false, sessionNames, ui));
      const kids = A.helpers(archive.journal, e.key, helpersByRoot);
      if (!kids.length) continue;
      const open = this.open.has(e.key);
      rows.push(h_flex().id(`arc-kids-${e.key}`).h(22).pl(32).flex_none().gap(4).items_center().cursor_pointer()
        .text_size(ui.fMeta).text_color(t.dim).hover(s => s.text_color(t.foreground))
        .on_click((_e, cx) => { open ? this.open.delete(e.key) : this.open.add(e.key); cx.notify(); })
        .child(svg(px(open ? "fold-down" : "fold-right")).size(12).flex_none())
        .child(L(`helpers (${kids.length})`, `помощники (${kids.length})`)));
      if (open) for (const k of kids) rows.push(this.row(t, k, this.view, true, sessionNames, ui));
    }
    if (total > this.limit) rows.push(div().id("arc-more").h(28).mx(8).flex_none().flex().items_center().justify_center()
      .cursor_pointer().text_size(ui.fMeta).text_color(t.muted).hover(s => s.text_color(t.foreground))
      .on_click((_e, cx) => { this.limit += 100; cx.notify(); })
      .child(L(`more (${total - this.limit})`, `ещё (${total - this.limit})`)));
    return rows;
  }
}
