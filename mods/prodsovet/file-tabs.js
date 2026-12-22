import { stored, listOr } from "./storage.js";
import { appearance, fontSize, metric, radius, L, advanced } from "./appearance.js";
import { agency, accentOf, activitySpinner, googleActivityColor, selected as selectedLook, hovered, icon, settled } from "./agency.js";
import { safeTheme } from "./filesystem.js";
// SPDX-License-Identifier: Apache-2.0
// ProdAdvice for Herdr: customized interface and behavior, 2026. See NOTICE.
import { conversationTitle } from "./antigravity-titles.js";
import { checkoutContext, selectProjectTab, nextProjectTab, openSessionMenu } from "./project-context.js";
import { tabLeadPane, customSessionName, manualTabName, resolveSessionDisplayName } from "./session-names.js";
import { readSessionNames, openRenameSession } from "./session-rename.js";
import {
  TAB_GAP,
  SETTLE_MS,
  TRANSITION_MS,
  DEFAULT_TAB_WIDTH,
  NEIGHBOR_SPRING,
  canDragInOwner,
  computeSlotPositions,
  pointerOutsideStrip,
  crossedDragThreshold,
  clampDragDx,
  computeTargetIndex,
  computeNeighborShifts,
  computeSettledLeft,
  moveCommandArgs,
} from "./tab-drag.js";
import { View, div, svg, image } from "gpui-kit";
import { h_flex, ScrollHandle } from "gpui-base";
import { spaces, panes, run, openOverlay, theme, window, shared, setShared, layout, settings, terminals } from "herdr";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

export default class Tabs extends View {
  init() {
    this.drag = null;
    this.dragTimer = null;
    this.widths = new Map();
    this.scroll = ScrollHandle.new();
    this.panels = stored("panels", {});
  }

  cancelDragTimer() {
    if (this.dragTimer?.cancel) this.dragTimer.cancel();
    this.dragTimer = null;
  }

  measuredWidths(shown) {
    return shown.map(tab => this.widths.get(tab.id) ?? DEFAULT_TAB_WIDTH);
  }

  commitDrag(cx) {
    this.cancelDragTimer();
    const d = this.drag;
    this.drag = null;
    if (d && !d.outside && d.target !== d.from) {
      const context = checkoutContext();
      const args = moveCommandArgs({ spaces: context.spaces, tabs: context.tabs, from: d.from, target: d.target });
      if (args) run("tab.move", args);
    }
    cx?.notify?.();
  }

  finishDrag(cx, shown) {
    const d = this.drag;
    if (!d || d.phase !== "dragging") return;
    const widths = this.measuredWidths(shown);
    const cancelled = d.outside || d.target === d.from;
    d.phase = "settling";
    d.settleLeft = computeSettledLeft({ widths, from: d.from, target: d.target, cancelled });
    this.cancelDragTimer();
    if (cx?.timer?.after) {
      cx.notify?.();
      this.dragTimer = cx.timer.after(SETTLE_MS, (timerCx) => {
        this.dragTimer = null;
        this.commitDrag(timerCx);
      });
      return;
    }
    this.commitDrag(cx);
  }

  onTabPress(c, i, e, cx, renameInfo = null) {
    if (this.drag?.phase === "settling") this.commitDrag(cx);
    const tabsNow = checkoutContext().tabs;
    const found = tabsNow.findIndex(tab => tab.id === c.id && tab.owner === c.owner);
    const fromIdx = found >= 0 ? found : i;
    if (e?.click_count === 2) {
      this.drag = null;
      if (renameInfo?.address) {
        openRenameSession({
          address: renameInfo.address,
          tabId: c.id,
          currentName: renameInfo.currentName ?? "",
          autoName: renameInfo.autoName ?? "",
          programName: renameInfo.programName ?? null,
        });
      } else {
        run("tab.rename", { id: c.id });
      }
      cx?.notify?.();
      return;
    }
    if (!canDragInOwner(tabsNow, fromIdx)) {
      this.drag = null;
      return;
    }
    const zoom = settings()?.zoom || 1;
    const scrollX = this.scroll.offset?.()?.x ?? 0;
    this.drag = {
      id: c.id,
      owner: c.owner,
      from: fromIdx,
      startX: (e?.position?.x ?? e?.local_position?.x ?? 0) / zoom,
      startScrollX: scrollX,
      dx: 0,
      target: fromIdx,
      outside: false,
      active: false,
      phase: "pressed",
      settleLeft: 0,
    };
    cx?.notify?.();
  }

  onTabRelease(c, e, cx, shown) {
    const d = this.drag;
    if (d?.phase === "settling") return;
    if (!d || !d.active) {
      this.drag = null;
      if (e?.button === undefined || e.button === "left") selectProjectTab(c);
      cx?.notify?.();
      return;
    }
    this.finishDrag(cx, shown);
  }

  onWindowMouseMove(e, cx) {
    const d = this.drag;
    if (!d || d.phase === "settling") return;
    if (e?.pressed_button !== "left") {
      if (!d.active) {
        this.drag = null;
        cx?.notify?.();
      } else {
        d.outside = true;
        d.target = d.from;
        this.finishDrag(cx, checkoutContext().tabs);
      }
      return;
    }
    const zoom = settings()?.zoom || 1;
    const scrollX = this.scroll.offset?.()?.x ?? 0;
    const pointerX = (e.position?.x ?? e.local_position?.x ?? 0) / zoom;
    const rawDx = pointerX - d.startX + (scrollX - d.startScrollX);
    const wasActive = d.active;
    if (!d.active) {
      if (!crossedDragThreshold(rawDx)) return;
      d.active = true;
      d.phase = "dragging";
    }
    const shown = checkoutContext().tabs;
    const widths = this.measuredWidths(shown);
    const clampedDx = clampDragDx({ tabs: shown, widths, from: d.from, dx: rawDx });
    const local = e.local_position ? { x: e.local_position.x / zoom, y: e.local_position.y / zoom } : null;
    const bounds = e.bounds ? { x: e.bounds.x / zoom, y: e.bounds.y / zoom, width: e.bounds.width / zoom, height: e.bounds.height / zoom } : null;
    const outside = pointerOutsideStrip(local, bounds);
    const target = computeTargetIndex({ tabs: shown, widths, from: d.from, dx: clampedDx, outside });
    if (wasActive && d.dx === clampedDx && d.target === target && d.outside === outside) return;
    d.dx = clampedDx;
    d.target = target;
    d.outside = outside;
    cx?.notify?.();
  }

  onWindowMouseUp(cx) {
    const d = this.drag;
    if (!d || d.phase === "settling") return;
    if (d.phase === "dragging") {
      this.finishDrag(cx, checkoutContext().tabs);
    } else if (d.phase === "pressed") {
      this.drag = null;
      cx?.notify?.();
    }
  }

  // The side panel is remembered per space: switching shows that space's choice
  // (closed if it never had one), and opening or closing it records it.
  syncPanel(space, panel, body, enabled) {
    if (!space || !panel) return;
    const now = panel.hidden ? null : body?.active ?? null;
    if (space.id !== this.space) {
      const first = this.space === undefined;
      this.space = space.id; this.pending = null;
      if (!(first && !(space.id in this.panels))) {
        const stored = this.panels[space.id] ?? null, want = enabled.includes(stored) ? stored : null;
        if (want !== now) {
          this.pending = { want, until: Date.now() + 1000 };
          if (want) { run("layout.select", { stack: "panel-body", child: want }); run("layout.show", { id: "panel" }); }
          else run("layout.hide", { id: "panel" });
          return;
        }
      }
    }
    // Until the restore lands (or something else won), the old state isn't a choice.
    if (this.pending) {
      if (this.pending.want !== now && Date.now() < this.pending.until) return;
      this.pending = null;
    }
    if (this.panels[space.id] === now) return;
    this.panels[space.id] = now;
    localStorage.setItem("panels", JSON.stringify(this.panels));
  }

  render() {
    const t = safeTheme(theme());
    const context = checkoutContext();
    const space = context.space;
    const unified = advanced();
    const shown = context.tabs;
    const active = shown.findIndex(tab => tab.active);
    const selected = shown[active]?.id;
    if (selected !== this.selected || active !== this.selectedIndex) {
      this.selected = selected;
      this.selectedIndex = active;
      if (active >= 0) this.scroll.scroll_to_item(active);
    }
    const stop = (_e, cx) => cx.stop_propagation();
    const button = (id, label, action) => div().id(id).size(26).flex_none().flex().items_center().justify_center().rounded(radius(6)).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop).on_click(action).child(label);
    const zoom = settings()?.zoom || 1;
    if (this.drag) {
      const dragIndex = shown.findIndex(tab => tab.id === this.drag.id && tab.owner === this.drag.owner);
      if (dragIndex < 0 || !canDragInOwner(shown, dragIndex)) {
        this.cancelDragTimer();
        this.drag = null;
      } else {
        this.drag.from = dragIndex;
      }
    }
    const drag = this.drag;
    const dragActive = Boolean(drag?.active);
    const widths = this.measuredWidths(shown);
    const starts = dragActive ? computeSlotPositions(widths, TAB_GAP) : null;
    const shifts = dragActive
      ? computeNeighborShifts({ tabs: shown, widths, from: drag.from, target: drag.target, cancelled: drag.outside })
      : null;
    const scrollX = this.scroll.offset?.()?.x ?? 0;

    const all = terminals();
    const byAddress = new Map(all.map(t => [t.address, t]));
    const allPanes = panes();
    const namesMap = readSessionNames();
    // A tab works only while one of its agents is in a turn, not while a
    // finished agent's background shells run.
    const tabContent = (c, i, { ghost = false } = {}) => {
      const tabPanes = allPanes.filter(p => p.tab === c.id);
      const lead = tabLeadPane(allPanes, c.id);
      const program = lead?.program;
      const leadAddr = lead?.terminal ?? null;
      const customName = customSessionName(namesMap, leadAddr);
      const manualName = manualTabName(c, program?.name);
      const busy = c.status === "working" ? tabPanes.filter(p => p.status === "working") : [];
      const working = busy.filter(p => settled(p.status, p.terminal, all) === "working");
      const status = busy.length && !working.length ? "idle" : c.status;
      const source = working.find(p => p.focused) ?? working[0] ?? lead;
      const automatic = !c.named && (/^\d+$/.test(c.name) || /^tb\d+$/.test(c.name));
      const conversation = (!c.named || c.name === program?.name) && conversationTitle(lead, byAddress.get(lead?.terminal));
      const autoName = conversation || (unified && automatic ? (program?.agent ? program.name : L("Terminal", "Терминал")) + ` ${i + 1}` : /^tb\d+$/.test(c.name) ? program?.name ?? "Terminal" : c.name);
      const name = resolveSessionDisplayName({ customName, tab: c, programName: program?.name, autoName });
      // Agency: the active tab has the one neutral selected fill.
      const deco = agency() && c.active;
      const closeBtn = div().text_color(t.dim).child(svg(icon("close", "mods/pane/close.svg")).size(agency() ? 15 : 12));
      const el = h_flex().h(metric("tabs.row")).px(10).gap(7).rounded(radius(7)).items_center().flex_none().text_size(fontSize("tabs.body"))
        .border(1)
        .border_color(ghost ? (c.active ? t.accent : t.border) : (c.active && !deco ? t.border : t.chrome))
        .bg(ghost || c.active ? t.raised : t.chrome)
        .text_color(c.active ? t.foreground : t.muted)
        .when(deco, node => selectedLook(node, t))
        .when(!ghost && !c.active, node => agency() ? hovered(node, t) : node.hover(s => s.bg(t.hover)))
        .when(Boolean(program?.icon), node => node.child(program.tint ? svg(program.icon).size(14).text_color(t.muted) : image(program.icon).size(14)))
        .child(div().max_w(170).truncate().child(c.zoomed ? `${name} Z` : name))
        .when(status === "working", node => node.child(activitySpinner(googleActivityColor(source, byAddress, t), agency() ? accentOf(source?.program, t) : t.working)))
        .when(status === "blocked" || status === "done", node => node.child(div().size(6).rounded(radius(3)).bg(t[c.status])))
        .when(c.active, node => node.child(ghost ? closeBtn : closeBtn.id(`close-${c.id}`).on_mouse_down("left", stop).on_click((_e, cx) => { cx.stop_propagation(); run("tab.close", { id: c.id }); })));
      if (ghost) return el.opacity(0.96);
      const hiddenSlot = dragActive && drag.from === i;
      const armed = Boolean(drag && c.owner === drag.owner && !hiddenSlot);
      return el.id(`tab-${c.id}`)
        // Record measured tab width and reveal active tab when preceding items resize outside drag.
        .on_size_change((size, cx) => {
          if (size?.width > 0) this.widths.set(c.id, size.width / zoom);
          if (i <= active && !dragActive) {
            this.scroll.scroll_to_item(active);
            cx?.notify?.();
          }
        })
        .when(armed, node => node.relative().left(shifts ? shifts[i] : 0).spring("left", NEIGHBOR_SPRING))
        .when(hiddenSlot, node => node.opacity(0))
        .on_mouse_down("left", (e, cx) => { cx?.stop_propagation?.(); this.onTabPress(c, i, e, cx, { address: leadAddr, currentName: customName ?? manualName ?? "", autoName, programName: program?.name ?? null }); })
        .on_mouse_up("left", (e, cx) => this.onTabRelease(c, e, cx, shown))
        .on_mouse_down("right", (_e, cx) => {
          cx?.stop_propagation?.();
          const hasChild = tabPanes.some(p => byAddress.get(p.terminal)?.parent);
          openOverlay({ mod: "prodsovet", kind: "popup", width: hasChild ? 320 : 200, props: { role: "tab-menu", tab: "tab", target: { id: c.id, space: c.owner } } });
        });
    };
    const ghostLeft = dragActive
      ? (drag.phase === "settling" ? drag.settleLeft : starts[drag.from] + drag.dx) - scrollX
      : 0;
    const ghostMotion = drag?.phase === "settling"
      ? { duration: TRANSITION_MS, easing: "ease-out" }
      : { duration: 1, easing: "linear" };
    const root = layout(), sidebar = find(root, "sidebar"), w = window();
    // Old saved rails and a dragged-narrow sidebar can be smaller than the window buttons.
    const lightsPadding = w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && root?.traffic_lights
      ? Math.max(10, (root.traffic_lights[0] + 64) / settings().zoom - (sidebar?.hidden ? 0 : sidebar?.size?.px ?? 0))
      : 10;
    const panel = find(root, "panel"), body = find(root, "panel-body");
    // Panels shown as buttons: those the person enabled whose block this layout has.
    // Agency profiles enable Changes and GitHub once, then Issues once (shared
    // "workspace.panels"; "prodsovet.panels" counts which of these already ran).
    if (agency() && (shared("prodsovet.panels") ?? 0) < 1 && find(root, "github")) {
      setShared("workspace.panels", [...new Set([...listOr(shared("workspace.panels"), ["files"]), "changes", "github"])]);
      setShared("prodsovet.panels", 1);
    }
    if (agency() && (shared("prodsovet.panels") ?? 0) < 2 && find(root, "issues")) {
      setShared("workspace.panels", [...new Set([...listOr(shared("workspace.panels"), ["files"]), "issues"])]);
      setShared("prodsovet.panels", 2);
    }
    if (agency() && (shared("prodsovet.panels") ?? 0) < 3 && find(root, "tasks")) {
      setShared("workspace.panels", [...new Set([...listOr(shared("workspace.panels"), ["files"]), "tasks"])]);
      setShared("prodsovet.panels", 3);
    }
    const enabled = listOr(shared("workspace.panels"), ["files", "changes"]).filter((id) => find(root, id));
    const taskCounts = shared("prodsovet.tasks.counts");
    const taskCount = space?.id && taskCounts && Object.hasOwn(taskCounts, space.id) ? taskCounts[space.id] : null;
    this.syncPanel(unified && space ? { ...space, id: context.key } : space, panel, body, enabled);
    const panelButton = (id, label, glyph, count = null) => {
      const on = panel && !panel.hidden && body?.active === id;
      return h_flex().id(`panel-${id}`).h(metric("tabs.button")).px(8).gap(5).flex_none().items_center().rounded(radius(6))
        .text_size(fontSize("tabs.action")).bg(on ? t.selected : t.chrome).text_color(on ? t.foreground : t.muted)
        .hover(s => s.bg(t.hover)).on_mouse_down("left", stop)
        .on_click(() => {
          if (on) run("layout.hide", { id: "panel" });
          else { run("layout.select", { stack: "panel-body", child: id }); run("layout.show", { id: "panel" }); }
        }).child(svg(glyph).size(agency() ? 15 : 14)).child(label)
        .when(typeof count === "number" && count > 0, el => el.child(div().flex_none().text_size(fontSize("files.meta")).text_color(on ? t.muted : t.dim).child(String(count))));
    };
    return h_flex().size_full().min_w(0).px(10).pl(lightsPadding).gap(3).items_center().bg(t.chrome).border_b(1).border_color(t.border)
      .on_scroll_wheel(e => { if (Math.abs(e.delta.y) >= 1) unified ? nextProjectTab(e.delta.y > 0 ? -1 : 1) : run(e.delta.y > 0 ? "tab.prev" : "tab.next"); })
      .child(div().id("tab-strip").relative().flex_1().min_w(0).h_full().overflow_hidden()
        .on_window_mouse_move((e, cx) => this.onWindowMouseMove(e, cx))
        .on_window_mouse_up("left", (_e, cx) => this.onWindowMouseUp(cx))
        .child(h_flex().id("tab-scroll").size_full().items_center().gap(TAB_GAP).overflow_x_scrollbar().track_scroll(this.scroll)
          .on_size_change((_size, cx) => { if (active >= 0 && !dragActive) { this.scroll.scroll_to_item(active); cx.notify(); } })
          .children(shown.map((c, i) => tabContent(c, i))))
        .when(dragActive && shown[drag.from], node => node.child(
          div().id("tab-drag-ghost").absolute().top(0).bottom(0).left(ghostLeft).transition("left", ghostMotion).flex().items_center()
            .child(tabContent(shown[drag.from], drag.from, { ghost: true })))))
      .child(button("tab-new", agency() ? svg(icon("plus")).size(15) : "+", () => unified ? openSessionMenu(space) : openOverlay({ mod: "prodsovet", kind: "popup", width: 250, height: 512, props: { role: "new-menu" } })))
      .when(enabled.includes("files"), el => el.child(panelButton("files", L("Files", "Файлы"), icon("file", "mods/files/file.svg"))))
      .when(enabled.includes("changes"), el => el.child(panelButton("changes", L("Changes", "Изменения"), icon("changes", "mods/changes/changes.svg"))))
      .when(enabled.includes("github"), el => el.child(panelButton("github", "GitHub", icon("pr", "mods/workspace-chrome/branch.svg"))))
      .when(enabled.includes("issues"), el => el.child(panelButton("issues", L("Issues", "Задачи"), "mods/prodsovet/art/px/issue.svg")))
      .when(enabled.includes("tasks"), el => el.child(panelButton("tasks", L("Tasks", "Бэклог"), "mods/prodsovet/art/px/check.svg", taskCount)))
      .when(w?.buttons, el => el.child(button("minimize", w.platform === "windows" ? svg("mods/tabs/win-min.svg").size(16) : "−", () => run("window.minimize")))
        .child(button("maximize", w.platform === "windows" ? svg(`mods/tabs/${w.maximized ? "win-restore" : "win-max"}.svg`).size(16) : "□", () => run("window.maximize")))
        .child(button("close-window", w.platform === "windows" ? svg("mods/tabs/win-close.svg").size(16) : svg("mods/pane/close.svg").size(13), () => run("window.close"))));
  }
}
