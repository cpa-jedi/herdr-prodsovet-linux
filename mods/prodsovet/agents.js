import { stored, isRecord } from "./storage.js";
import { appearance, fontSize, metric, radius, style, labelFont, L } from "./appearance.js";
// SPDX-License-Identifier: Apache-2.0
// ProdAdvice for Herdr: customized interface and behavior, 2026. See NOTICE.
// Agents in grouped or priority views; parents take their most urgent sub-agent's place.

import { div, image, svg } from "gpui-kit";
import { word, artFrame, artPath, artKind, ART_FRAMES } from "./creatures.js";
import { conversationTitle } from "./antigravity-titles.js";
import { customSessionName, manualTabName } from "./session-names.js";
import { readSessionNames, openSessionMenu } from "./session-rename.js";
import { workspace, syncWorkspaceRoots, alpha, safeTheme, samePath, basename } from "./filesystem.js";
import { syncSpaceColors } from "./space-colors.js";
import { ProjectTree, VIEW as PROJECTS_VIEW } from "./projects.js";
import { archive } from "./archive.js";
import { roles } from "./roles.js";
import { NeedsYouTooltip } from "./needs-tooltip.js";
import { PermissionActions } from "./permission-actions.js";
import { userConfig } from "./user-config.js";
import { agency, accentOf, activitySpinner, googleActivityColor, current, onRail, hovered, glitchy, halftone, typed, px, icon as assetIcon, settled, readBackgroundTurns } from "./agency.js";
import { v_flex, h_flex } from "gpui-base";
import { agents, terminals, panes, focused, spaces, run, theme, shared, setShared, setAgentOrder, openOverlay, closeOverlay, props, window, layout, appHome, exec, settings, home } from "herdr";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;
const sidebarUnavailable = () => {
  const node = find(layout(), "sidebar");
  return !node || (node.size?.px ?? Infinity) < 160 || node.visible === false || node.hidden === true;
};
const animationsDisabled = () => {
  const s = typeof settings === "function" ? settings() : null;
  return s?.reduced_motion === true || s?.reducedMotion === true || s?.animations === false;
};

// Max sprite redraw rate (~4 fps, down from 10 fps) and card-count cutoff above
// which only active/hovered/working/blocked mascots advance frames.
export const SPRITE_INTERVAL_MS = 250;
export const SPRITE_ACTIVE_ONLY_THRESHOLD = 16;

// Index live terminals by parent address, preserving input order.
export function buildChildrenIndex(all) {
  const byParent = new Map();
  for (const k of all) {
    if (k.state !== "live" || !k.parent) continue;
    let bucket = byParent.get(k.parent);
    if (!bucket) { bucket = []; byParent.set(k.parent, bucket); }
    bucket.push(k);
  }
  return byParent;
}

export function labelFromSpaceRoot(space, root, homePath = home()) {
  if (!space || space.named) return space?.name ?? "";
  if (!root) return space.name;
  return !space.machine && samePath(root, homePath) ? "~" : basename(root) || space.name;
}

// To the rail (on macOS wide enough for the traffic lights), or back to the width it had.
function toggleSidebar() {
  const width = find(layout(), "sidebar")?.size?.px;
  if (!narrow()) setShared("sidebar.width", width);
  // Mods edited before the rail went by width still read the flag.
  setShared("sidebar.collapsed", !narrow());
  run("layout.resize", { id: "sidebar", px: narrow() ? (shared("sidebar.width") ?? 268) : window()?.platform === "macos" ? 76 : 44 });
}

// Drops what an agent puts before its title: a status glyph or spinner and the separator
// after it ("✦  Working", "⠋ - Thinking"), and Codex's blinking "[ ! ] " / "[ . ] " mark.
// Stops at an opening bracket or quote, so a title that starts with one ("[web] login") keeps it.
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();

function leadPanes(all) {
  const leads = new Map();
  for (const p of all) {
    if (!p.terminal) continue;
    const current = leads.get(p.tab);
    // First agent, else first focused terminal, else first terminal in the tab.
    if (!current || (!current.program?.agent && (p.program?.agent || (!current.focused && p.focused)))) leads.set(p.tab, p);
  }
  return leads;
}

// Codex titles are "thread-id | thread-name | project-name": session_fork needs
// the id first, the card shows only the dialog's name (project is the space already).
function codexName(raw) {
  const s = (raw ?? "").replace(/^[^\p{L}\p{N}~/]+/u, "");
  const m = s.match(/^(?:Thread(?: ID)?[: ]+)?[0-9a-f]{8}-[0-9a-f-]*(?:\.\.\.|\u2026)?(?:\s*\|\s*(.*))?$/i);
  if (!m) return raw;
  const parts = (m[1] ?? "").split(/\s*\|\s*/).filter(Boolean);
  parts.pop();
  return parts.join(" | ");
}

function sameId(live, l) {
  const id = l?.terminal ?? l?.address;
  if (!id) return false;
  const bare = id.includes("/") ? id.split("/").pop() : id;
  return live === id || live === bare;
}

function title(tab, l, terminal, customName = null) {
  if (customName) return customName;
  const manual = manualTabName(tab, l?.program?.name);
  if (manual) return manual;
  const conversation = conversationTitle(l, terminal);
  if (conversation && (!tab.named || tab.name === l.program.name)) return conversation;
  const prog = l?.program?.name;
  const live = clean(codexName(l?.title));
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((l?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && !sameId(live, l) && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== l?.program?.key;
  return (tab.name === prog || !tab.named) && telling ? live : tab.name;
}
const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
// A sub-agent without a pane isn't in agents(): its raw word, error counting as
// blocked. It's never done: it reports to its parent, and the parent's done is the news.
const kidStatus = (k, listed, byAddr = null, bgTurns = null) => {
  const s = listed.get(k.address) ?? settled(k.status, k.address, byAddr, bgTurns);
  return s === "error" ? "blocked" : s === "done" ? "idle" : s;
};
const showChildStatus = status => status === "working" || status === "blocked";
const SORTS = [
  { id: "priority", label: () => L("By urgency", "По срочности"), icon: "clock" },
  { id: "grouped", label: () => L("By space", "По пространствам"), icon: "layers" },
];
const sortOf = () => SORTS.find((s) => s.id === shared("agents.sort")) ?? SORTS[0];
const SECTION = () => ({ 4: L("NEED YOU", "ЖДУТ ТЕБЯ"), 3: L("DONE", "ГОТОВО"), 2: L("WORKING", "РАБОТАЮТ"), 1: L("RESTING", "ОТДЫХАЮТ") });
const chrome = (name) => assetIcon(name, `mods/workspace-chrome/${name}.svg`);
const SECTION_STATUS = { 4: "blocked", 3: "done", 2: "working" };

function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

// The agent's icon from the app's program table: a one-color glyph or a picture.
function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

export class Agents {
  init(_props, cx) {
    if (props()?.sortMenu) return;
    this.folded = new Set();
    this.lastAgentBySpace = new Map();
    this.needsTip = new NeedsYouTooltip();
    this.permActions = new PermissionActions();
    this.configCx = cx;
    userConfig.attach(cx);
    if (props()?.role === "projects") {
      this.projects = new ProjectTree();
      this.projects.init(cx);
      archive.attach(this, cx);
      this.rolesCx = cx;
      roles.attach(cx);
    } else {
      syncWorkspaceRoots();
      syncSpaceColors();
    }
    // Each agent's last state and when it changed (ms), kept across restarts.
    this.changed = stored("changed", {});
    for (const [address, change] of Object.entries(this.changed)) {
      if (!isRecord(change)) delete this.changed[address];
    }
    this.pendingPins = stored("pins", []).filter(address => typeof address === "string");
    if (!this.pendingPins.length) localStorage.removeItem("pins");
    this.migratingPins = new Set();
    cx.timer.every(30000, (cx) => cx.notify());
    // Art shows once its files exist; checked now and every minute.
    this.hasArt = false;
    const probe = (cx) => cx.spawn(async (cx) => {
      let ok = false;
      try { ok = (await exec("test", ["-f", `${appHome()}/mods/prodsovet/art/creatures/codex-working.png`])).code === 0; } catch {}
      if (ok !== this.hasArt) { this.hasArt = ok; cx.notify(); }
    });
    probe(cx);
    cx.timer.every(60000, probe);
    // The sprite clock: ~4 fps max, only while visible characters are animating.
    // 250 ms covers 2.5 legacy 100 ms frames (and 750 ms idle covers 2.5 legacy
    // 300 ms frames); alternating +2/+3 keeps the 16-frame period at 1600 ms
    // (working) and 4800 ms (idle).
    this.tick = 0;
    this.spriteAcc = 0;
    this.hasAnimatedSprites = true;
    cx.timer.every(SPRITE_INTERVAL_MS, (cx) => {
      if (!this.hasArt || !this.drawn || this.hasAnimatedSprites === false) return;
      if (sidebarUnavailable() || window?.()?.visible === false || animationsDisabled()) return;
      // All asleep: a third of the rate, the breathing is slow anyway.
      this.beat = (this.beat ?? 0) + 1;
      if (!this.busy && this.beat % 3) return;
      this.spriteAcc = (this.spriteAcc ?? 0) + 5;
      const delta = this.spriteAcc >> 1;
      this.spriteAcc &= 1;
      this.tick = (this.tick + delta) % (ART_FRAMES * 1000);
      cx.notify();
    });
  }

  // The archive's journal: the owning copy writes what is still unsaved.
  async close(cx) {
    this.needsTip?.dispose();
    this.permActions?.dispose();
    userConfig.detach(this.configCx);
    if (this.projects) {
      roles.detach(this.rolesCx);
      await archive.release(this, cx);
    }
  }

  // Stamps agents whose state changed. Done and idle count as one: looking at a
  // finished agent turns done into idle, and looking isn't the agent doing anything.
  track(list, now) {
    let dirty = false;
    for (const a of list) {
      const s = a.status === "done" ? "idle" : a.status;
      if (this.changed[a.address]?.s === s) continue;
      this.changed[a.address] = { s, at: now };
      dirty = true;
    }
    if (!dirty) return;
    // Gone and old: the list alone is empty right after a start.
    const listed = new Set(list.map((a) => a.address));
    for (const [k, c] of Object.entries(this.changed)) if (!listed.has(k) && now - c.at > 30 * 86400000) delete this.changed[k];
    localStorage.setItem("changed", JSON.stringify(this.changed));
  }

  // Keep offline pins until their terminal returns, and keep each pending until
  // core echoes the label so a failed write doesn't erase the old pin.
  migratePins(all) {
    const listed = new Map(all.filter((t) => t.state === "live").map((t) => [t.address, t]));
    const pending = this.pendingPins.filter((address) => {
      const terminal = listed.get(address);
      if (!terminal) return true;
      if (terminal.labels?.["herdr.pinned"]) return false;
      if (!this.migratingPins.has(address)) {
        this.migratingPins.add(address);
        run("terminal.pin", { terminal: address, pinned: true });
      }
      return true;
    });
    if (pending.length === this.pendingPins.length) return;
    this.pendingPins = pending;
    if (pending.length) localStorage.setItem("pins", JSON.stringify(pending));
    else localStorage.removeItem("pins");
  }

  since(a) {
    return this.changed[a.address]?.at ?? 0;
  }

  rank(a) {
    return RANK[a.status] ?? 0;
  }

  sortMenu(t) {
    const on = sortOf().id;
    return v_flex()
      .w_full()
      .p(5)
      .bg(t.popover)
      .text_size(fontSize("agents.menu"))
      .child(div().px(8).pt(4).pb(6).text_size(fontSize("agents.section")).text_color(t.dim).child(L("SORT", "СОРТИРОВКА")))
      .children(SORTS.map((s) => h_flex()
        .id(`sort-${s.id}`)
        .h(metric("agents.menuRow"))
        .px(8)
        .gap(9)
        .rounded(radius(7))
        .items_center()
        .text_color(t.foreground)
        .hover((el) => el.bg(t.hover))
        .on_click(() => {
          setShared("agents.sort", s.id);
          closeOverlay(props().overlay);
        })
        .child(svg(chrome(s.icon)).size(agency() ? 15 : 14).flex_none().text_color(t.muted))
        .child(div().flex_1().child(s.label()))
        .when(s.id === on, (el) => el.child(svg(chrome("check")).size(agency() ? 15 : 14).flex_none().text_color(t.foreground)))));
  }

  peek(addr) {
    run("terminal.peek", { terminal: addr });
  }

  _walkTree(byParent, addr, lead, origin, seen) {
    if (seen.has(addr)) return [];
    seen.add(addr);
    const raw = byParent.get(addr);
    if (!raw || !raw.length) return [];
    const kids = raw.filter((k) => !seen.has(k.address)
      && (!this.projects || !this.projectSpaces?.has(k.address) || this.projectSpaces.get(k.address) === origin));
    const out = [];
    for (let i = 0; i < kids.length; i++) {
      const k = kids[i];
      const last = i === kids.length - 1;
      out.push({ t: k, lines: [...lead, last ? "└" : "├"] });
      const sub = this._walkTree(byParent, k.address, [...lead, last ? "" : "│"], origin, seen);
      for (let j = 0; j < sub.length; j++) out.push(sub[j]);
    }
    return out;
  }

  // Live sub-agents of `addr`, depth first, each with the tree lines in front of it.
  tree(all, addr, lead = [], origin = this.projectSpaces?.get(addr)) {
    const indexed = this._childrenAll === all ? this._childrenIndex : null;
    const topCall = lead.length === 0 && origin === this.projectSpaces?.get(addr);
    if (topCall && indexed) {
      const hit = this._treeCache?.get(addr);
      if (hit) return hit;
    }
    const byParent = indexed ?? buildChildrenIndex(all);
    const out = this._walkTree(byParent, addr, lead, origin, new Set());
    if (topCall && indexed) this._treeCache?.set(addr, out);
    return out;
  }

  subRow(t, s, shown, compact, live, namesMap = null, bgTurns = null, ui = null) {
    const k = s.t;
    const st = kidStatus(k, this.listed, live, bgTurns);
    const google = st === "working" ? googleActivityColor(k, live, t) : null;
    const on = k.address === shown;
    const isAgency = ui ? ui.isAgency : agency();
    const rScale = ui ? ui.rScale : radius(1);
    const monoFont = ui ? ui.monoFont : appearance().fonts.mono;
    const compactRowH = ui ? ui.mCompactRow : metric("agents.compactRow");
    const compactFont = ui ? ui.fCompact : fontSize("agents.compact");
    const resolvedNames = namesMap ?? readSessionNames();
    return h_flex()
      .id(`sub-${k.address}`)
      .pl(39)
      .pr(8)
      .rounded(8 * rScale)
      .h(compactRowH)
      .flex_none()
      .gap(0)
      .items_center()
      .text_size(compactFont)
      .when(on && !isAgency, (el) => el.bg(t.raised))
      .when(on && isAgency, (el) => (this.rail ? onRail : current)(el, t))
      .when(!on && !isAgency, (el) => el.hover((s) => s.bg(t.hover)))
      .when(!on && isAgency, (el) => hovered(el, t))
      .on_click(() => (this.listed.has(k.address) ? run("pane.focus", { terminal: k.address }) : this.peek(k.address)))
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.subMenu(k.address); })
      .on_hover((over, cx) => {
        if (over) this.hoveredSub = k.address;
        else if (this.hoveredSub === k.address) this.hoveredSub = null;
        cx.notify();
      })
      .when(!isAgency, el => el.children(s.lines.map(l => div().self_start().mt(-4).w(9).h(17).mr(4).flex_none()
        .when(Boolean(l), el => el.border_l(1.5).border_color(t.input))
        .when(l === "└" || l === "├", el => el.border_b(1.5).rounded_bl(6 * rScale)))))
      // Agency: the tree in box-drawing text; a working branch lights in the agent's color.
      .when(isAgency, el => el.child(div().flex_none().mr(5).font_family(monoFont)
        .text_color(st === "working" ? google ?? accentOf(k.program, t) : t.input)
        .child(s.lines.map((l, i) => (i === s.lines.length - 1 ? `${l}─` : l ? `${l} ` : "  ")).join(""))))
      .child(div().flex_1().truncate().text_color(on ? t.foreground : t.muted).child(customSessionName(resolvedNames, k.address) || k.name || conversationTitle(k, k) || k.template || k.program?.name || k.address))
      .when(this.hoveredSub === k.address, el => el.child(this.subMenuButton(t, k)))
      .when(showChildStatus(st), el => el.child(this.status(t, {
        ...k,
        status: st,
        since: k.since ?? k.status_ms ?? null,
        reportMsg: k.report?.msg ?? null,
      }, compact, google)));
  }

  subMenuButton(t, k) {
    return div().id(`sub-more-${k.address}`).size(20).mr(4).flex_none().flex().items_center().justify_center()
      .rounded(radius(4)).text_color(t.dim).cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground)).tooltip(L("More…", "Ещё…"))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); this.subMenu(k.address, true); })
      .child(svg(px("more")).size(15));
  }

  subMenu(address, allowDetach = false) {
    openOverlay({ mod: "prodsovet", kind: "popup", width: 270, props: { role: "sub-menu", terminal: address, allowDetach } });
  }

  // compact: a ! for blocked where a header already says "Needs you".
  status(t, a, compact = false, google = null) {
    const color = t[a.status] ?? t.dim;
    if (a.status === "working") return activitySpinner(google, agency() ? accentOf(a.program, t) : t.working).mx(1);
    if (a.status === "blocked" && compact) return div().size(14).flex_none().rounded(radius(4)).bg(alpha(t.blocked, "26")).text_size(fontSize("agents.badge")).font_weight(appearance().weights.bold).text_color(t.blocked).flex().items_center().justify_center().child("!");
    if (a.status === "blocked") {
      const pill = div().id(`needs-sub-trig-${a.address}`).flex_none().px(6).h(18).rounded(radius(5)).bg(alpha(t.blocked, "26"))
        .text_size(fontSize("agents.badge")).font_weight(appearance().weights.semibold).text_color(t.blocked)
        .flex().items_center().child(L("Needs you", "Ждёт тебя"));
      if (!this.needsTip || !a.address) return pill;
      const key = `sub:${a.address}`;
      return this.needsTip.wrap(
        t,
        `needs-sub-${a.address}`,
        pill.on_hover((over, cx) => this.needsTip.onHover(over, cx, {
          key,
          address: a.address,
          status: a.status,
          since: a.since ?? null,
          reportMsg: a.reportMsg ?? a.report?.msg ?? null,
          isDragging: () => Boolean(this.projects?.pressed),
        })),
        key,
      );
    }
    // Idle: a ring; done: a dot.
    if (a.status === "idle") return div().size(7).mx(3).flex_none().rounded(radius(4)).border(1.5).border_color(t.idle ?? t.dim);
    return div().size(7).mx(3).flex_none().rounded(radius(4)).bg(a.status === "done" ? color : alpha(t.dim, "00"));
  }

  // Resolves the currently active agent/sub-agent address in PA-Advanced
  // without treating focused().agent as proof of focus (Herdr sets it to the
  // first navigation item whenever a non-agent pane has focus).
  resolveActiveSession(list, live, allPanes, now_focus, collapsed, paneById = null, panesByTab = null) {
    if (!now_focus) return null;
    this.lastAgentBySpace ??= new Map();
    const byAddr = new Map(list.map((a) => [a.address, a]));
    const byPane = new Map();
    for (const a of list) if (a.pane) byPane.set(a.pane, a);

    // Resolve a top-level agent or live sub-agent to its root card in `list`
    // in O(depth) using the existing snapshots (no tree() re-scans).
    const rootOf = (addr) => {
      if (!addr) return null;
      const directRoot = byAddr.get(addr);
      if (directRoot) return directRoot;
      let cur = live.get(addr);
      const chain = [];
      const seen = new Set();
      while (cur?.parent && !seen.has(cur.address)) {
        seen.add(cur.address);
        chain.push(cur.address);
        const parent = byAddr.get(cur.parent);
        if (parent) {
          if (chain.some((id) => this.projectSpaces?.has(id) && this.projectSpaces.get(id) !== parent.space)) return null;
          return parent;
        }
        cur = live.get(cur.parent);
      }
      return null;
    };

    let directAddr = null;
    if (now_focus.shown && rootOf(now_focus.shown)) directAddr = now_focus.shown;
    else if (now_focus.terminal && rootOf(now_focus.terminal)) directAddr = now_focus.terminal;
    else if (now_focus.pane) {
      const hitPane = byPane.get(now_focus.pane) ?? (paneById ? paneById.get(now_focus.pane) : allPanes.find((p) => p.pane === now_focus.pane));
      const paneTerm = hitPane?.address ?? hitPane?.terminal;
      if (paneTerm && rootOf(paneTerm)) directAddr = paneTerm;
    }
    if (directAddr) {
      const space = rootOf(directAddr)?.space;
      if (space) this.lastAgentBySpace.set(space, directAddr);
      return directAddr;
    }

    const spaceId = now_focus.space || null;
    if (!spaceId) return null;
    const inSpace = (addr) => Boolean(addr && rootOf(addr)?.space === spaceId && (byAddr.has(addr) || !collapsed));
    const lastAddr = this.lastAgentBySpace.get(spaceId);
    if (inSpace(lastAddr)) return lastAddr;
    const sharedAddr = (shared("files.agents") ?? {})[spaceId];
    if (inSpace(sharedAddr)) return sharedAddr;

    if (now_focus.tab) {
      const tabMatches = [];
      for (const a of list) {
        if (a.space === spaceId && a.tab === now_focus.tab) tabMatches.push({ address: a.address, focused: Boolean(a.focused) });
      }
      if (!collapsed) {
        const tabPanes = panesByTab ? (panesByTab.get(now_focus.tab) ?? []) : allPanes;
        for (const p of tabPanes) {
          if (p.tab !== now_focus.tab || !p.terminal || byAddr.has(p.terminal)) continue;
          if (rootOf(p.terminal)?.space === spaceId) tabMatches.push({ address: p.terminal, focused: Boolean(p.focused) });
        }
      }
      if (tabMatches.length === 1) return tabMatches[0].address;
      const focusedTabMatches = tabMatches.filter((m) => m.focused);
      if (focusedTabMatches.length === 1) return focusedTabMatches[0].address;
    }
    return null;
  }

  render(cx) {
    const t = safeTheme(theme());
    if (props()?.sortMenu) return this.sortMenu(t);
    userConfig.refreshOnFocus(cx);
    this.needsTip?.clearIfDragging(Boolean(this.projects?.pressed));
    const collapsed = narrow();
    const chosenView = this.projects ? shared(PROJECTS_VIEW) : null;
    const projectView = this.projects ? (chosenView === "sessions" ? "sessions" : chosenView === "archive" && !collapsed ? "archive" : "projects") : null;
    const isArchive = projectView === "archive";
    const sort = this.projects ? null : sortOf();
    const all = terminals();
    const allPanes = panes();
    const spaceList = spaces();
    let list = agents();
    // Single-pass indices for this render; cleared in finally so later mutations
    // to `all` never observe stale tree results.
    const live = new Map();
    const allByAddr = new Map();
    const parents = new Set();
    const childrenIndex = new Map();
    for (const term of all) {
      if (!allByAddr.has(term.address)) allByAddr.set(term.address, term);
      if (term.state !== "live") continue;
      live.set(term.address, term);
      if (term.parent) {
        parents.add(term.parent);
        let bucket = childrenIndex.get(term.parent);
        if (!bucket) { bucket = []; childrenIndex.set(term.parent, bucket); }
        bucket.push(term);
      }
    }
    this._childrenAll = all;
    this._childrenIndex = childrenIndex;
    this._treeCache = new Map();
    try {
    // Core may lose the report while the agent and its child terminals stay live.
    // Keep that pane in the workshop; a missing report is an unknown status.
    const listed = new Set(list.map(a => a.address));
    const locations = new Map();
    const tabs = new Map();
    for (const s of spaceList) {
      for (const tab of s.tabs) {
        locations.set(tab.id, { s, tab });
        tabs.set(tab.id, tab);
      }
    }
    const paneById = new Map();
    const panesByTab = new Map();
    for (const p of allPanes) {
      if (p.pane) paneById.set(p.pane, p);
      if (p.tab) {
        let bucket = panesByTab.get(p.tab);
        if (!bucket) { bucket = []; panesByTab.set(p.tab, bucket); }
        bucket.push(p);
      }
      const terminal = live.get(p.terminal);
      const location = locations.get(p.tab);
      if (!terminal || !location || listed.has(p.terminal)) continue;
      if (!p.program?.agent && !terminal.program?.agent && !parents.has(p.terminal)) continue;
      const { s, tab } = location;
      list.push({
        address: p.terminal, pane: p.pane, space: s.id, space_name: s.name,
        tab: tab.id, tab_index: tab.index, tab_name: tab.name,
        status: p.status ?? null, app: p.app, program: p.program,
        title: p.title, seq: 0,
        pinned: Boolean(terminal.labels?.["herdr.pinned"]), focused: p.focused,
      });
      listed.add(p.terminal);
    }
    // A finished turn with only background work left is done until seen, then idle.
    const bgTurns = readBackgroundTurns();
    list = list.map(a => ({ ...a, status: settled(a.status, a.address, allByAddr, bgTurns) }));
    // PA-Advanced has no pinning: existing pins are left alone in core but ignored here.
    if (this.projects) list = list.filter(a => a.program?.agent || a.status != null).map(a => ({ ...a, pinned: false }));
    this.projectSpaces = this.projects ? new Map(list.map(a => [a.address, a.space])) : null;
    // Resolve each space's root and display label once per render.
    const savedRoots = shared("files.workspace-roots") ?? {};
    const homePath = home();
    const spaceInfo = new Map();
    let hasPendingRoots = false;
    for (const s of spaceList) {
      const cur = savedRoots[s.id];
      const needsPanes = !cur || (!s.machine && samePath(cur, homePath));
      const root = needsPanes
        ? workspace(s.id, { persist: false, spaces: [s], panes: s.tabs.flatMap(tab => panesByTab.get(tab.id) ?? []) }).cwd
        : cur;
      if (root && root !== cur) hasPendingRoots = true;
      spaceInfo.set(s.id, { space: s, root, cwd: root || s.folder, label: labelFromSpaceRoot(s, root, homePath) });
    }
    if (!isArchive) {
      list = list.map((a) => (spaceInfo.has(a.space) ? { ...a, space_name: spaceInfo.get(a.space).label } : a));
    }
    this.listed = new Map(list.map((a) => [a.address, a.status]));
    if (this.needsTip?.hoveredKey) {
      const k = this.needsTip.hoveredKey;
      const addr = k.slice(k.indexOf(":") + 1);
      const stillBlocked = k.startsWith("card:")
        ? this.listed.get(addr) === "blocked"
        : live.has(addr) && kidStatus(live.get(addr), this.listed, allByAddr, bgTurns) === "blocked";
      if (!stillBlocked) this.needsTip.clear();
    }
    this.migratePins(all);
    const now = Date.now();
    this.track(list, now);
    // A kept sub-agent (one with a pane) is in agents() too: where a tree shows
    // it, it gets no row of its own, unless it's pinned.
    const nested = new Set(collapsed ? [] : list.flatMap((a) => this.tree(all, a.address).map((s) => s.t.address)));
    list = list.filter((a) => (!this.projects && a.pinned) || !nested.has(a.address));
    const snapshot = this.projects ? { view: projectView, spaces: spaceList, panes: allPanes, panesByTab, live, spaceInfo, hasPendingRoots } : null;
    if (isArchive) {
      const now_focus = focused();
      if (now_focus?.shown || now_focus?.terminal || now_focus?.pane) {
        this.resolveActiveSession(list, live, allPanes, now_focus, collapsed, paneById, panesByTab);
      }
      this.drawn = false;
      this.busy = false;
      this.hasAnimatedSprites = false;
      return this.projects.render(cx, this, list, null, collapsed, t, all, snapshot);
    }
    const now_focus = focused();
    const shown = this.projects ? this.resolveActiveSession(list, live, allPanes, now_focus, collapsed, paneById, panesByTab) : now_focus?.agent;
    const tabCounts = new Map();
    for (const a of list) tabCounts.set(a.tab, (tabCounts.get(a.tab) ?? 0) + 1);
    const byPriority = !this.projects && sort.id === "priority";
    let rankOf = null, pinned = [], rest = list;
    if (!this.projects) {
      const urgency = new Map(list.map((a) => [a.address, Math.max(this.rank(a), ...this.tree(all, a.address).map((s) => RANK[kidStatus(s.t, this.listed, allByAddr, bgTurns)] ?? 0))]));
      rankOf = (a) => urgency.get(a.address);
      if (byPriority) list = [...list].sort((x, y) => rankOf(y) - rankOf(x) || this.since(y) - this.since(x) || y.seq - x.seq);
      pinned = list.filter((a) => a.pinned);
      rest = list.filter((a) => !a.pinned);
      list = [...pinned, ...rest];
      setAgentOrder(list.map((a) => a.address));
    }
    const noAnim = animationsDisabled();
    const manyCards = list.length > SPRITE_ACTIVE_ONLY_THRESHOLD;
    this.drawn = !collapsed && list.length > 0;
    this.busy = false;
    this.hasAnimatedSprites = false;
    if (!collapsed) this.permActions?.syncBlocked(cx, list.filter((a) => a.status === "blocked"), live);

    const app = appearance();
    const ui = {
      isAgency: agency(),
      rScale: radius(1),
      monoFont: app.fonts.mono,
      fBody: fontSize("agents.body"),
      fSecondary: fontSize("agents.secondary"),
      fMeta: fontSize("agents.meta"),
      fCompact: fontSize("agents.compact"),
      mRow: metric("agents.row"),
      mCompactRow: metric("agents.compactRow"),
      lblFont: labelFont(),
      selBar: style("selectionBar"),
    };

    const withKids = (a, i) => {
      const subs = collapsed ? [] : this.tree(all, a.address);
      const r = row(a, i, subs);
      if (this.folded.has(a.address)) return [r];
      return [r, ...subs.map((s) => this.subRow(t, s, shown, byPriority, live, namesMap, bgTurns, ui))];
    };

    // The fold chevron; folded, the count too, colored by the most urgent one.
    const fold = (a, subs) => {
      let top = null, topRank = 0;
      const open = !this.folded.has(a.address);
      if (!open) {
        for (const s of subs) {
          const st = kidStatus(s.t, this.listed, allByAddr, bgTurns);
          const rk = RANK[st] ?? 0;
          if (rk > topRank) { topRank = rk; top = st; }
        }
      }
      return div()
        .id(`fold-${a.address}`)
        .h(18)
        .px(3)
        .gap(3)
        .flex()
        .items_center()
        .rounded(4 * ui.rScale)
        .text_size(ui.fMeta)
        .text_color(open ? t.dim : (t[top] ?? t.dim))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          this.dragEnd?.();
          open ? this.folded.add(a.address) : this.folded.delete(a.address);
          cx.notify();
        })
        .child(this.projects ? svg(px(`fold-${open ? "down" : "right"}`)).size(13).flex_none() : svg(chrome(`chevron-${open ? "down" : "right"}`)).size(11).flex_none())
        .when(!open, (el) => el.child(String(subs.length)));
    };

    // A row reads "space \u00b7 detail": the detail is a tab someone named or the
    // agent's own title, never an automatic tab number unless two rows would
    // otherwise read the same.
    // Reuse the single pane and space snapshot taken at the start of render().
    const leads = leadPanes(allPanes);
    const fallback = (a) => {
      const live = clean(codexName(a.title));
      return (live && !sameId(live, a) ? live : "") || a.program?.name || "";
    };
    const namesMap = readSessionNames();
    const labels = new Map(list.map(a => {
      const tab = tabs.get(a.tab);
      const many = tabCounts.get(a.tab) > 1;
      const lead = many ? a : leads.get(a.tab);
      const custom = customSessionName(namesMap, a.address);
      const autoOnlyTab = many && leads.get(a.tab)?.terminal !== a.address ? { ...tab, named: false } : tab;
      const resolved = tab
        ? title(autoOnlyTab, lead, live.get(lead?.terminal ?? a.address), custom)
        : custom || conversationTitle(a, live.get(a.address)) || fallback(a);
      return [a.address, resolved];
    }));
    const label = (a) => labels.get(a.address);
    const detail = new Map(list.map(a => [a.address, /^\d+$/.test(label(a)) ? null : label(a)]));
    const seen = {};
    for (const a of list) { const k = `${a.space_name}\u0000${detail.get(a.address) ?? ""}`; seen[k] = (seen[k] ?? 0) + 1; }
    for (const a of list) {
      if (detail.get(a.address) == null && seen[`${a.space_name}\u0000`] > 1) detail.set(a.address, label(a));
    }

    const row = (a, i, subs = []) => {
      const pic = icon(a.program, 16, t.foreground);
      const more = detail.get(a.address);
      // An agent on another machine (`vps/t7`) says which.
      const machine = a.address.includes("/") ? a.address.split("/")[0] : null;
      const isChild = Boolean(live.get(a.address)?.parent);
      const childMenu = el => el.on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.subMenu(a.address); });
      if (collapsed) {
        return h_flex()
          .id(`ag-${a.address}`)
          .h(metric("agents.compactRow"))
          .px(8)
          .flex_none()
          .items_center()
          .gap(4)
          .hover((s) => s.bg(t.hover))
          .on_click(() => run("pane.focus", { pane: a.pane }))
          .when(isChild, childMenu)
          .child(div().flex_1().min_w(0).whitespace_nowrap().text_right().text_color(t.muted).child(String(i + 1)))
          .when(!isChild || showChildStatus(a.status), el => el.child(h_flex().w(14).flex_none().items_center().justify_center().child(this.status(t, a, true, googleActivityColor(a, live, t)))));
      }
      const when = this.since(a);
      // PA-Advanced: only the session that really has the window's focus is current.
      const on = this.projects ? a.address === shown : a.focused;
      const idle = a.status === "idle" && !on;
      const isPinned = a.pinned;
      const pin = this.projects ? null : div()
        .id(`pin-${a.address}`)
        .flex_none()
        .p(2)
        .rounded(4 * ui.rScale)
        .text_color(t.dim)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip(isPinned ? L("Unpin", "Открепить") : L("Pin to the top", "Закрепить сверху"))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          this.dragEnd?.();
          run("terminal.pin", { terminal: a.address, pinned: !isPinned });
          // The row moves away from under the pointer, and no hover-out comes.
          this.hovered = null;
          cx.notify();
        })
        .child(svg(chrome(isPinned ? "pin-off" : "pin")).size(ui.isAgency ? 15 : 13));
      // Under a space header the space goes without saying; an automatic tab number says nothing.
      // Without a space header above (priority, pinned) the row names its space.
      const full = byPriority || (isPinned && !this.projects);
      const raw = more ?? label(a);
      const name = full ? a.space_name || label(a) : /^\d+$/.test(raw) ? (a.program?.name ? (more ? `${a.program.name} ${more}` : a.program.name) : raw) : raw;
      const folder = this.projects && this.subfolderNames?.get(a.address);
      const heading = folder ? `${folder} \u00b7 ${name}` : name;
      const canArt = !this.projects || artKind(a.program?.key) !== "other";
      const art = this.hasArt && canArt;
      const animate = !noAnim && (!manyCards || on || this.hovered === a.address || a.status === "working" || a.status === "blocked");
      if (canArt && animate) {
        this.hasAnimatedSprites = true;
        if (a.status !== "idle") this.busy = true;
      }
      const frameTick = animate ? this.tick + i * 5 : i * 5;
      const tint = t[a.status] ?? t.dim;
      const own = ui.isAgency ? accentOf(a.program, t) : t.accent;
      return h_flex()
        .id(`ag-${a.address}`)
        .px(6)
        .h(ui.mRow)
        .flex_none()
        .items_center()
        .gap(8)
        .rounded(8 * ui.rScale)
        .when(on && !ui.isAgency, (el) => el.bg(t.selected).when(ui.selBar, (e) => e.border_l(2).border_color(own).pl(4)))
        .when(on && ui.isAgency, (el) => (this.rail ? onRail : current)(el, t))
        .when(ui.isAgency, (el) => el.relative())
        .cursor_pointer()
        .when(!ui.isAgency, (el) => el.hover((s) => s.bg(t.hover)))
        .when(ui.isAgency && !on, (el) => hovered(el, t))
        .on_hover((on, cx) => {
          if (on) this.hovered = a.address;
          else if (this.hovered === a.address) this.hovered = null;
          cx.notify();
        })
        .on_click(() => run("pane.focus", { pane: a.pane }))
        .on_mouse_down("right", (_e, cx) => {
          cx?.stop_propagation?.();
          this.dragEnd?.();
          if (isChild) {
            this.subMenu(a.address);
            return;
          }
          const tab = tabs.get(a.tab);
          const isLeadOfTab = !tab || leads.get(a.tab)?.terminal === a.address;
          const manual = isLeadOfTab ? manualTabName(tab, a.program?.name) : null;
          openSessionMenu({
            address: a.address,
            tabId: isLeadOfTab ? a.tab : null,
            autoName: name,
            manualName: manual ?? "",
            hasManualTab: Boolean(manual),
            programName: a.program?.name ?? null,
          });
        })
        // PA-Advanced: the project tree makes cards draggable (reorder).
        .when(Boolean(this.dragCard), el => this.dragCard(el, a))
        .child(div().id(`agent-fold-${a.address}`).flex_none().w(52).flex().items_center().justify_center()
          .when(subs.length > 0, el => el.on_click((_e, cx) => {
            cx.stop_propagation();
            this.dragEnd?.();
            this.folded.has(a.address) ? this.folded.delete(a.address) : this.folded.add(a.address);
            cx.notify();
          }))
          .when(!art && Boolean(pic), el => el.child(pic))
          .when(art, el => el.child(div().size(44).flex_none().relative().overflow_hidden()
            .child(image(artPath(a.program?.key, a.status)).absolute().top(0)
              .left(-44 * artFrame(a.program?.key, a.status, frameTick)).w(44 * ART_FRAMES).h(44)))))
        .child(v_flex().flex_1().min_w(0).gap(2)
          .child(h_flex().min_w(0).gap(5).items_center()
            .child(div().min_w(0).max_w(this.projects ? 1000 : full && more ? 100 : 180).truncate().text_size(ui.fBody).text_color(idle ? t.muted : t.foreground).when(Boolean(this.projects), el => el.tooltip(heading)).child(heading))
            .when(full && Boolean(more), el => el.child(div().flex_1().min_w(0).truncate().text_size(ui.fSecondary).text_color(t.dim).child(`\u00b7 ${more}`))))
          .child(h_flex().min_w(0).gap(6).items_center().text_size(ui.fMeta).text_color(t.dim)
            .when(a.status === "blocked", el => {
              const cardSince = a.since ?? live.get(a.address)?.status_ms ?? null;
              const badge = div().id(`needs-card-trig-${a.address}`).flex_none().text_color(tint).child(word("blocked"));
              const wrappedBadge = !this.needsTip ? badge : this.needsTip.wrap(
                t,
                `needs-card-${a.address}`,
                badge.on_hover((over, cx) => this.needsTip.onHover(over, cx, {
                  key: `card:${a.address}`,
                  address: a.address,
                  status: a.status,
                  since: cardSince,
                  reportMsg: live.get(a.address)?.report?.msg ?? null,
                  isDragging: () => Boolean(this.projects?.pressed),
                })),
                `card:${a.address}`,
              );
              const perm = this.permActions?.getAction(a.address, cardSince);
              if (!perm) return el.child(wrappedBadge);
              const sending = this.permActions.isSending(a.address);
              const btn = (choice, text, tip, color, borderColor, bgColor) => div()
                .id(`perm-${choice}-${a.address}`)
                .h(16)
                .px(5)
                .flex_none()
                .flex()
                .items_center()
                .justify_center()
                .rounded(radius(4))
                .border_1()
                .border_color(borderColor)
                .when(Boolean(bgColor), b => b.bg(bgColor))
                .font_family(labelFont())
                .text_size(10)
                .text_color(color)
                .tooltip(tip)
                .when(!sending, b => b.cursor_pointer().hover(s => s.bg(t.hover).border_color(t.input ?? color)))
                .when(sending, b => b.opacity(0.5))
                .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); this.dragEnd?.(); })
                .on_mouse_up("left", (_e, cx) => { cx.stop_propagation(); this.dragEnd?.(); })
                .on_click((_e, cx) => {
                  cx.stop_propagation();
                  this.dragEnd?.();
                  if (sending) return;
                  this.permActions?.respond(cx, { address: a.address, since: cardSince, choice });
                })
                .child(text);
              const yesColor = t.accent ?? tint;
              const yesBorder = t.accent ? alpha(t.accent, "90") : t.border;
              const yesBg = t.accent ? alpha(t.accent, "1a") : null;
              return el.child(wrappedBadge)
                .child(btn("yes", L("Yes", "Да"), L("Allow once", "Разрешить один раз"), yesColor, yesBorder, yesBg))
                .child(btn("no", L("No", "Нет"), L("Deny", "Отклонить"), t.muted ?? t.dim, t.border, t.surface ?? null));
            })
            .when(Boolean(this.caption?.get(a.address)), el => el.child(this.caption.get(a.address)))
            .when(a.status == null, el => el.child(div().text_color(t.dim).child(a.program?.shell ? L("TERMINAL", "ТЕРМИНАЛ") : L("STATUS UNKNOWN", "СТАТУС НЕИЗВЕСТЕН"))))
            .when(Boolean(machine), el => el.child(div().flex_none().child(machine)))
            .when(Boolean(when), el => el.child(div().flex_none().child(duration(now - when))))))
        .when(Boolean(this.roleBadge?.get(a.address)), el => el.child(this.roleBadge.get(a.address)))
        .when(subs.length > 0, el => el.child(fold(a, subs)))
        .when(!this.projects && this.hovered === a.address, el => el.child(pin));
    };

    if (this.projects) return this.projects.render(cx, this, list, withKids, collapsed, t, all, snapshot);

    // Groups in list order: spaces (grouped) or priority sections. Agents of a
    // space are next to each other in agents(), so neighbours make a group.
    const groups = pinned.length ? [{ id: "pinned", label: L("PINNED", "ЗАКРЕПЛЕНЫ"), status: null, members: pinned }] : [];
    for (const a of rest) {
      const r = rankOf(a) || RANK.idle;
      const id = byPriority ? `sec-${r}` : `sp-${a.space}`;
      if (groups.at(-1)?.id === id) groups.at(-1).members.push(a);
      else groups.push({ id, label: byPriority ? SECTION()[r] : a.space_name || "", status: byPriority ? SECTION_STATUS[r] : null, members: [a] });
    }

    // A group's header; it folds the group. Folded, it says how many and the most urgent state.
    const header = (g) => {
      const open = !this.folded.has(g.id);
      const top = g.members.reduce((m, a) => ((RANK[a.status] ?? 0) > (RANK[m] ?? 0) ? a.status : m), null);
      return h_flex()
        .id(g.id)
        .px(8)
        .pt(8)
        .h(metric("agents.groupRow"))
        .flex_none()
        .gap(6)
        .items_center()
        .text_size(fontSize("agents.meta"))
        .font_weight(appearance().weights.medium)
        .when(Boolean(labelFont()), (el) => el.font_family(labelFont()))
        .cursor_pointer()
        .hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => {
          open ? this.folded.add(g.id) : this.folded.delete(g.id);
          cx.notify();
        })
        .when(agency() && Boolean(g.status), (el) => el.child(div().size(6).flex_none().bg(t[g.status])))
        .child(div().truncate().text_color(t[g.status] ?? t.dim).child(g.label))
        .when(byPriority || !open, (el) => el.child(div().text_color(t.dim).child(String(g.members.length))))
        .child(div().flex_1())
        .when(!open, (el) => el
          .when(!byPriority && top && top !== "idle", (el) => el.child(this.status(t, { status: top }, true, googleActivityColor(g.members.find(a => a.status === top), live, t))))
          .child(svg(chrome("chevron-right")).size(11).flex_none().text_color(t.dim)));
    };
    const rows = collapsed
      ? list.flatMap(withKids)
      : groups.flatMap((g) => [header(g), ...(this.folded.has(g.id) ? [] : g.members.flatMap(withKids))]);

    return v_flex()
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .text_size(fontSize("agents.body"))
      .when(!collapsed && !agency(), (el) =>
        el.child(
          h_flex()
            .px(16)
            .h(metric("agents.header"))
            .pt(14)
            .pb(5)
            .flex_none()
            .items_center()
            .justify_between()
            .child(div().when(Boolean(labelFont()), (el) => el.font_family(labelFont())).text_size(fontSize("agents.group")).font_weight(appearance().weights.medium).text_color(t.dim).child(L("WORKSHOP", "МАСТЕРСКАЯ")))
            .child(
              div()
                .id("ag-sort")
                .text_size(fontSize("agents.meta"))
                .text_color(t.dim)
                .hover((s) => s.text_color(t.foreground))
                .on_click(() => openOverlay({ mod: "prodsovet", kind: "popup", width: 200, height: 140, props: { role: "agents", sortMenu: true } }))
                .tooltip(`${L("Sort agents", "Сортировка")}: ${sort.label()}`)
                .child(svg(`mods/workspace-chrome/${sort.icon}.svg`).size(14)),
            ),
        ),
      )
      // Agency: the title reads like FILES; both sort orders are pixel buttons side by side.
      .when(!collapsed && agency(), (el) =>
        el.child(
          h_flex().pl(16).pr(10).h(metric("agents.header")).pt(14).pb(5).flex_none().gap(8).items_center()
            .child(glitchy(() => div().font_family(labelFont() ?? appearance().fonts.ui).text_size(fontSize("files.body")).font_weight(appearance().weights.semibold),
              L("WORKSHOP", "МАСТЕРСКАЯ"), t, { color: t.foreground, at: 150, length: 260 }))
            .child(div().flex_1())
            .child(h_flex().flex_none().gap(2).items_center().children(SORTS.map((s) => {
              const on = s.id === sort.id;
              return div().id(`ag-sort-${s.id}`).size(24).flex_none().flex().items_center().justify_center().cursor_pointer()
                .when(on, (e) => e.bg(t.raised).text_color(t.foreground))
                .when(!on, (e) => e.text_color(t.dim).hover((h) => h.text_color(t.foreground)))
                .tooltip(s.label())
                .on_click(() => setShared("agents.sort", s.id))
                .child(svg(chrome(s.icon)).size(15));
            }))),
        ),
      )
      .when(list.length === 0 && !collapsed && agency(), (el) =>
        el.child(v_flex().px(16).gap(6)
          .child(div().font_family(appearance().fonts.mono).text_size(fontSize("agents.secondary")).text_color(t.foreground).frames(typed(L("> start an agent", "> запусти агента")), 110))
          .child(div().text_size(fontSize("agents.meta")).text_color(t.dim).child(L("Agents show up here once they report their status.", "Агенты появятся здесь, когда сообщат свой статус.")))),
      )
      .when(list.length === 0 && !collapsed && !agency(), (el) =>
        el.child(div().px(12).text_size(fontSize("agents.secondary")).text_color(t.dim).child(L("No agent status yet. Agents show up here when they report their status. Older versions and agents inside tmux may not.", "Статусов агентов пока нет. Агенты появятся здесь, когда сообщат свой статус. Старые версии и агенты внутри tmux могут не сообщать."))),
      )
      .when(agency() && !collapsed, (el) => el.relative().child(div().absolute().bottom(0).left(0).w_full().h(84).overflow_hidden().child(halftone(alpha(t.foreground, "40")))))
      .child(v_flex().id("ag-list").flex_1().min_h(0).px(collapsed ? 0 : 8).overflow_y_scrollbar().mode("always").children(rows))
      .when(collapsed, (el) =>
        el.child(
          h_flex()
            .h(28)
            .items_center()
            .justify_center()
            .child(
              div()
                .id("collapse")
                .text_size(fontSize("agents.body"))
                .text_color(t.dim)
                .hover((s) => s.text_color(t.foreground))
                .on_click(toggleSidebar)
                .child("»"),
            ),
        ),
      );
    } finally {
      this._childrenIndex = null;
      this._childrenAll = null;
      this._treeCache = null;
    }
  }
}
