// SPDX-License-Identifier: Apache-2.0
// One project tree for PA-Advanced. Spaces remain independent native workspaces.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { isRecord, listOr } from "./storage.js";
import { spaces, panes, machines, shared, setShared, exec, run, openOverlay, home, window, setAgentOrder, notify } from "herdr";
import { workspace, syncWorkspaceRoots, hasPendingWorkspaceRoots, join, within, native, thisComputer, shortcut, alpha, samePath, basename } from "./filesystem.js";
import { syncSpaceColors, inspectSpaceColors } from "./space-colors.js";
import { appearance, fontSize, labelFont, L, radius } from "./appearance.js";
import { px, current, hovered, glitchy, typed } from "./agency.js";
import { mono, projectTile } from "./project-ui.js";
import { openProjectDialog, openSessionMenu, preferredSpace } from "./project-context.js";
import { pathKey, leaf, inspectCheckout, projectGroups, checkoutBranch } from "./project-model.js";
import { archive, ArchiveView } from "./archive.js";
import { loadAfk, afkLabel, openAfk } from "./afk.js";
import { roles } from "./roles.js";
import { normalizeAgentType, entryRoles } from "./roles-model.js";

const hasVerifiedIdentity = m => Boolean(m) && !m.inferred && (!m.unavailable || Boolean(m.repo));

const CACHE = "projects.checkouts.v1";
const RETRY_MINUTES = [1, 5, 15];
const FOLDS = "projects.folded.v1";
// Which sidebar tab PA-Advanced shows: "projects" (the tree), "sessions" (one flat list)
// or "archive" (closed sessions and terminals).
export const VIEW = "projects.view.v1";
// Hand order, shared by both tabs: project keys, and agent addresses (the
// Projects tab applies it inside each checkout). The Sessions tab follows the
// agent order only after a drag there, until "by urgency" is chosen again.
const PROJECT_ORDER = "projects.order.v1";
const SESSION_ORDER = "projects.sessionOrder.v1";
const SESSIONS_MANUAL = "projects.sessionsManual.v1";

// Stable sort by a stored order (array or prebuilt key -> index Map); unknown items keep their place after known ones.
function byOrder(items, key, order) {
  if (items.length <= 1) return items.slice();
  const at = order instanceof Map ? order : new Map(order.map((k, i) => [k, i]));
  return items.map((x, i) => [x, at.get(key(x)) ?? Infinity, i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map(x => x[0]);
}
// `list` with `from` moved onto `to`: after it when moving down, before it when moving up.
export function moved(list, from, to) {
  const a = list.indexOf(from), b = list.indexOf(to);
  if (a < 0 || b < 0 || a === b) return list;
  const out = list.filter(x => x !== from);
  out.splice(out.indexOf(to) + (a < b ? 1 : 0), 0, from);
  return out;
}
const ranks = { blocked: 4, done: 3, working: 2, idle: 1 };
// The tabs that stand for a checkout: its root tabs, or its subfolder tabs when it has no other.
const rootSpaces = c => {
  const own = c.spaces.filter(s => !c.subfolders.has(s.id));
  return own.length ? own : c.spaces;
};
const SECTION = () => ({ 4: L("NEED YOU", "ЖДУТ ТЕБЯ"), 3: L("DONE", "ГОТОВО"), 2: L("WORKING", "РАБОТАЮТ"), 1: L("RESTING", "ОТДЫХАЮТ") });
const SECTION_STATUS = { 4: "blocked", 3: "done", 2: "working" };

export class ProjectTree {
  init(cx) {
    const cache = shared(CACHE);
    this.cache = isRecord(cache) ? { ...cache } : {};
    this.folded = new Set(listOr(shared(FOLDS)));
    this.pending = new Set();
    this.pendingInferred = new Map();
    this.pendingSyncCache = new Map();
    this.publishScheduled = false;
    this.queue = new Map();
    this.workers = 0;
    this.folderBranchChecks = new Set();
    this.pressed = null; // { kind, id, scope, moved } while a row is being dragged
    this.archiveView = new ArchiveView();
    this.over = null;
    this.publishShared();
    this.sync(cx);
    const afk = cx => cx.spawn(async cx => { if (await loadAfk()) cx.notify(); });
    afk(cx);
    cx.timer.every(15000, cx => { if (window().active) { this.publishShared(); this.sync(cx); afk(cx); } });
  }

  entries(list = [], { persist = false, spaces: spaceList = spaces(), panes: allPanes = null, panesByTab = null, spaceInfo = null } = {}) {
    const membersBySpace = new Map();
    for (const a of list) {
      let bucket = membersBySpace.get(a.space);
      if (!bucket) { bucket = []; membersBySpace.set(a.space, bucket); }
      bucket.push(a);
    }
    let tabPanesMap = panesByTab;
    if (!tabPanesMap) {
      tabPanesMap = new Map();
      for (const p of allPanes ?? panes()) {
        if (!p.tab) continue;
        let bucket = tabPanesMap.get(p.tab);
        if (!bucket) { bucket = []; tabPanesMap.set(p.tab, bucket); }
        bucket.push(p);
      }
    }
    let homePath = null;
    return spaceList.map(space => {
      const info = spaceInfo?.get(space.id);
      const spacePanes = space.tabs.flatMap(t => tabPanesMap.get(t.id) ?? []);
      let cwd, label;
      if (info) {
        cwd = info.cwd;
        label = info.label;
      } else {
        if (homePath === null) homePath = home();
        const root = workspace(space.id, { persist, spaces: [space], panes: spacePanes }).cwd;
        cwd = root || space.folder;
        label = space.named ? (space.name ?? "") : (!root ? space.name : (!space.machine && samePath(root, homePath) ? "~" : basename(root) || space.name));
      }
      const meta = this.cache[pathKey(space.machine, cwd)];
      const branch = checkoutBranch(space, meta?.root || cwd, spacePanes);
      return {
        space,
        cwd,
        label,
        meta,
        branch,
        members: membersBySpace.get(space.id) ?? [],
      };
    });
  }

  inferManaged(entries) {
    // Recover only Herdr's managed path convention, with one unambiguous local
    // repository. Cached Git identity takes precedence; never match arbitrary basenames.
    const updates = new Map();
    let saved = null, managed = null, managedNative = null;
    for (const e of entries) {
      if (e.space.machine || !e.meta?.unavailable || e.meta.repo) continue;
      const key = pathKey(null, e.cwd);
      if (this.pendingSyncCache.has(key)) continue;
      if (managed === null) {
        managed = join(join(home(), ".herdr"), "worktrees");
        managedNative = native(managed);
      }
      if (!within(e.cwd, managed) || within(managed, e.cwd)) continue;
      const parts = native(e.cwd).slice(managedNative.length + 1).split(/[/\\]/);
      if (parts.length !== 2) continue;
      if (saved === null) saved = shared(CACHE) ?? {};
      if (hasVerifiedIdentity(saved[key])) {
        e.meta = saved[key];
        this.cache[key] = saved[key];
        continue;
      }
      const candidates = new Map(entries.filter(x => !x.space.machine && x.meta?.repo && !x.meta.linked && leaf(x.meta.main) === parts[0]).map(x => [x.meta.repo, x.meta]));
      if (candidates.size === 1) {
        const main = [...candidates.values()][0];
        const nextMeta = { ...e.meta, repo: main.repo, main: main.main, root: e.cwd, linked: true, inferred: true };
        e.meta = nextMeta;
        this.cache[key] = nextMeta;
        updates.set(key, nextMeta);
      }
    }
    return updates;
  }

  flushInferredCache() {
    if (!this.pendingInferred.size) return false;
    const saved = shared(CACHE) ?? {};
    let next = null;
    for (const [key, meta] of this.pendingInferred) {
      if (this.pendingSyncCache.has(key)) continue;
      const savedMeta = saved[key];
      const localMeta = this.cache[key];
      if (hasVerifiedIdentity(savedMeta)) {
        this.cache[key] = savedMeta;
        continue;
      }
      if (hasVerifiedIdentity(localMeta)) {
        continue;
      }
      if (JSON.stringify(savedMeta) !== JSON.stringify(meta)) {
        if (!next) next = { ...saved };
        next[key] = meta;
      }
    }
    this.pendingInferred.clear();
    if (!next) return false;
    setShared(CACHE, next);
    return true;
  }

  flushSyncCache() {
    if (!this.pendingSyncCache.size) return false;
    const saved = shared(CACHE) ?? {};
    let next = null;
    for (const [key, meta] of this.pendingSyncCache) {
      const savedMeta = saved[key];
      if (!meta.repo && meta.unavailable && savedMeta?.repo && !savedMeta?.inferred) {
        this.cache[key] = savedMeta;
        continue;
      }
      if (JSON.stringify(savedMeta) !== JSON.stringify(meta)) {
        if (!next) next = { ...saved };
        next[key] = meta;
      }
    }
    this.pendingSyncCache.clear();
    if (!next) return false;
    setShared(CACHE, next);
    return true;
  }

  publishShared() {
    const spaceList = spaces(), allPanes = panes();
    syncWorkspaceRoots(spaceList, allPanes);
    syncSpaceColors(spaceList);
    const inferred = this.inferManaged(this.entries([], { persist: false, spaces: spaceList, panes: allPanes }));
    for (const [key, meta] of inferred) this.pendingInferred.set(key, meta);
    this.flushInferredCache();
  }

  schedulePublish(cx) {
    if (this.publishScheduled || !cx?.spawn) return;
    this.publishScheduled = true;
    cx.spawn(async () => {
      try {
        await Promise.resolve();
        this.publishShared();
      } finally {
        this.publishScheduled = false;
      }
    });
  }

  sync(cx, entries = null) {
    const candidates = new Map();
    for (const e of entries ?? this.entries([], { persist: false })) {
      if (!e.cwd) continue;
      const on = e.space.machine ?? null, key = pathKey(on, e.cwd);
      const branch = Boolean(e.branch || candidates.get(key)?.branch);
      candidates.set(key, { cwd: e.cwd, on, branch });
    }
    const now = Date.now();
    for (const [key, candidate] of candidates) {
      const meta = this.cache[key];
      if (!candidate.branch) this.folderBranchChecks.delete(key);
      if (this.pending.has(key) || this.queue.has(key)) continue;
      const needsCheck = meta?.unavailable ? now >= (meta.retryAt ?? 0)
        : !meta || (meta.kind === "folder" && candidate.branch && !this.folderBranchChecks.has(key));
      if (!needsCheck) continue;
      if (candidate.branch) this.folderBranchChecks.add(key);
      this.queue.set(key, candidate);
    }
    while (this.queue.size && this.workers < 2) {
      this.workers++;
      cx.spawn(async cx => {
        try {
          // spawn calls its body synchronously. Yield before the first Git exec
          // so even a new checkout discovered by render runs in a task scope.
          await Promise.resolve();
          while (this.queue.size) {
            const [key, { cwd, on }] = this.queue.entries().next().value;
            this.queue.delete(key);
            this.pending.add(key);
            try {
              const previous = this.cache[key];
              const next = await inspectCheckout(exec, cwd, on, previous);
              if (next.unavailable) {
                const attempt = Math.min((previous?.retryAttempt ?? -1) + 1, RETRY_MINUTES.length - 1);
                next.retryAttempt = attempt;
                next.retryAt = Date.now() + RETRY_MINUTES[attempt] * 60000;
              }
              const saved = shared(CACHE) ?? {};
              if (!next.repo && next.unavailable && saved[key]?.repo && !saved[key]?.inferred) {
                this.cache[key] = saved[key];
              } else {
                this.cache[key] = next;
                this.pendingInferred.delete(key);
                this.pendingSyncCache.set(key, next);
              }
            } finally {
              this.pending.delete(key);
            }
          }
        } finally {
          this.workers--;
          if (this.workers === 0 && !this.queue.size) {
            this.flushSyncCache();
            cx.notify();
          }
        }
      });
    }
  }

  toggle(key, cx) {
    this.folded.has(key) ? this.folded.delete(key) : this.folded.add(key);
    setShared(FOLDS, [...this.folded]);
    cx.notify();
  }

  menu(space) {
    openOverlay({ mod: "menu", kind: "popup", width: 200, height: 300, props: { tab: "space", target: { id: space.id } } });
  }

  add(space) {
    openSessionMenu(space);
  }

  // Inner buttons stop their click, so the row under them never sees the
  // release: they end the press here, or hovering later would draw a drop line.
  release() { this.pressed = null; this.over = null; }

  // Press, move onto another row of the same kind and scope, release: `drop(from, to)`.
  // A plain click never moves (the row's own on_click still runs).
  drag(el, t, kind, id, scope, list, drop) {
    const p = this.pressed, mine = p && p.kind === kind && p.scope === scope;
    const from = mine ? list.indexOf(p.id) : -1, at = list.indexOf(id);
    return el.relative()
      .when(Boolean(mine && p.moved && p.id === id), e => e.opacity(0.45))
      .when(Boolean(mine && p.moved && this.over === id && p.id !== id), e => e.child(div().absolute().left(0).right(0).h(2).bg(t.accent)
        .when(from < at, l => l.bottom(0)).when(from > at, l => l.top(0))))
      .on_mouse_down("left", () => { this.pressed = { kind, id, scope, moved: false }; this.over = id; })
      .on_mouse_move((_e, cx) => {
        const q = this.pressed;
        if (!q || q.kind !== kind || q.scope !== scope || this.over === id) return;
        this.over = id; q.moved = q.moved || q.id !== id; cx.notify();
      })
      .on_mouse_up("left", (_e, cx) => {
        const q = this.pressed;
        this.pressed = null; this.over = null;
        if (q && q.moved && q.kind === kind && q.scope === scope && q.id !== id) { cx.stop_propagation(); drop(q.id, id); }
        cx.notify();
      });
  }

  render(cx, owner, list, withKids, collapsed, t, all, snapshot = null) {
    const spaceList = snapshot?.spaces ?? spaces();
    const allPanes = snapshot?.panes ?? panes();
    const panesByTab = snapshot?.panesByTab ?? null;
    const spaceInfo = snapshot?.spaceInfo ?? null;
    archive.scheduleFromRender(all, spaceList, allPanes);
    const entries = this.entries(list, { persist: false, spaces: spaceList, panes: allPanes, panesByTab, spaceInfo });
    this.sync(cx, entries);
    const inferred = this.inferManaged(entries);
    for (const [key, meta] of inferred) this.pendingInferred.set(key, meta);
    const colorState = inspectSpaceColors(spaceList);
    const pendingRoots = snapshot ? snapshot.hasPendingRoots : hasPendingWorkspaceRoots(spaceList, allPanes);
    if (this.pendingInferred.size || pendingRoots || colorState.changed) {
      this.schedulePublish(cx);
    }
    const projects = byOrder(projectGroups(entries), p => p.key, listOr(shared(PROJECT_ORDER)));
    const sessionOrder = listOr(shared(SESSION_ORDER));
    const sessionOrderMap = new Map(sessionOrder.map((k, i) => [k, i]));
    for (const p of projects) for (const c of p.checkouts) c.members = byOrder(c.members, a => a.address, sessionOrderMap);
    // Agents that are on screen, in their shown order, with the drag applied.
    this.reorderAgents = (shown, from, to) => {
      const next = moved(shown, from, to);
      setShared(SESSION_ORDER, [...next, ...sessionOrder.filter(x => !next.includes(x) && all.some(k => k.address === x))]);
    };
    owner.dragCard = null;
    owner.dragEnd = () => this.release();
    owner.rail = false;
    // Folded to the rail there are no tabs: ARCHIVE shows the live navigation, and comes back unfolded.
    let view = snapshot?.view ?? null;
    if (!view) {
      const chosen = shared(VIEW);
      view = chosen === "sessions" ? "sessions" : chosen === "archive" && !collapsed ? "archive" : "projects";
    }
    owner.caption = null;
    owner.subfolderNames = null;
    owner.roleBadge = null;
    owner.rail = view === "projects" && !collapsed;
    if (view === "archive") {
      // Live agents keep their navigation order; archived cards never join it, and no sprites run.
      const live = projects.flatMap(p => p.checkouts.flatMap(c => c.members));
      setAgentOrder([...new Set(live.flatMap(a => [a.address, ...owner.tree(all, a.address).map(s => s.t.address)]))]);
      owner.drawn = false;
      return this.frame(this.archiveView.rows(t, cx), collapsed, t, "archive");
    }
    const agentTabs = new Set();
    for (const p of allPanes) if (p.tab && p.program?.agent) agentTabs.add(p.tab);
    const colorMap = colorState.kept;
    if (view === "sessions") {
      return this.sessions(cx, owner, projects, entries, withKids, collapsed, t, all, {
        allPanes,
        agentTabs,
        colorMap,
        sessionOrder,
        sessionOrderMap,
        liveByAddr: snapshot?.live ?? null,
      });
    }
    const ordered = projects.flatMap(p => p.checkouts.flatMap(c => c.members));
    // A card from a subfolder tab names its folder; SESSIONS says it in the caption instead.
    owner.subfolderNames = new Map(projects.flatMap(p => p.checkouts.flatMap(c => c.members.filter(a => c.subfolders.has(a.space)).map(a => [a.address, c.subfolders.get(a.space)]))));
    if (!collapsed) {
      const checkoutOf = new Map();
      for (const p of projects) {
        for (const c of p.checkouts) {
          const info = { key: c.key, addrs: c.members.map(m => m.address) };
          for (const a of c.members) checkoutOf.set(a.address, info);
        }
      }
      const shownAll = ordered.map(a => a.address);
      owner.dragCard = (el, a) => {
        const info = checkoutOf.get(a.address);
        if (!info) return el;
        return this.drag(el, t, "agent", a.address, info.key, info.addrs, (from, to) => this.reorderAgents(shownAll, from, to));
      };
    }
    // Hidden descendants stay in navigation after their parent, once each.
    const addresses = ordered.flatMap(a => [a.address, ...owner.tree(all, a.address).map(s => s.t.address)]);
    setAgentOrder([...new Set(addresses)]);
    const index = new Map(ordered.map((a, i) => [a.address, i]));
    const top = members => members.flatMap(a => [a.status, ...owner.tree(all, a.address).map(s => s.t.status)])
      .reduce((best, s) => (ranks[s] ?? 0) > (ranks[best] ?? 0) ? s : best, null);
    const button = (id, icon, hint, act, size = 14) => div().id(id).size(22).flex_none().flex().items_center().justify_center()
      .text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip(hint)
      .on_click((_e, cx) => { cx.stop_propagation(); this.release(); act(cx); }).child(svg(px(icon)).size(size));
    const monoFont = mono();
    const fBody = fontSize("agents.body");
    const fMeta = fontSize("agents.meta");
    const wSemi = appearance().weights.semibold;
    // Only an informative branch: the usual trunk names say nothing new.
    const TRUNK = new Set(["main", "master", "trunk", "develop", "dev"]);
    const branchMark = branch => h_flex().flex_none().max_w(96).gap(3).items_center().text_color(t.dim)
      .child(svg(px("branch")).size(12).flex_none())
      .child(div().min_w(0).truncate().font_family(monoFont).text_size(10).child(branch));
    const head = (id, name, members, active, space, nested, hint, detail, adds = space, afkRoot = null) => {
      // Expanded, the agent cards below already show each status; folded, the
      // header carries the loudest one. Idle never adds a mark.
      const folded = this.folded.has(id), loud = folded ? top(members) : null, status = loud && loud !== "idle" ? loud : null;
      const afk = afkRoot && afkLabel(afkRoot);
      return h_flex().id(id).h(nested ? 28 : 34).flex_none().gap(6).pl(2).pr(3).items_center()
        // No fill for the active project: the current session card is the one
        // selection. The active project only reads brighter; others are muted.
        .when(true, el => hovered(el, t))
        .on_click(() => { if (space) run("space.select", { id: space.id }); })
        .when(Boolean(space), el => el.on_mouse_down("right", () => this.menu(space)))
        .child(button(`${id}-fold`, `fold-${folded ? "right" : "down"}`, folded ? L("Expand", "Развернуть") : L("Collapse", "Свернуть"), cx => this.toggle(id, cx), 16))
        .child(nested ? svg(px("branch")).size(14).flex_none().text_color(active ? t.foreground : t.dim) : projectTile(t, space, name, 18, colorMap).opacity(active ? 1 : 0.55))
        .child(div().flex_1().min_w(0).truncate().text_size(nested ? 12 : fBody)
          .when(nested, el => el.font_family(monoFont))
          .when(!nested, el => el.font_weight(wSemi)).text_color(active ? t.foreground : t.muted).tooltip(hint || name).child(name))
        // A worktree says what it is in words, not only with the branch icon.
        .when(nested, el => el.child(div().flex_none().h(15).px(4).flex().items_center().border_1().border_color(t.border)
          .font_family(monoFont).text_size(9).text_color(t.dim).tooltip(hint).child("WORKTREE")))
        .when(Boolean(detail) && !TRUNK.has(detail), el => el.child(branchMark(detail)))
        .when(Boolean(status), el => el.child(owner.status(t, { status }, true)))
        .when(Boolean(afk), el => el.child(div().flex_none().h(15).px(4).flex().items_center().border_1().border_color(t.foreground)
          .font_family(monoFont).text_size(9).text_color(t.foreground).child(afk)))
        .when(members.length > 0, el => el.child(div().min_w(16).h(16).px(3).flex().items_center().justify_center().border_1().border_color(t.border)
          .font_family(monoFont).text_size(10).text_color(t.dim).tooltip(L(`Agents: ${members.length}`, `Агентов: ${members.length}`)).child(String(members.length))))
        .when(Boolean(afkRoot), el => el.child(button(`afk-${id}`, "clock", "AFK Mode", () => openAfk(afkRoot, name, adds.id))))
        .when(Boolean(space), el => el.child(button(`${id}-add`, "plus", L("New session / worktree", "Новая сессия / worktree"), () => this.add(adds))));
    };
    // The rail is a line drawn first, so a card's selection bar can cover it.
    const rail = el => el.relative().pl(5).child(div().absolute().left(0).top(0).bottom(0).w(1).bg(t.border));
    const rows = [];
    const machineList = machines();
    const machineByName = new Map(machineList.map(m => [m.name, m]));
    const machineNames = [...new Set([...projects.map(p => p.machine), ...machineList.map(m => m.name)])];
    const allProjectKeys = projects.map(p => p.key);
    // One section per computer once any remote machine is known: this Mac first.
    const showMachines = machineNames.some(Boolean);
    machineNames.forEach((machine, at) => {
      const mine = projects.filter(p => p.machine === machine);
      const peers = mine.map(p => p.key);
      if (showMachines && collapsed && at > 0) rows.push(div().h(1).mx(10).my(6).flex_none().bg(t.border));
      if (showMachines && !collapsed) {
        const state = machine ? machineByName.get(machine)?.layout : "ready";
        const away = state !== "ready";
        rows.push(h_flex().id(`projects-machine-${machine ?? "local"}`).h(28).mt(at > 0 ? 10 : 2).px(8).gap(7).items_center().flex_none()
          .font_family(monoFont).text_size(fMeta).text_color(t.muted)
          .child(svg(px(machine ? "server" : "monitor")).size(13).flex_none().text_color(away ? t.blocked : t.dim))
          .child(div().flex_none().max_w(180).truncate().font_weight(wSemi).child(machine ? machine.toUpperCase() : thisComputer()))
          .child(div().flex_1().h(1).bg(t.border))
          .when(away, el => el.child(div().text_size(10).text_color(t.blocked).child(state === "loading" ? L("connecting", "подключаю") : L("offline", "нет связи")))));
        if (!mine.length) rows.push(div().px(28).pb(4).text_size(11).text_color(t.dim).child(L("No open projects", "Нет открытых проектов")));
      }
      for (const project of mine) {
        const id = `project-${project.key}`, members = project.checkouts.flatMap(c => c.members);
        const main = project.checkouts.find(c => !c.meta.linked);
        const front = main ?? project.checkouts[0];
        const target = preferredSpace(rootSpaces(front), allPanes, agentTabs);
        const active = project.checkouts.some(c => c.spaces.some(s => s.active));
        if (collapsed) {
          rows.push(h_flex().id(id).h(34).flex_none().items_center().justify_center()
            .when(active, el => current(el, t)).when(!active, el => hovered(el, t)).tooltip(machine ? `${project.name} · ${machine}` : project.name)
            .on_click(() => run("space.select", { id: target.id })).child(projectTile(t, target, project.name, 20, colorMap)));
          rows.push(...members.flatMap(a => withKids(a, index.get(a.address))));
          continue;
        }
        const tip = [main?.root || project.main, main?.branch && L(`Branch: ${main.branch}`, `Ветка: ${main.branch}`)].filter(Boolean).join("\n");
        const afkRoot = machine ? null : main?.root || project.main || front.root;
        rows.push(this.drag(head(id, project.name, members, active, target, false, tip, main?.branch, front.spaces.find(s => s.active) ?? target, afkRoot), t, "project", project.key, JSON.stringify(machine), peers,
          (from, to) => setShared(PROJECT_ORDER, moved(allProjectKeys, from, to))));
        if (this.folded.has(id)) continue;
        // Everything a project owns hangs on one rail under its fold arrow: the
        // main checkout's sessions first, then each worktree in its own box.
        const inside = [];
        for (const c of project.checkouts) {
          const cid = `checkout-${c.key}`, nested = Boolean(c.meta.linked);
          const part = [];
          if (nested) part.push(head(cid, c.branch || leaf(c.root), c.members, c.spaces.some(s => s.active), preferredSpace(c.spaces, allPanes, agentTabs), true, `${c.root}\n${L("Git worktree of this project", "Git worktree этого проекта")}`, null));
          if (!nested || !this.folded.has(cid)) {
            if (c.meta.unavailable) part.push(h_flex().pl(10).pb(4).gap(6).items_center().font_family(mono()).text_size(10).text_color(t.blocked)
              .child(div().size(5).flex_none().bg(t.blocked)).child(L("Folder unavailable", "Папка недоступна")));
            part.push(v_flex().id(`checkout-content-${c.key}`).flex_none().min_w(0).children(c.members.flatMap(a => withKids(a, index.get(a.address)))));
          }
          if (!nested) { inside.push(...part); continue; }
          // A worktree branches off the project rail and carries its own rail.
          const [top, ...body] = part;
          inside.push(v_flex().id(`checkout-box-${c.key}`).flex_none().min_w(0).mt(2)
            .child(h_flex().min_w(0).items_center().child(div().w(7).h(1).ml(-5).flex_none().bg(t.border)).child(div().flex_1().min_w(0).child(top)))
            .when(body.length > 0, el => el.child(rail(v_flex().min_w(0).ml(13)).children(body))));
        }
        rows.push(rail(v_flex().id(`project-content-${project.key}`).flex_none().min_w(0).ml(12).pb(4)).children(inside));
      }
    });
    return this.frame(rows, collapsed, t, view);
  }

  // Sessions tab: every agent in one list, most urgent and most recent first;
  // each card says which project (and worktree branch) it works in.
  sessions(cx, owner, projects, entries, withKids, collapsed, t, all, ctx = {}) {
    roles.refreshOnFocus(cx);
    const { allPanes = null, agentTabs = null, colorMap = null } = ctx;
    const monoFont = mono();
    const rScale = radius(1);
    const home = new Map();
    for (const p of projects) {
      const main = p.checkouts.find(c => !c.meta.linked);
      const tile = preferredSpace(rootSpaces(main ?? p.checkouts[0]), allPanes, agentTabs);
      for (const c of p.checkouts) for (const s of c.spaces) home.set(s.id, { p, c, tile });
    }
    const cwdOf = new Map(entries.map(e => [e.space.id, e.cwd]));
    const liveByAddr = ctx.liveByAddr ?? new Map(all.map(x => [x.address, x]));
    const spaceById = new Map(entries.map(e => [e.space.id, e.space]));
    const manual = shared(SESSIONS_MANUAL) === true;
    const order = ctx.sessionOrder ?? listOr(shared(SESSION_ORDER));
    const orderMap = ctx.sessionOrderMap ?? new Map(order.map((k, i) => [k, i]));
    const all2 = projects.flatMap(p => p.checkouts.flatMap(c => c.members));
    const urgencyMap = new Map();
    for (const a of all2) {
      let best = ranks[a.status] ?? 0;
      for (const s of owner.tree(all, a.address)) {
        const rk = ranks[owner.listed?.get(s.t.address) ?? s.t.status] ?? 0;
        if (rk > best) best = rk;
      }
      urgencyMap.set(a.address, best);
    }
    const urgencyOf = a => urgencyMap.get(a.address) ?? 0;
    const byUrgency = list => [...list].sort((x, y) => urgencyOf(y) - urgencyOf(x) || owner.since(y) - owner.since(x));
    // By hand: new sessions (not placed yet) come first, by urgency, then the placed ones.
    let flat;
    if (manual) {
      const unplaced = [], placed = [];
      for (const a of all2) (orderMap.has(a.address) ? placed : unplaced).push(a);
      flat = [...byUrgency(unplaced), ...byOrder(placed, a => a.address, orderMap)];
    } else {
      flat = byUrgency(all2);
    }
    if (!collapsed) {
      const shown = flat.map(a => a.address);
      owner.dragCard = (el, a) => this.drag(el, t, "agent", a.address, "sessions", shown, (from, to) => { this.reorderAgents(shown, from, to); setShared(SESSIONS_MANUAL, true); });
      owner.roleBadge = new Map();
      for (const a of flat) {
        const agentType = normalizeAgentType(a);
        if (!agentType) continue;
        const machine = (a.address.includes("/") ? a.address.split("/")[0] : null) ?? spaceById.get(a.space)?.machine ?? null;
        const term = liveByAddr.get(a.address);
        const proj = roles.inspectTerminalProject(cx, a.address, term?.cwd ?? null, machine, term?.created_ms ?? null);
        const remote = proj.status === "remote";
        const readyRoles = roles.loaded && !roles.disabled && !roles.readOnly;
        const res = (!remote && roles.loaded) ? roles.resolve(agentType, proj.projectKey) : { role: null, roles: [], models: {}, source: "none", projectState: undefined };
        const roleList = res.roles ?? (res.role ? [res.role] : []);
        const roleModels = res.models ?? {};
        const isProjectMulti = !remote && roles.loaded && entryRoles(res.projectState).length > 1;
        const nonOrch = roleList.filter(r => r !== "orchestrator");
        const parentPicked = term?.parent && nonOrch.length === 1 ? nonOrch[0] : null;
        const displayRole = parentPicked ?? res.role;
        const extraCount = !parentPicked && roleList.length > 1 ? roleList.length - 1 : 0;
        const active = readyRoles && proj.status === "ready" && Boolean(proj.projectKey) && !isProjectMulti;
        const shortRole = r => r === "orchestrator" ? L("ORC", "ОРК") : r === "helper" ? L("HLP", "ПОМ") : r === "reviewer" ? L("REV", "РЕВ") : "—";
        const fullRole = r => r === "orchestrator" ? L("Orchestrator", "Оркестратор") : r === "helper" ? L("Helper", "Помощник") : r === "reviewer" ? L("Reviewer", "Ревьюер") : "";
        const roleWithModel = r => {
          const spec = roleModels[r];
          const parts = [spec?.model, spec?.effort].filter(Boolean);
          return parts.length ? `${fullRole(r)} (${parts.join(" · ")})` : fullRole(r);
        };
        const label = remote ? "—" : displayRole ? (extraCount > 0 ? `${shortRole(displayRole)} +${extraCount}` : shortRole(displayRole)) : "—";
        const roleText = remote
          ? L("Remote machine", "Удалённая машина")
          : !roles.loaded && !roles.disabled
            ? L("Loading roles…", "Загружаю роли…")
            : roleList.length > 0
              ? roleList.map(roleWithModel).join(", ")
              : L("No role assigned", "Роль не назначена");
        const sourceText = remote
          ? L("roles are local only", "роли только локально")
          : !roles.loaded && !roles.disabled
            ? L("waiting for roles.json", "ожидаю загрузку roles.json")
            : proj.status === "home"
              ? (res.role ? L(`default for ${agentType} (home folder)`, `по умолчанию для ${agentType} (домашняя папка)`) : L("home folder (defaults only)", "домашняя папка (только по умолчанию)"))
              : (proj.status === "pending" || proj.status === "unavailable")
                ? L("resolving terminal project folder…", "определяю папку проекта терминала…")
                : (roles.readOnly && roles.errorMessage)
                  ? roles.errorMessage
                  : res.source === "project" && res.projectState === null
                    ? L(`disabled for ${proj.projectKey}`, `отключена для проекта ${proj.projectKey}`)
                    : res.source === "project"
                      ? L(`for ${proj.projectKey}`, `для проекта ${proj.projectKey}`)
                      : proj.projectKey
                        ? L(`default for ${agentType} (project: ${proj.projectKey})`, `по умолчанию для ${agentType} (проект: ${proj.projectKey})`)
                        : L(`default for ${agentType}`, `по умолчанию для ${agentType}`);
        const tip = [
          `${roleText} · ${sourceText}`,
          isProjectMulti
            ? L("Multiple roles — change in OPEN PROJECT", "Несколько ролей — меняются в OPEN PROJECT")
            : active
              ? L("Click to change role for this project", "Клик — сменить роль для этого проекта")
              : null,
        ].filter(Boolean).join("\n");
        const badFile = roles.error === "corrupt" || roles.error === "newer";
        const borderColor = badFile ? t.blocked : displayRole === "orchestrator" ? alpha(t.accent, "90") : displayRole === "reviewer" ? alpha(t.done ?? t.accent, "80") : t.border;
        const bgColor = displayRole === "orchestrator" ? alpha(t.accent, "1a") : displayRole === "reviewer" ? alpha(t.done ?? t.accent, "18") : displayRole === "helper" ? t.surface : null;
        const textColor = badFile ? t.blocked : (displayRole === "orchestrator" || displayRole === "reviewer") ? t.foreground : displayRole === "helper" ? t.muted : t.dim;
        owner.roleBadge.set(a.address, div().id(`role-${a.address}`).h(18).px(5).flex_none().flex().items_center().justify_center()
          .rounded(4 * rScale).border_1().border_color(borderColor).when(Boolean(bgColor), el => el.bg(bgColor))
          .font_family(monoFont).text_size(9).text_color(textColor).tooltip(tip)
          .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); this.release(); })
          .on_mouse_up("left", (_e, cx) => { cx.stop_propagation(); this.release(); })
          .on_click((_e, cx) => {
            cx.stop_propagation();
            this.release();
            if (!active) return;
            cx.spawn(async acx => {
              try {
                const outcome = await roles.verifyAndCycleProjectRole({
                  address: a.address,
                  rawCwd: term?.cwd ?? null,
                  machine,
                  createdMs: term?.created_ms ?? null,
                  expectedKey: proj.projectKey,
                  agentType,
                }, acx);
                if (!outcome.ok && (outcome.reason === "stale-target" || outcome.reason === "stale-terminal")) {
                  notify({ title: L("Session or project changed", "Сессия или проект изменились"), body: L("The card was updated; click again to change its role.", "Карточка обновлена — нажми ещё раз для смены роли."), level: "info" });
                } else if (!outcome.ok && outcome.reason === "multi") {
                  notify({ title: L("Multiple roles", "Несколько ролей"), body: L("Multiple roles — change in OPEN PROJECT", "Несколько ролей — меняются в OPEN PROJECT"), level: "info" });
                }
              } catch (err) {
                notify({ title: L("Could not save role", "Не удалось сохранить роль"), body: String(err?.message ?? err), level: "warning" });
              }
            });
          })
          .when(active, el => el.cursor_pointer().hover(s => s.bg(t.hover).border_color(t.input)))
          .when(!active, el => el.opacity(0.5))
          .child(label));
      }
    }
    setAgentOrder([...new Set(flat.flatMap(a => [a.address, ...owner.tree(all, a.address).map(s => s.t.address)]))]);
    owner.caption = new Map(flat.map(a => {
      const where = home.get(a.space);
      const sub = where?.c.subfolders.get(a.space);
      const name = sub ?? where?.p.name ?? leaf(cwdOf.get(a.space) ?? "");
      const branch = where?.c.meta.linked ? where.c.branch || leaf(where.c.root) : null;
      return [a.address, h_flex().min_w(0).gap(5).items_center().tooltip((!sub && where?.c.root) || cwdOf.get(a.space) || name)
        .child(projectTile(t, where?.tile, where?.p.name ?? name, 13, colorMap))
        .child(div().min_w(0).truncate().text_color(t.muted).child(name))
        .when(Boolean(branch), el => el.child(svg(px("branch")).size(11).flex_none()).child(div().min_w(0).max_w(90).truncate().font_family(monoFont).text_size(10).child(branch)))];
    }));
    // By status: the same sections as the Workshop (need you, done, working,
    // resting); each header folds its section. By hand: one flat list.
    const rows = [];
    const rolesNotice = roles.errorMessage || roles.rulesError;
    if (!collapsed && rolesNotice) {
      rows.push(div().id("sessions-roles-error").mx(6).mb(4).px(8).py(5).rounded(radius(6)).border_1().border_color(alpha(t.blocked, "50")).bg(alpha(t.blocked, "14"))
        .text_size(fontSize("agents.meta")).text_color(t.blocked).child(rolesNotice));
    }
    const sectionCounts = new Map();
    if (!manual && !collapsed) {
      for (const a of flat) {
        const r = urgencyOf(a) || ranks.idle;
        sectionCounts.set(r, (sectionCounts.get(r) ?? 0) + 1);
      }
    }
    let last = null;
    flat.forEach((a, i) => {
      const r = urgencyOf(a) || ranks.idle, id = `sessions-sec-${r}`;
      if (!manual && !collapsed && last !== r) {
        last = r;
        rows.push(this.section(cx, owner, t, id, r, sectionCounts.get(r) ?? 0));
      }
      if (manual || collapsed || !owner.folded.has(id)) rows.push(...withKids(a, i));
    });
    if (!flat.length && !collapsed) rows.push(v_flex().px(10).pt(10).gap(6)
      .child(div().font_family(appearance().fonts.mono).text_size(fontSize("agents.secondary")).text_color(t.foreground).frames(typed(L("> start an agent", "> запусти агента")), 110))
      .child(div().text_size(fontSize("agents.meta")).text_color(t.dim).child(L("Agent sessions from every project show up here.", "Здесь появятся сессии агентов из всех проектов."))));
    return this.frame(rows, collapsed, t, "sessions", manual);
  }

  // A status section header in SESSIONS: colored mark, label, count, fold.
  section(cx, owner, t, id, r, count) {
    const open = !owner.folded.has(id), status = SECTION_STATUS[r];
    return h_flex().id(id).h(26).px(8).pt(6).flex_none().gap(6).items_center().cursor_pointer()
      .font_family(mono()).text_size(fontSize("agents.meta")).font_weight(appearance().weights.medium)
      .hover(s => s.text_color(t.foreground))
      .on_click((_e, cx) => { open ? owner.folded.add(id) : owner.folded.delete(id); cx.notify(); })
      .when(Boolean(status), el => el.child(div().size(6).flex_none().bg(t[status])))
      .child(div().truncate().text_color(t[status] ?? t.dim).child(SECTION()[r]))
      .child(div().text_color(t.dim).child(String(count)))
      .child(div().flex_1())
      .when(!open, el => el.child(svg(px("fold-right")).size(14).flex_none().text_color(t.dim)));
  }

  // The column: PROJECTS | SESSIONS | ARCHIVE tabs, the open button and the scrolling list.
  frame(rows, collapsed, t, view, manual = false) {
    const label = () => div().font_family(labelFont() ?? appearance().fonts.ui).text_size(fontSize("files.body"));
    const tab = (id, text) => {
      const on = view === id;
      return div().id(`projects-view-${id}`).h_full().flex_none().flex().items_center().border_b(2).border_color(on ? t.foreground : t.chrome)
        .when(!on, el => el.cursor_pointer().hover(s => s.text_color(t.muted)).on_click((_e, cx) => { setShared(VIEW, id); cx.notify(); }))
        .child(on ? glitchy(label, text, t, { color: t.foreground, at: 40, length: 230 }) : label().text_color(t.dim).child(text));
    };
    return v_flex().size_full().min_h(0).bg(t.chrome)
      .child(h_flex().h(36).px(collapsed ? 4 : 10).flex_none().items_center().gap(10)
        .when(!collapsed, el => el.child(tab("projects", L("PROJECTS", "ПРОЕКТЫ"))).child(tab("sessions", L("SESSIONS", "СЕССИИ"))).child(tab("archive", L("ARCHIVE", "АРХИВ"))))
        .child(div().flex_1())
        // SESSIONS sorts like the Workshop did: by status, or in your own order.
        .when(view === "sessions" && !collapsed, el => el.child(h_flex().flex_none().gap(2).items_center().children([
          ["sessions-sort-status", "clock", L("By status: need you, done, working, resting", "По статусу: ждут тебя, готово, работают, отдыхают"), false],
          ["sessions-sort-manual", "order", L("Your order (drag to arrange)", "Свой порядок (перетаскивай)"), true],
        ].map(([id, icon, hint, hand]) => {
          const on = manual === hand;
          return div().id(id).size(22).flex_none().flex().items_center().justify_center().tooltip(hint)
            .when(on, e => e.bg(t.raised).text_color(t.foreground))
            .when(!on, e => e.cursor_pointer().text_color(t.dim).hover(h => h.text_color(t.foreground))
              .on_click((_e, cx) => { cx.stop_propagation(); setShared(SESSIONS_MANUAL, hand); cx.notify(); }))
            .child(svg(px(icon)).size(14));
        }))))
        // Open project: a bare Finder-style folder icon at its native 16px.
        .child(div().id("project-new").size(26).flex_none().flex().items_center().justify_center().rounded(radius(5))
          .text_color(t.muted).cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground))
          .tooltip(L(`Open project… (${shortcut("⌘N", "Ctrl+Shift+N")})`, `Открыть проект… (${shortcut("⌘N", "Ctrl+Shift+N")})`))
          .on_click((_e, cx) => { cx.stop_propagation(); openProjectDialog(); })
          .child(svg(px("project-open")).size(16).flex_none())))
      .child(v_flex().id("project-list").flex_1().min_h(0).px(collapsed ? 0 : 6).pb(12).overflow_y_scrollbar().mode("always")
        // A release or exit anywhere else ends a drag without moving anything.
        .on_mouse_up("left", (_e, cx) => { if (this.pressed) { this.pressed = null; this.over = null; cx.notify(); } })
        .on_hover((on, cx) => { if (!on && this.pressed) { this.pressed = null; this.over = null; cx.notify(); } })
        .children(rows));
  }
}
