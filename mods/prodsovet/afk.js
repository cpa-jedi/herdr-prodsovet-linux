// SPDX-License-Identifier: Apache-2.0
// AFK Mode: the state file, the project row's label and its popup. Only these
// buttons turn the mode and the push window on; team/afk.py reads and checks.
import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, readTextFile, writeTextFile, shared, setShared, props, spaces, terminals, hc, theme, run, openOverlay, closeOverlay, knownAgents } from "herdr";
import { L, radius, fontSize } from "./appearance.js";
import { safeTheme, samePath, python } from "./filesystem.js";
import { roles } from "./roles.js";
import { normalizeAgentType } from "./roles-model.js";
import { launchSpec } from "./agent-launch.js";
import { isRecord } from "./storage.js";
import { tabFolder } from "./project-model.js";

const KEY = "afk.projects.v1";
const FILE = () => `${appHome()}/data/prodsovet/afk.json`;
const TEAM = () => `${appHome()}/mods/prodsovet/team`;
const AFK_SETTINGS = JSON.stringify({ permissions: { denyInsteadOfPrompting: true } });

function parse(text) {
  try { const { projects } = JSON.parse(text); return isRecord(projects) ? projects : {}; } catch { return {}; }
}

// True when a redraw may show something else: the state changed, or a label may have expired.
export async function loadAfk() {
  if (typeof readTextFile !== "function") return false;
  try {
    const next = parse(await readTextFile(FILE()));
    const changed = JSON.stringify(next) !== JSON.stringify(shared(KEY) ?? {});
    if (changed) setShared(KEY, next);
    return changed || Object.keys(next).length > 0;
  } catch { return false; /* keep the last reading */ }
}

async function save(key, change) {
  const text = await readTextFile(FILE());
  const projects = parse(text);
  const next = change(projects[key] ?? {});
  if (next) projects[key] = next; else delete projects[key];
  await writeTextFile(FILE(), JSON.stringify({ version: 1, projects }, null, 2) + "\n", text);
  setShared(KEY, projects);
}

const active = until => typeof until === "number" && until > Date.now();
const clock = ms => [new Date(ms).getHours(), new Date(ms).getMinutes()].map(n => String(n).padStart(2, "0")).join(":");
const recordOf = root => Object.entries(shared(KEY) ?? {}).find(([, r]) => samePath(r?.root, root)) ?? [];
function sendError(r) {
  let msg = (r?.stderr?.trim() || r?.stdout?.trim() || "").split("\n")[0];
  for (const s of [r?.stderr, r?.stdout])
    try { const m = JSON.parse(s)?.error?.message; if (typeof m === "string" && m.trim()) { msg = m.trim(); break; } } catch {}
  return L(`The open AFK session did not accept the task: ${msg || "unknown error"}. Reply to it or close the AFK tab.`,
    `Открытая AFK-сессия не приняла задачу: ${msg || "неизвестная ошибка"}. Ответьте ей или закройте вкладку AFK.`);
}
const findAfkSession = space => (space ? terminals() : [])
  .filter(t => t?.state === "live" && typeof t.address === "string" && t.address && !t.address.includes("/")
    && !t.parent && t.labels?.["herdr.space"] === space
    && Array.isArray(t.argv) && t.argv.includes(AFK_SETTINGS)
    && typeof t.status === "string" && t.status.trim().length > 0)
  .sort((a, b) => (b.created_ms ?? 0) - (a.created_ms ?? 0))[0] ?? null;

// The project row's label: the mode's end, or the push window's when only that is open.
export function afkLabel(root) {
  const [, r] = recordOf(root);
  if (active(r?.until)) return { text: clock(r.until), tip: L(`AFK until ${clock(r.until)}`, `AFK до ${clock(r.until)}`) };
  if (active(r?.push?.until)) return { text: `↑${clock(r.push.until)}`, tip: L(`PUSH until ${clock(r.push.until)}`, `PUSH до ${clock(r.push.until)}`) };
  return null;
}

export const openAfk = (root, name, space) => openOverlay({ mod: "prodsovet", kind: "popup", width: 320, height: 330, props: { role: "afk", root, name, space } });

export function firstTask(until) {
  const afk = `python3 -I ${TEAM()}/afk.py status`, backlog = `python3 -I ${TEAM()}/backlog.py current`;
  return L(
    `AFK Mode is on until ${clock(until)}. You are the lead and the user is away. First run \`${afk}\` and follow its output; run it again before each task and each merge. Find your list with \`${backlog}\` and take only \`-[ ]\` tasks from «Новые», top down (leave \`-[~]\` and «Потом» alone); hand them to helpers.`,
    `AFK Mode включён до ${clock(until)}. Ты ведущий, пользователя нет. Сначала выполни \`${afk}\` и следуй его выводу; выполняй его снова перед каждой задачей и каждым слиянием. Узнай свой список командой \`${backlog}\` и бери только задачи \`-[ ]\` из «Новые» сверху вниз (\`-[~]\` и «Потом» не трогай), раздавай их помощникам.`);
}

export class AfkMenu extends View {
  init(_p, cx) {
    (this.h = cx.focus_handle()).focus();
    this.hours = 2;
    this.target = this.error = null;
    roles.refresh(cx);
    this.task(cx, async () => {
      await loadAfk();
      const r = await python([`${TEAM()}/afk.py`, "target"], { cwd: props().root, timeout: 15000 });
      if (r.code) throw new Error(r.stderr);
      this.target = JSON.parse(r.stdout);
    });
  }

  // One spawn per action: Herdr drops notify() from a nested one.
  task(cx, body) {
    cx.spawn(async cx => {
      try { await body(); } catch (e) { this.error = String(e?.message ?? e); }
      cx.notify();
    });
  }

  write(change) {
    const { root } = props(), [key] = recordOf(root);
    return save(key ?? this.target.project, old => change({ ...old, root }));
  }

  async start() {
    const { space } = props(), until = Date.now() + this.hours * 3600000;
    const text = firstTask(until), session = findAfkSession(space);
    if (session) {
      const prev = recordOf(props().root)[1] ?? null;
      await this.write(r => ({ ...r, until }));
      try {
        const r = await hc(["send", session.address, text]);
        if (r?.code !== 0) throw new Error(sendError(r));
      } catch (e) {
        await this.write(() => prev);
        throw e;
      }
      run("space.select", { id: space });
      run("pane.focus", { terminal: session.address });
      closeOverlay(props().overlay);
      return;
    }
    const claude = (await knownAgents({ on: null })).find(a => normalizeAgentType(a) === "claude" && a.installed);
    if (!claude) throw new Error(L("Claude Code is not installed.", "Claude Code не установлен."));
    const argv = [...launchSpec(roles.data, "claude", this.target.project, claude.run),
      "--permission-mode", "auto", "--settings", AFK_SETTINGS, text];
    await this.write(r => ({ ...r, until }));
    run("space.select", { id: space });
    run("tab.new", { space, folder: tabFolder(spaces().find(s => s.id === space)?.folder, this.target.root ?? props().root), name: "AFK", argv });
    closeOverlay(props().overlay);
  }

  allowPush(minutes) {
    const { local, remote, branch, urlSha } = this.target;
    return this.write(r => ({ ...r, push: { until: Date.now() + minutes * 60000, local, remote, branch, urlSha } }));
  }

  render(cx) {
    const t = safeTheme(theme()), p = props(), [, record] = recordOf(p.root);
    const on = active(record?.until), pushing = active(record?.push?.until), target = this.target;
    const button = (id, label, action, chosen = false) => div().id(id).h(26).px(9).flex_none().flex().items_center().justify_center()
      .rounded(radius(5)).border_1().border_color(chosen ? t.foreground : t.border).text_color(t.foreground)
      .cursor_pointer().hover(s => s.bg(t.hover)).on_click(action).child(label);
    const row = () => h_flex().gap(6).items_center();
    const note = (text, color = t.dim) => div().text_size(fontSize("agents.meta")).text_color(color).child(text);
    const busy = body => (_e, cx) => this.task(cx, body);
    return v_flex().id("afk-menu").track_focus(this.h).w_full().p(10).gap(8).bg(t.popover).text_size(fontSize("tabMenu.body"))
      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(p.overlay); cx.stop_propagation(); } })
      .child(div().text_color(t.foreground).truncate().child(`AFK Mode · ${p.name}`))
      .when(on, el => el.child(note(L(`On until ${clock(record.until)}`, `Включён до ${clock(record.until)}`), t.foreground)))
      .when(!on && Boolean(target), el => el
        .child(row().children([2, 5, 10].map(n => button(`afk-${n}`, L(`${n} h`, `${n} ч`), (_e, cx) => { this.hours = n; cx.notify(); }, this.hours === n))))
        .child(row()
          .child(button("afk-less", "−", (_e, cx) => { this.hours = Math.max(1, this.hours - 1); cx.notify(); }))
          .child(div().w(48).flex().justify_center().text_color(t.foreground).child(L(`${this.hours} h`, `${this.hours} ч`)))
          .child(button("afk-more", "+", (_e, cx) => { this.hours = Math.min(24, this.hours + 1); cx.notify(); }))
          .child(button("afk-start", L("Start", "Старт"), busy(() => this.start())))))
      .child(div().h(1).bg(t.border))
      .when(Boolean(target && !target.error), el => el
        .child(note(`Push → ${target.remote}: ${target.local} → ${target.branch}`, t.foreground))
        .child(note(target.url))
        .child(row().children([30, 60, 90].map(m => button(`afk-push-${m}`, L(`${m} min`, `${m} мин`), busy(() => this.allowPush(m)))))))
      .when(Boolean(target?.error), el => el.child(note(target.error === "no-upstream"
        ? L(`Push is unavailable: branch ${target.local} has no upstream (git branch --set-upstream-to).`, `Push недоступен: у ветки ${target.local} нет upstream (git branch --set-upstream-to).`)
        : L("Push is unavailable: no Git branch is checked out here.", "Push недоступен: здесь нет открытой ветки Git."))))
      .when(pushing, el => el.child(note(L(`Push allowed until ${clock(record.push.until)}`, `Push разрешён до ${clock(record.push.until)}`), t.foreground)))
      .when(on || pushing, el => el.child(row().child(button("afk-off", L("Turn off", "Выключить"), busy(() => this.write(() => null))))))
      .when(Boolean(this.error), el => el.child(note(this.error, t.blocked)));
  }
}
