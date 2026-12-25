// SPDX-License-Identifier: Apache-2.0
// Right-click menu of a project row: roles dialog, rename, worktree actions, close.
// Opened as a popup with props { role: "project-menu", space }.
import { View, div, svg } from "gpui-kit";
import { v_flex } from "gpui-base";
import { props, theme, run, closeOverlay, openOverlay, spaces, shared, exec, home } from "herdr";
import { fontSize, metric, radius, L } from "./appearance.js";
import { px } from "./agency.js";
import { safeTheme, workspace, samePath } from "./filesystem.js";
import { pathKey, inspectCheckout, leaf } from "./project-model.js";

const worktree = (id, action) => openOverlay({ mod: "worktree", kind: "dialog", ...(action === "open" ? { width: 560, height: 480 } : { width: 440, height: 260 }), props: { space: id, action } });

export function projectMenuItems(space, git, cwd, name) {
  if (!space) return [];
  const id = space.id;
  const list = [];
  if (!space.machine) list.push(["roles", L("Agent roles…", "Роли агентов…"), "layers", () =>
    openOverlay({ mod: "prodsovet", kind: "dialog", width: 640, height: 600, props: { role: "project-roles", path: cwd, name } })]);
  list.push(["rename", L("Rename", "Переименовать"), "pencil", () => run("space.rename", { id })]);
  if (git) {
    list.push(["worktree-new", L("New worktree", "Новый worktree"), "branch", () => worktree(id, "new")]);
    list.push(["worktree-open", L("Open worktree", "Открыть worktree"), "branch", () => worktree(id, "open")]);
  }
  if (git === "linked") list.push(["worktree-remove", L("Remove worktree", "Удалить worktree"), "trash", () => worktree(id, "remove")]);
  list.push(["close", L("Close", "Закрыть"), "close", () => run("space.close", { id })]);
  return list;
}

export default class ProjectMenu extends View {
  init(_props, cx) {
    this.at = 0; this.git = null;
    this.handle = cx.focus_handle(); this.handle.focus();
    const p = props() ?? {}, id = typeof p.space === "string" ? p.space : p.space?.id;
    this.space = spaces().find(s => s.id === id) ?? null;
    this.cwd = this.space ? workspace(this.space.id, { persist: false }).cwd || this.space.folder || "" : "";
    this.name = this.cwd && samePath(this.cwd, home()) ? "~" : leaf(this.cwd) || this.space?.name || "";
    const cached = this.space ? (shared("projects.checkouts.v1") ?? {})[pathKey(this.space.machine, this.cwd)] : null;
    if (!this.space || !this.cwd) return;
    if (cached && !cached.unavailable) this.git = cached.kind === "git" ? (cached.linked ? "linked" : "main") : null;
    else cx.spawn(async cx => {
      const meta = await inspectCheckout(exec, this.cwd, this.space.machine).catch(() => null);
      this.git = meta?.kind === "git" ? (meta.linked ? "linked" : "main") : null;
      cx.notify();
    });
  }

  choose(i) {
    const it = this.list?.[i]; if (!it) return;
    closeOverlay(props()?.overlay);
    it[3]();
  }

  render(cx) {
    const t = safeTheme(theme()), list = this.list = projectMenuItems(this.space, this.git, this.cwd, this.name);
    if (this.at >= list.length) this.at = 0;
    return v_flex().id("project-menu").track_focus(this.handle).w_full().p(5).bg(t.popover).text_size(fontSize("tabMenu.body"))
      .on_key_down((e, cx) => {
        if (!list.length) return;
        if (e.key === "down") this.at = (this.at + 1) % list.length;
        else if (e.key === "up") this.at = (this.at + list.length - 1) % list.length;
        else if (e.key === "enter") this.choose(this.at); else if (e.key === "escape") closeOverlay(props()?.overlay);
        else return;
        cx.notify();
      })
      .children(list.map(([id, label, glyph], i) => div().id(`project-menu-${id}`).h(metric("tabMenu.row")).px(9).gap(9).flex().items_center().rounded(radius(6))
        .text_color(t.foreground)
        .when(i === this.at, el => el.bg(t.selected))
        .hover(s => s.bg(t.hover))
        .on_click(() => this.choose(i))
        .child(svg(px(glyph)).size(15).flex_none().text_color(t.muted))
        .child(div().min_w(0).truncate().child(label))));
  }
}
