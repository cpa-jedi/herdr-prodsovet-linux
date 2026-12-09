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
import { python } from "./filesystem.js";
import { pathKey } from "./project-model.js";
import * as A from "./archive-model.js";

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
  }

  // Every copy with role "projects" attaches; one of them owns the work.
  attach(copy, cx) {
    const checking = typeof herdr.checking === "function" ? herdr.checking() : false;
    this.disabled = checking || typeof herdr.writeTextFile !== "function" || typeof herdr.readTextFile !== "function";
    if (this.disabled) return;
    cx.timer.every(1000, cx => this.tick(cx, copy));
    this.tick(cx, copy);
  }

  async release(copy) {
    if (this.owner !== copy) return;
    this.owner = null;
    await this.flushNow();
  }

  tick(cx, copy) {
    if (this.disabled) return;
    if (!this.owner) this.owner = copy;
    if (this.owner !== copy) return;
    if (!this.loaded) { this.load(cx); return; }
    const j = this.journal, now = Date.now();
    if (A.confirmExits(j, now)) this.mark(true);
    this.observe(cx, null, null, true);
    if (now - this.lastPrune > PRUNE_EVERY_MS) { this.lastPrune = now; if (A.prune(j, now)) this.mark(false); }
    if (herdr.window?.()?.visible !== false && now - this.lastCore > CORE_EVERY_MS) this.coreAt = Math.min(this.coreAt, now);
    if (now >= this.coreAt) this.core(cx);
    this.resolve(cx, now);
    if (this.urgent || (this.dirty && now - this.lastWrite > BATCH_MS)) this.flush(cx);
  }

  mark(urgent) { this.dirty = true; if (urgent) this.urgent = true; }

  load(cx) {
    if (this.loading) return;
    this.loading = true;
    cx.spawn(async cx => {
      let text = null, failed = false;
      try { text = await herdr.readTextFile(FILE()); } catch { failed = true; }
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
            this.mark(true);
          }
          if (r.status === "migrated") this.mark(true);
        }
      }
      this.text = text;
      this.loaded = true;
      this.loading = false;
      this.lastPrune = 0;
      this.coreAt = Date.now();
      cx.notify();
    });
  }

  // One snapshot of live terminals: generations, launches, enrichment.
  observe(cx, all, entries, fromTimer = false) {
    if (this.disabled || !this.loaded) return;
    const now = Date.now();
    if (entries) this.spaceMeta = new Map(entries.map(e => [e.space.id, e]));
    if (!fromTimer && now - this.lastObserve < OBSERVE_MS) return;
    this.lastObserve = now;
    const j = this.journal;
    const snap = A.snapshot({ terminals: all ?? herdr.terminals(), panes: herdr.panes(), spaces: herdr.spaces(), machines: herdr.machines() });
    const r = A.observe(j, snap, now, this.mem);
    for (const o of snap.terms.values()) this.lastSeen.set(o.tk, now);
    if (this.enrich()) this.mark(false);
    for (const ev of A.checkLaunches(j, snap.terms, now)) {
      this.busyKeys.delete(ev.key);
      if (!ev.ok) herdr.notify({ title: L("Could not resume", "Не удалось возобновить"), body: L("The program did not start in the new tab. The card stays in the archive.", "Программа не запустилась в новой вкладке. Карточка осталась в архиве."), level: "warning" });
      this.mark(true);
    }
    if (r.urgent) this.mark(true);
    else if (r.changed) this.mark(false);
    if (r.vanished.length) this.coreAt = Math.min(this.coreAt, now + 1000);
    if (r.urgent && cx) cx.notify();
  }

  // Project, checkout and branch from the project tree's cache, for live records.
  enrich() {
    let changed = false;
    for (const cur of Object.values(this.journal.live)) {
      const e = cur.key ? this.journal.entries[cur.key] : null;
      const m = e && this.spaceMeta.get(e.space);
      if (!m) continue;
      const meta = m.meta ?? {};
      const root = meta.root ?? null, project = meta.repo ? meta.main?.replace(/[/\\]+$/, "").split(/[/\\]/).pop() ?? null : m.label ?? null;
      const branch = meta.branch ?? null;
      if (e.checkoutRoot !== root || e.project !== project || e.branch !== branch) {
        e.checkoutRoot = root; e.project = project; e.branch = branch; changed = true;
      }
    }
    return changed;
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
    cx.spawn(async cx => {
      try {
        let res = null;
        try { res = await hcRun(["ls", "--all", "--json"]); } catch { res = null; }
        const list = A.parseCoreList(res);
        if (!list) { this.coreState = "unknown"; return; }
        this.coreState = "ok";
        const j = this.journal;
        const r = A.reconcile(j, list, { sentAt, now: Date.now(), ready: m => this.ready(m), seenSince: (tk, at) => (this.lastSeen.get(tk) ?? 0) > at });
        const details = [];
        for (const address of r.need) {
          try { const d = A.parseCoreTerminal(await hcRun(["get", address, "--json"])); if (d) details.push(d); } catch { /* next pass */ }
        }
        if (A.applyDetails(j, details, Date.now()) || r.urgent) this.mark(true);
        if (r.need.length >= A.DETAILS_PER_PASS) this.coreAgain = true;
        cx.notify();
      } finally {
        this.coreBusy = false;
        this.lastCore = Date.now();
        if (this.coreAgain) { this.coreAgain = false; this.coreAt = Math.min(this.coreAt, Date.now() + 1000); }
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
    this.resolving = true;
    cx.spawn(async cx => {
      try {
        // Without sessions.py the archive works on: resume opens a new session.
        if (this.resolverMissing && Date.now() - this.resolverCheckedAt < 300000) { A.deferResolver(j, req, Date.now(), 300000); return; }
        let present = false;
        try { present = (await herdr.readTextFile(RESOLVER())) != null; } catch { present = false; }
        this.resolverCheckedAt = Date.now();
        this.resolverMissing = !present;
        if (!present) { A.deferResolver(j, req, Date.now(), 300000); return; }
        let res = null;
        try { res = await python([RESOLVER(), JSON.stringify(req)], { timeout: 15000 }); } catch { res = null; }
        const results = A.parseResolverOutput(req, res);
        if (!results) { A.deferResolver(j, req, Date.now(), 60000); return; }
        A.applyResolver(j, req, results, Date.now());
        this.mark(true);
        cx.notify();
      } finally { this.resolving = false; }
    });
  }

  // Serialized, atomic, compare-and-swap; each write takes the current state.
  flush(cx) {
    if (this.writing || !this.dirty || this.readOnly || !this.loaded) return;
    cx.spawn(async () => { await this.flushNow(); });
  }

  async flushNow() {
    if (this.writing || !this.dirty || this.readOnly || !this.loaded || this.disabled) return;
    this.writing = true;
    this.dirty = false;
    this.urgent = false;
    try {
      A.trim(this.journal, MAX_BYTES);
      const next = A.saveJournal(this.journal);
      await herdr.writeTextFile(FILE(), next, this.text);
      this.text = next;
      this.lastWrite = Date.now();
      if (this.note === "write") this.note = null;
    } catch {
      // Changed outside (or the folder is missing): take what is there as the base, write ours next tick.
      this.dirty = true;
      this.note = "write";
      try { this.text = await herdr.readTextFile(FILE()); } catch { /* keep */ }
    } finally { this.writing = false; }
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
        herdr.notify({ title: L("Could not resume", "Не удалось возобновить"), body, level: "warning" });
        cx.notify();
      };
      const machine = e.machine ?? null;
      const roots = new Map([...this.spaceMeta.values()].map(m => [m.space.id, m.meta?.root ?? null]));
      const target = A.chooseTarget(e, herdr.spaces(), { checkoutOf: s => roots.get(s.id) ?? null, keyOf: pathKey });
      // The folder must exist on that machine; an unreachable machine is an error, not a fallback.
      let exists = {}, home = null;
      try {
        for (const p of [e.lastCwd, e.launchCwd]) {
          if (!A.isAbsolutePath(p) || p in exists) continue;
          exists[p] = await folderExists(p, machine);
        }
        home = machine ? (await herdr.exec("sh", ["-c", 'printf %s "$HOME"'], { on: machine, timeout: 8000 })).stdout.trim() : herdr.home();
      } catch { exists = null; }
      const folder = A.chooseFolder(e, exists, home);
      if (folder.error === "offline") return fail(L(`The machine ${machine ?? ""} is not reachable.`, `Машина ${machine ?? ""} недоступна.`));
      if (folder.error) return fail(L("No folder to open it in.", "Нет папки, где его открыть."));
      const [command, args] = A.launchArgs(e, target, folder.folder, e.project);
      let res;
      try { res = await herdr.exec("herdr-app", ["do", command, JSON.stringify(args)], { timeout: 20000 }); }
      catch {
        // No answer: the launch may still appear; checkLaunches adopts it or gives up after 30 s.
        return;
      }
      const ans = A.parseDoResult(res);
      if (ans.error) return fail(ans.error);
      A.launchStarted(j, key, ans);
      this.mark(true);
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

async function folderExists(path, machine) {
  if (!machine && herdr.window?.()?.platform === "windows") {
    const r = await herdr.exec("powershell", ["-NoProfile", "-Command", "if (Test-Path -LiteralPath $args[0] -PathType Container) { exit 0 } else { exit 1 }", path], { timeout: 8000 });
    return r.code === 0;
  }
  const r = await herdr.exec("test", ["-d", path], { on: machine, timeout: 8000 });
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
  if (e.reason === "crash") return L("crash / restart", "сбой / перезапуск");
  return L("closed", "закрыта");
}

function hintText(e) {
  const lines = [];
  const folder = e.lastCwd || e.launchCwd;
  if (folder) lines.push(L(`Folder: ${folder}`, `Папка: ${folder}`));
  if (e.machine) lines.push(L(`Machine: ${e.machine}`, `Машина: ${e.machine}`));
  if (A.KINDS.includes(e.kind)) lines.push(e.sessionId ? `ID: ${e.sessionId}` : L("ID not found: resume starts a new session", "ID не найден: будет новая сессия"));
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

  button(t, id, label, act, primary = false, disabled = false) {
    return div().id(id).h(20).px(6).flex_none().flex().items_center().rounded(radius(4)).border_1()
      .border_color(primary ? t.foreground : t.border).text_size(fontSize("agents.meta"))
      .text_color(disabled ? t.dim : primary ? t.foreground : t.muted)
      .when(!disabled, el => el.cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { cx.stop_propagation(); act(cx); }))
      .child(label);
  }

  row(t, e, view, nested = false) {
    const mark = archive.journal.marks[e.key];
    const launching = mark && typeof mark === "object" && mark.launching;
    const resumed = mark && typeof mark === "object" && mark.resumedBy;
    const name = A.displayName(e);
    const meta = [e.project, e.branch && !["main", "master", "trunk", "develop", "dev"].includes(e.branch) ? e.branch : null, e.machine].filter(Boolean).join(" · ");
    return h_flex().id(`arc-${e.key}`).min_h(nested ? 26 : 44).px(nested ? 4 : 6).py(nested ? 2 : 5).flex_none().gap(8).items_center()
      .rounded(radius(6)).hover(s => s.bg(t.hover)).tooltip(hintText(e))
      .when(nested, el => el.pl(26))
      .child(kindIcon(e.kind, nested ? 14 : 18, t.muted))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(div().min_w(0).truncate().text_size(fontSize(nested ? "agents.compact" : "agents.body")).text_color(t.foreground).child(name))
        .when(!nested, el => el.child(h_flex().min_w(0).gap(6).items_center().text_size(fontSize("agents.meta")).text_color(t.dim)
          .child(div().flex_none().child(stamp(A.closedAt(e))))
          .child(div().flex_none().px(4).border_1().border_color(e.reason === "crash" ? t.blocked : t.border)
            .text_color(e.reason === "crash" ? t.blocked : t.dim).child(resumed ? L("resumed", "возобновлена") : badge(e)))
          .when(Boolean(meta), el => el.child(div().min_w(0).truncate().child(meta)))
          .when(A.KINDS.includes(e.kind) && !e.sessionId, el => el.child(div().flex_none().text_color(t.dim).child(L("new session", "новая сессия")))))))
      .child(this.button(t, `arc-resume-${e.key}`, launching ? L("Starting…", "Запуск…") : L("Resume", "Возобновить"), cx => archive.resume(e.key, cx), true, Boolean(launching) || archive.readOnly))
      .when(!nested, el => el.child(view === "hidden"
        ? this.button(t, `arc-return-${e.key}`, L("Return", "Вернуть"), cx => archive.setHidden(e.key, false, cx), false, archive.readOnly)
        : this.button(t, `arc-hide-${e.key}`, L("Hide", "Скрыть"), cx => archive.setHidden(e.key, true, cx), false, archive.readOnly)));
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
    const list = A.cards(archive.journal, now, this.view);
    const hiddenCount = this.view === "main" ? A.cards(archive.journal, now, "hidden").length : list.length;
    rows.push(h_flex().h(28).px(8).flex_none().gap(6).items_center().font_family(appearance().fonts.mono)
      .text_size(fontSize("agents.meta")).text_color(t.dim)
      .child(div().flex_1().min_w(0).truncate().child(this.view === "hidden" ? L("HIDDEN AND RESUMED", "СКРЫТЫЕ И ВОЗОБНОВЛЁННЫЕ") : L("CLOSED", "ЗАКРЫТЫЕ")))
      .child(div().id("arc-switch").flex_none().cursor_pointer().hover(s => s.text_color(t.foreground))
        .on_click((_e, cx) => { this.view = this.view === "hidden" ? "main" : "hidden"; this.limit = 100; cx.notify(); })
        .child(this.view === "hidden" ? L("← back", "← назад") : L(`hidden (${hiddenCount})`, `скрытые (${hiddenCount})`))));
    const notes = [];
    if (archive.note === "newer") notes.push(L("The archive file is from a newer version: read only.", "Файл архива от более новой версии: только чтение."));
    if (archive.note === "unreadable") notes.push(L("The archive file could not be read: read only.", "Файл архива не прочитан: только чтение."));
    if (archive.note === "write") notes.push(L("The archive could not be saved yet; retrying.", "Архив пока не сохранён, повторяю."));
    if (archive.coreState === "unknown") notes.push(L("Could not check with herdr-core; nothing was closed by it.", "Не удалось сверить с herdr-core; по нему ничего не закрыто."));
    for (const n of notes) rows.push(div().px(10).pb(4).text_size(fontSize("agents.meta")).text_color(t.blocked).child(n));
    if (!list.length) {
      rows.push(div().px(10).pt(6).text_size(fontSize("agents.meta")).text_color(t.dim).child(this.view === "hidden"
        ? L("Nothing hidden.", "Скрытых нет.")
        : L("Closed sessions and terminals show up here.", "Здесь появятся закрытые сессии и терминалы.")));
      return rows;
    }
    for (const e of list.slice(0, this.limit)) {
      rows.push(this.row(t, e, this.view));
      const kids = A.helpers(archive.journal, e.key);
      if (!kids.length) continue;
      const open = this.open.has(e.key);
      rows.push(h_flex().id(`arc-kids-${e.key}`).h(22).pl(32).flex_none().gap(4).items_center().cursor_pointer()
        .text_size(fontSize("agents.meta")).text_color(t.dim).hover(s => s.text_color(t.foreground))
        .on_click((_e, cx) => { open ? this.open.delete(e.key) : this.open.add(e.key); cx.notify(); })
        .child(svg(px(open ? "fold-down" : "fold-right")).size(12).flex_none())
        .child(L(`helpers (${kids.length})`, `помощники (${kids.length})`)));
      if (open) for (const k of kids) rows.push(this.row(t, k, this.view, true));
    }
    if (list.length > this.limit) rows.push(div().id("arc-more").h(28).mx(8).flex_none().flex().items_center().justify_center()
      .cursor_pointer().text_size(fontSize("agents.meta")).text_color(t.muted).hover(s => s.text_color(t.foreground))
      .on_click((_e, cx) => { this.limit += 100; cx.notify(); })
      .child(L(`more (${list.length - this.limit})`, `ещё (${list.length - this.limit})`)));
    return rows;
  }
}
