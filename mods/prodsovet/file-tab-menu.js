import { appearance, fontSize, metric, radius, L } from "./appearance.js";
import { agency, px } from "./agency.js";
// SPDX-License-Identifier: Apache-2.0
// ProdAdvice for Herdr: customized interface and behavior, 2026. See NOTICE.
import { View, div, svg } from "gpui-kit";
import { v_flex } from "gpui-base";
import { props, theme, run, closeOverlay, terminals, panes, spaces } from "herdr";
import { newTerminal, safeTheme } from "./filesystem.js";
import { returnToParentItem } from "./sub-menu.js";
import { tabLeadPane, manualTabName } from "./session-names.js";
import { getSessionCustomName, openRenameSession, setSessionName } from "./session-rename.js";
export default class TabMenu extends View {
  init(_p, cx) { this.h = cx.focus_handle(); this.h.focus(); }
  render() {
    const p = props(), t = safeTheme(theme());
    const all = terminals(), allPanes = panes(), tabPanes = allPanes.filter(pane => pane.tab === p.target.id);
    const tab = (spaces?.() ?? []).flatMap(s => s.tabs).find(x => x.id === p.target.id) ?? null;
    const lead = tabLeadPane(allPanes, p.target.id);
    const leadTerm = lead?.terminal ?? null;
    const progName = lead?.program?.name ?? null;
    const custom = getSessionCustomName(leadTerm);
    const manual = manualTabName(tab, progName);
    const list = [
      ["rename", L("Rename", "Переименовать"), "pencil", () => {
        if (leadTerm) {
          openRenameSession({
            address: leadTerm,
            tabId: p.target.id,
            currentName: custom ?? manual ?? "",
            autoName: progName || tab?.name || "",
            programName: progName,
          });
        } else {
          run("tab.rename", { id: p.target.id });
        }
      }],
      ...((custom || manual) ? [["reset-name", L("Reset name", "Сбросить имя"), "refresh", () => {
        setSessionName({ address: leadTerm, tabId: p.target.id, name: "", programName: progName });
      }]] : []),
      ["new", L("New terminal", "Новый терминал"), "terminal", () => newTerminal("tab", p.target.space)],
    ];
    for (const pane of tabPanes) {
      const item = returnToParentItem(all.find(term => term.address === pane.terminal), all, tabPanes.length > 1);
      if (item) list.push([`park-${pane.terminal}`, ...item.slice(1)]);
    }
    list.push(["close", L("Close", "Закрыть"), "close", () => run("tab.close", { id: p.target.id })]);
    return v_flex().id("file-tab-menu").track_focus(this.h).w_full().p(5).bg(t.popover).text_size(fontSize("tabMenu.body"))
      .children(list.map(([id, label, glyph, action]) => div().id(`item-${id}`).h(metric("tabMenu.row")).px(9).gap(9).flex().items_center().rounded(radius(6)).text_color(t.foreground).hover(s => s.bg(t.hover))
        .on_click(() => { closeOverlay(p.overlay); action(); })
        .when(agency(), el => el.child(svg(px(glyph)).size(15).flex_none().text_color(t.muted)))
        .child(div().min_w(0).truncate().tooltip(label).child(label))));
  }
}
