// SPDX-License-Identifier: Apache-2.0
// Session rename popup menu, input dialog, and persisted shared state helpers.
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { shared, setShared, run, openOverlay, closeOverlay, props, theme, spaces, terminals, machines } from "herdr";
import { appearance, fontSize, metric, radius, L } from "./appearance.js";
import { safeTheme } from "./filesystem.js";
import { agency, px } from "./agency.js";
import { archive } from "./archive.js";
import {
  SESSION_NAMES_KEY,
  sanitizeSessionNames,
  customSessionName,
  applySessionNameUpdate,
  pruneSessionNames,
  manualTabName,
} from "./session-names.js";

export function readSessionNames() {
  return sanitizeSessionNames(shared(SESSION_NAMES_KEY));
}

export function getSessionCustomName(address) {
  return customSessionName(readSessionNames(), address);
}

/** Saves or resets (`""`) a session's display name and clears any stale legacy `tab.rename` on reset. */
export function setSessionName({ address, tabId = null, name = "", programName = null } = {}) {
  const { nextMap, name: clean, changed } = applySessionNameUpdate(shared(SESSION_NAMES_KEY), address, name);
  const live = terminals?.() ?? [];
  const ready = (machines?.() ?? []).filter(m => m.layout === "ready").map(m => m.name ?? "");
  const archived = Object.values(archive?.journal?.entries ?? {}).map(e => e.address).filter(Boolean);
  const { nextMap: pruned, removed } = live.length
    ? pruneSessionNames(nextMap, {
        liveAddresses: live.filter(t => t.state === "live").map(t => t.address),
        keepAddresses: archived,
        readyMachines: ready,
      })
    : { nextMap, removed: 0 };
  if (changed || removed > 0) setShared(SESSION_NAMES_KEY, pruned);
  if (!clean && tabId) {
    const tab = (spaces?.() ?? []).flatMap(s => s.tabs).find(t => t.id === tabId);
    if (manualTabName(tab, programName)) run("tab.rename", { id: tabId, name: "" });
  }
  return clean;
}

export function openSessionMenu({ address, tabId = null, currentName = "", autoName = "", manualName = "", hasManualTab = false, programName = null }) {
  if (!address) return;
  openOverlay({
    mod: "prodsovet",
    kind: "popup",
    width: 220,
    props: { role: "session-menu", address, tabId, currentName, autoName, manualName, hasManualTab, programName },
  });
}

export function openRenameSession({ address, tabId = null, currentName = "", autoName = "", programName = null }) {
  if (!address) return;
  openOverlay({
    mod: "prodsovet",
    kind: "dialog",
    width: 380,
    height: 152,
    props: { role: "rename-session", address, tabId, currentName, autoName, programName },
  });
}

export class SessionMenu extends View {
  init(_p, cx) {
    this.h = cx.focus_handle();
    this.h.focus();
  }

  render() {
    const p = props() ?? {}, t = safeTheme(theme());
    const custom = getSessionCustomName(p.address);
    const hasReset = Boolean(custom || p.hasManualTab);
    const currentName = custom ?? (p.hasManualTab ? (p.manualName ?? "") : "");
    const items = [
      ["rename", L("Rename", "Переименовать"), "pencil", () => openRenameSession({
        address: p.address,
        tabId: p.tabId ?? null,
        currentName,
        autoName: p.autoName ?? "",
        programName: p.programName ?? null,
      })],
    ];
    if (hasReset) {
      items.push(["reset-name", L("Reset name", "Сбросить имя"), "refresh", () => setSessionName({
        address: p.address,
        tabId: p.tabId ?? null,
        name: "",
        programName: p.programName ?? null,
      })]);
    }
    return v_flex().id("session-menu").track_focus(this.h).w_full().p(5).bg(t.popover).text_size(fontSize("tabMenu.body"))
      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(p.overlay); cx?.stop_propagation?.(); } })
      .children(items.map(([id, label, glyph, action]) =>
        div().id(`item-${id}`).h(metric("tabMenu.row")).px(9).gap(9).flex().items_center().rounded(radius(6))
          .text_color(t.foreground).hover(s => s.bg(t.hover))
          .on_click(() => { closeOverlay(p.overlay); action(); })
          .when(agency(), el => el.child(svg(px(glyph)).size(15).flex_none().text_color(t.muted)))
          .child(div().min_w(0).truncate().tooltip(label).child(label))));
  }
}

export class RenameSession extends View {
  init(_p, cx) {
    const p = props() ?? {};
    const initial = typeof p.currentName === "string" ? p.currentName : "";
    this.text = initial;
    this.input = InputState.new({ value: initial, placeholder: p.autoName || L("Session name", "Название сессии") });
    this.input.on("change", (_e, c) => { this.text = this.input.value(); c?.notify?.(); });
    this.input.on("submit", (_e, c) => this.save(c));
    this.handle = cx.focus_handle();
    this.input.focus();
    if (initial) this.input.set_selected_range?.({ start: 0, end: initial.length });
    cx.timer?.after?.(60, () => {
      this.input.focus();
      if (initial) this.input.set_selected_range?.({ start: 0, end: initial.length });
    });
  }

  save(_cx) {
    const p = props() ?? {};
    const raw = typeof this.input?.value === "function" ? this.input.value() : this.text;
    setSessionName({ address: p.address, tabId: p.tabId ?? null, name: raw ?? "", programName: p.programName ?? null });
    closeOverlay(p.overlay);
  }

  reset(_cx) {
    const p = props() ?? {};
    setSessionName({ address: p.address, tabId: p.tabId ?? null, name: "", programName: p.programName ?? null });
    closeOverlay(p.overlay);
  }

  render() {
    const p = props() ?? {}, t = safeTheme(theme());
    const canReset = Boolean(getSessionCustomName(p.address) || (this.text && this.text.trim()) || p.currentName);
    const btn = (id, label, primary, onClick) => div().id(id).h(30).px(12).flex_none().flex().items_center().justify_center()
      .rounded(radius(6)).border_1().border_color(primary ? t.solid : t.border)
      .bg(primary ? t.solid : t.surface).text_size(fontSize("agents.secondary"))
      .text_color(primary ? t.solid_foreground : t.foreground).cursor_pointer()
      .hover(s => s.opacity(0.88)).on_click((_e, cx) => onClick(cx)).child(label);
    return v_flex().id("rename-session").track_focus(this.handle).size_full().p(16).gap(12)
      .bg(t.popover).text_color(t.foreground)
      .on_key_down((e, cx) => {
        if (e.key === "escape") { closeOverlay(p.overlay); cx?.stop_propagation?.(); }
        else if (e.key === "enter") { this.save(cx); cx?.stop_propagation?.(); }
      })
      .child(div().font_weight(appearance().weights.semibold).text_size(fontSize("fileDialog.title")).child(L("Rename session", "Переименовать сессию")))
      .child(h_flex().h(metric("fileDialog.input")).px(10).items_center().rounded(radius(6)).border_1().border_color(t.input).bg(t.background)
        .child(Input.new(this.input).flex_1().min_w(0).h_full().text_size(fontSize("fileDialog.body"))))
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(fontSize("fileDialog.hint")).text_color(t.dim).child(L("Empty clears custom name", "Пусто — сбросить")))
        .when(canReset, el => el.child(btn("rename-reset", L("Reset", "Сбросить"), false, cx => this.reset(cx))))
        .child(btn("rename-cancel", L("Cancel", "Отмена"), false, () => closeOverlay(p.overlay)))
        .child(btn("rename-save", L("Save", "Сохранить"), true, cx => this.save(cx))));
  }
}
