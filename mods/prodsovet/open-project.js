// SPDX-License-Identifier: Apache-2.0
// Choose an explicit machine, folder and first session; reuse an open checkout.
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { spaces, machines, knownAgents, pickFolder, exec, run, theme, props, closeOverlay, shared, setShared, home } from "herdr";
import { workspace, isAbsolute, localOperation, onWindows, onMac, thisComputer, alpha, safeTheme } from "./filesystem.js";
import { inspectCheckout, pathKey, leaf } from "./project-model.js";
import { preferredSpace } from "./project-context.js";
import { L, radius, appearance, fontSize } from "./appearance.js";
import { px, glitchy } from "./agency.js";
import { mono, tint, stepLabel, kbd, glyphTile } from "./project-ui.js";
import { roles } from "./roles.js";
import * as R from "./roles-model.js";
import { EFFORTS, MODEL_SUGGESTIONS, launchSpec } from "./agent-launch.js";

function roleLabel(role) {
  return role === "orchestrator"
    ? L("Orchestrator", "Оркестратор")
    : role === "helper"
      ? L("Helper", "Помощник")
      : role === "reviewer"
        ? L("Reviewer", "Ревьюер")
        : "";
}

function cloneModels(models) {
  const out = {};
  for (const [role, spec] of Object.entries(models ?? {})) {
    const clean = {};
    if (spec?.model) clean.model = spec.model;
    if (spec?.effort) clean.effort = spec.effort;
    if (Object.keys(clean).length > 0) out[role] = clean;
  }
  return out;
}

export default class OpenProject extends View {
  init(_props, cx) {
    this.on = null; this.path = ""; this.choice = "terminal"; this.agents = []; this.busy = false;
    this.roleDraft = new Map();
    this.roleDirty = new Set();
    this.roleInputs = new Map();
    this.loadedProjectKey = undefined;
    this.pathRequest = 0;
    this.syncingRoles = false;
    this.rolesCx = cx;
    this.input = InputState.new({ value: "", placeholder: L("Absolute project folder", "Полный путь к папке проекта") });
    this.input.on("change", (_e, cx) => {
      this.path = this.input.value();
      this.error = "";
      this.syncProjectRoles(cx);
      cx.notify();
    });
    this.input.on("submit", (_e, cx) => this.submit(cx));
    this.handle = cx.focus_handle(); this.handle.focus();
    roles.register(cx);
    cx.spawn(async cx => {
      await roles.refresh(cx, { force: true });
      if (!this.closed && !this.on) this.syncProjectRoles(cx);
    });
    this.loadAgents(cx);
    this.loadHome(cx);
    cx.timer.after(100, () => this.input.focus());
  }

  // The chosen machine's home folder is the default, so Open works at once;
  // another folder is typed in or picked. A path the person already typed is kept.
  loadHome(cx) {
    const on = this.on, request = this.homeRequest = (this.homeRequest ?? 0) + 1;
    const fill = path => {
      if (!path || this.homeRequest !== request || this.closed || this.path.trim()) return;
      this.path = path; this.input.set_value(path); cx.notify();
    };
    if (!on) { fill(home()); return; }
    cx.spawn(async () => {
      // exec on another machine starts in its home.
      try { const r = await exec("pwd", ["-P"], { on, timeout: 8000 }); if (!r.code) fill(r.stdout.trimEnd()); } catch {}
    });
  }

  loadAgents(cx) {
    const on = this.on, request = this.request = (this.request ?? 0) + 1;
    this.loading = true; this.agents = []; this.choice = "terminal";
    cx.spawn(async cx => {
      let found = [];
      try { found = (await knownAgents({ on })).filter(a => a.installed); } catch {}
      if (this.request !== request) return;
      this.agents = found;
      this.loading = false; cx.notify();
    });
  }

  machine(on, cx) {
    if (this.busy || this.picking || this.on === on) return;
    this.on = on; this.path = ""; this.input.set_value(""); this.error = "";
    this.pathRequest = (this.pathRequest ?? 0) + 1;
    this.loadAgents(cx);
    this.loadHome(cx);
    if (!on) this.syncProjectRoles(cx);
    cx.timer.after(100, () => this.input.focus());
    cx.notify();
  }

  applyLoadedProject(key, cx) {
    if (this.loadedProjectKey === key) return;
    this.loadedProjectKey = key;
    const projEntry = key ? (roles.data?.projects?.[key] ?? null) : null;
    const types = new Set([...this.roleDraft.keys(), ...Object.keys(projEntry ?? {})]);
    this.syncingRoles = true;
    try {
      for (const type of types) {
        if (this.roleDirty.has(type)) continue;
        if (projEntry && Object.hasOwn(projEntry, type)) {
          const saved = projEntry[type];
          const next = saved === null
            ? { roles: [], none: true, models: {}, asDefault: false }
            : { roles: R.entryRoles(saved), none: false, models: cloneModels(R.entryModels(saved)), asDefault: false };
          this.roleDraft.set(type, next);
          for (const role of R.ROLES) this.syncRoleInputValue(type, role, next.models[role]?.model ?? "");
        } else {
          this.roleDraft.delete(type);
          for (const role of R.ROLES) this.syncRoleInputValue(type, role, "");
        }
      }
    } finally {
      this.syncingRoles = false;
    }
    cx.notify();
  }

  syncProjectRoles(cx) {
    const request = this.pathRequest = (this.pathRequest ?? 0) + 1;
    if (this.closed || this.on || !roles.loaded || roles.disabled) return;
    const raw = this.path.trim();
    if (!raw || !isAbsolute(raw)) {
      this.applyLoadedProject(null, cx);
      return;
    }
    cx.spawn(async cx => {
      try {
        let cwd;
        if (onWindows(null)) {
          const res = await localOperation({ action: "resolve", path: raw }).catch(() => null);
          cwd = res?.path ?? null;
        } else {
          const resolved = await exec("pwd", ["-P"], { cwd: raw, on: null, timeout: 8000 }).catch(() => null);
          cwd = resolved && !resolved.code ? resolved.stdout.trimEnd() : null;
        }
        if (this.closed || this.on || this.pathRequest !== request) return;
        if (!cwd) { this.applyLoadedProject(null, cx); return; }
        const physHome = await roles.physicalHome();
        if (this.closed || this.on || this.pathRequest !== request) return;
        if (!physHome || R.isHomePath(cwd, physHome)) {
          this.applyLoadedProject(null, cx);
          return;
        }
        const meta = await inspectCheckout(exec, cwd, null).catch(() => null);
        if (this.closed || this.on || this.pathRequest !== request) return;
        const key = R.projectKey({ cwd, home: physHome, on: null, meta });
        this.applyLoadedProject(key, cx);
      } catch {
        if (!this.closed && !this.on && this.pathRequest === request) this.applyLoadedProject(null, cx);
      }
    });
  }

  getDraft(type) {
    return this.roleDraft.get(type) ?? { roles: [], none: false, models: {}, asDefault: false };
  }

  writeDraft(type, next) {
    if (!next.roles.length && !next.none && !next.asDefault) this.roleDraft.delete(type);
    else this.roleDraft.set(type, next);
  }

  syncRoleInputValue(type, role, value) {
    const st = this.roleInputs.get(`${type}:${role}`);
    if (st && st.value() !== value) st.set_value(value);
  }

  ensureRoleInput(type, role) {
    const k = `${type}:${role}`;
    let st = this.roleInputs.get(k);
    if (!st) {
      const initial = this.roleDraft.get(type)?.models?.[role]?.model ?? "";
      st = InputState.new({ value: initial, placeholder: L("default model", "модель по умолчанию") });
      st.on("change", (_e, cx) => {
        if (this.closed || this.syncingRoles) return;
        this.setRoleModel(type, role, st.value(), cx, false);
      });
      this.roleInputs.set(k, st);
    }
    return st;
  }

  toggleRole(type, role, cx) {
    const cur = this.getDraft(type);
    const has = cur.roles.includes(role);
    const nextRoles = R.ROLES.filter(r => r === role ? !has : cur.roles.includes(r));
    this.roleDirty.add(type);
    this.writeDraft(type, { roles: nextRoles, none: false, models: cloneModels(cur.models), asDefault: cur.asDefault });
    this.error = "";
    cx.notify();
  }

  selectNoneRole(type, cx) {
    const cur = this.getDraft(type);
    this.roleDirty.add(type);
    this.writeDraft(type, { roles: [], none: true, models: {}, asDefault: cur.asDefault });
    this.error = "";
    cx.notify();
  }

  toggleDefaultRole(type, cx) {
    const cur = this.getDraft(type);
    this.roleDirty.add(type);
    this.writeDraft(type, { roles: [...cur.roles], none: cur.none, models: cloneModels(cur.models), asDefault: !cur.asDefault });
    this.error = "";
    cx.notify();
  }

  setRoleModel(type, role, model, cx, syncInput = true) {
    const cur = this.getDraft(type);
    const models = cloneModels(cur.models);
    const spec = { ...(models[role] ?? {}) };
    if (model) spec.model = model;
    else delete spec.model;
    if (Object.keys(spec).length > 0) models[role] = spec;
    else delete models[role];
    this.roleDirty.add(type);
    this.writeDraft(type, { roles: [...cur.roles], none: cur.none, models, asDefault: cur.asDefault });
    if (syncInput) {
      this.syncingRoles = true;
      try { this.syncRoleInputValue(type, role, model); } finally { this.syncingRoles = false; }
    }
    this.error = "";
    cx.notify();
  }

  toggleRoleEffort(type, role, effort, cx) {
    const cur = this.getDraft(type);
    const models = cloneModels(cur.models);
    const spec = { ...(models[role] ?? {}) };
    if (spec.effort === effort) delete spec.effort;
    else spec.effort = effort;
    if (Object.keys(spec).length > 0) models[role] = spec;
    else delete models[role];
    this.roleDirty.add(type);
    this.writeDraft(type, { roles: [...cur.roles], none: cur.none, models, asDefault: cur.asDefault });
    this.error = "";
    cx.notify();
  }

  buildDraftEntry(agentType, entry) {
    try {
      return R.makeEntry(entry.roles, entry.models);
    } catch (err) {
      const badRole = entry.roles.find(r => {
        const m = entry.models?.[r]?.model;
        return m !== undefined && m !== "" && !R.isValidModel(m);
      });
      if (badRole) {
        throw Error(L(
          `Invalid model name for ${agentType} (${roleLabel(badRole)}).`,
          `Неверное имя модели для ${agentType} (${roleLabel(badRole)}).`,
        ));
      }
      throw Error(L(
        `Invalid role settings for ${agentType}: ${err?.message ?? err}`,
        `Неверные настройки роли для ${agentType}: ${err?.message ?? err}`,
      ));
    }
  }

  previewSessionLabel(agent, sessionName) {
    if (this.on || !agent) return sessionName;
    const type = R.normalizeAgentType(agent);
    if (!type) return sessionName;
    const allowedEfforts = EFFORTS[type] ?? [];
    let model = "", effort = "";
    if (this.roleDirty.has(type)) {
      const draft = this.roleDraft.get(type);
      if (draft?.none) return sessionName;
      if (draft?.roles?.length) {
        const primary = R.primaryRole(draft.roles);
        const spec = primary ? (draft.models?.[primary] ?? {}) : {};
        if (R.isValidModel(spec.model)) model = spec.model;
        if (allowedEfforts.includes(spec.effort)) effort = spec.effort;
      } else {
        const key = !draft ? null : (this.loadedProjectKey ?? null);
        const res = R.resolveRole(roles.data, type, key);
        const spec = res.role ? (res.models?.[res.role] ?? {}) : {};
        if (R.isValidModel(spec.model)) model = spec.model;
        if (allowedEfforts.includes(spec.effort)) effort = spec.effort;
      }
    } else if (roles.loaded && !roles.disabled) {
      const res = R.resolveRole(roles.data, type, this.loadedProjectKey ?? null);
      const spec = res.role ? (res.models?.[res.role] ?? {}) : {};
      if (R.isValidModel(spec.model)) model = spec.model;
      if (allowedEfforts.includes(spec.effort)) effort = spec.effort;
    }
    if (!model) return sessionName;
    return effort ? `${sessionName} · ${model} · ${effort}` : `${sessionName} · ${model}`;
  }

  close() { this.closed = true; roles.detach(this.rolesCx); }

  chooseFolder(cx) {
    if (this.on || this.busy || this.picking || this.closed) return;
    this.picking = true; this.error = ""; cx.notify();
    cx.spawn(async cx => {
      try {
        const path = await pickFolder({ prompt: L("Open project folder", "Открыть папку проекта") });
        if (path && !this.closed) {
          this.path = path; this.input.set_value(path);
          this.picking = false;
          this.submit(cx);
        }
      } catch (e) { this.error = String(e.message ?? e); }
      finally { this.picking = false; cx.notify(); }
    });
  }

  submit(cx) {
    if (this.busy || this.picking || this.closed || (this.loading && this.choice !== "terminal")) return;
    const path = this.path.trim(), on = this.on;
    if (on ? !path.startsWith("/") : !isAbsolute(path)) { this.error = L("Choose a folder or enter its absolute path.", "Выбери папку или введи полный путь к ней."); cx.notify(); return; }
    const agent = this.agents.find(a => a.key === this.choice);
    if (this.choice !== "terminal" && !agent) return;
    this.busy = true; this.error = ""; cx.notify();
    cx.spawn(async cx => {
      try {
        // cwd is passed separately, never interpolated into shell source.
        // Windows has no pwd: file-ops.py resolves the folder (links included) instead.
        const cantOpen = () => Error(L("This folder cannot be opened on the selected computer.", "Не удалось открыть папку на выбранном компьютере."));
        let cwd;
        if (onWindows(on)) cwd = (await localOperation({ action: "resolve", path }).catch(() => { throw cantOpen(); })).path;
        else {
          const resolved = await exec("pwd", ["-P"], { cwd: path, on, timeout: 8000 });
          if (resolved.code) throw cantOpen();
          cwd = resolved.stdout.trimEnd();
        }
        const meta = await inspectCheckout(exec, cwd, on);
        const folder = meta.root || cwd;
        let effectiveRoles = roles.data;
        let physHome = null;
        let resolvedKey = null;
        if (!on && this.roleDirty.size > 0) {
          const ops = [];
          const stagedProjectOps = [];
          const clearedProjectAgents = [];
          for (const agentType of this.roleDirty) {
            const entry = this.roleDraft.get(agentType);
            if (!entry) {
              if (this.loadedProjectKey && Object.hasOwn(roles.data?.projects?.[this.loadedProjectKey] ?? {}, agentType)) {
                clearedProjectAgents.push(agentType);
              }
              continue;
            }
            if (!entry.none && entry.roles.length === 0) continue;
            if (entry.asDefault) {
              ops.push({
                scope: "default",
                agentType,
                value: entry.none ? undefined : this.buildDraftEntry(agentType, entry),
              });
            } else {
              stagedProjectOps.push({
                agentType,
                value: entry.none ? null : this.buildDraftEntry(agentType, entry),
              });
            }
          }
          if (stagedProjectOps.length > 0 || clearedProjectAgents.length > 0) {
            physHome = await roles.physicalHome();
            resolvedKey = physHome ? R.projectKey({ cwd, home: physHome, on, meta }) : null;
            if (!resolvedKey && stagedProjectOps.length > 0) {
              const metaRoot = meta?.main || R.stripTrailingDotGit(meta?.repo) || meta?.root;
              if (physHome && (R.isHomePath(cwd, physHome) || R.isHomePath(metaRoot, physHome))) {
                throw Error(L("Home folder cannot have project-specific roles; check 'Default' instead.", "Для домашней папки нельзя задать роль только для проекта — отметь «По умолчанию»."));
              }
              throw Error(L("Could not determine project root for saving roles.", "Не удалось определить корень проекта для сохранения ролей."));
            }
            if (resolvedKey) {
              for (const item of stagedProjectOps) {
                ops.push({ scope: "project", projectKey: resolvedKey, agentType: item.agentType, value: item.value });
              }
              for (const agentType of clearedProjectAgents) {
                if (Object.hasOwn(roles.data?.projects?.[resolvedKey] ?? {}, agentType)) {
                  ops.push({ scope: "project", projectKey: resolvedKey, agentType, value: undefined });
                }
              }
            }
          }
          if (ops.length > 0) {
            if (this.closed) return;
            const committed = await roles.commit(ops, cx);
            if (committed && typeof committed === "object") effectiveRoles = committed;
          }
        }
        let launchArgv = agent?.run;
        if (!on && agent && !roles.disabled) {
          if (resolvedKey === null) {
            if (physHome === null) physHome = await roles.physicalHome().catch(() => null);
            resolvedKey = physHome ? R.projectKey({ cwd, home: physHome, on, meta }) : null;
          }
          const agentType = R.normalizeAgentType(agent) ?? agent.key;
          launchArgv = launchSpec(effectiveRoles, agentType, resolvedKey, agent.run);
        }
        if (this.closed) return;
        const cache = { ...(shared("projects.checkouts.v1") ?? {}), [pathKey(on, folder)]: { ...meta, cwd: folder } };
        setShared("projects.checkouts.v1", cache);
        // Resolve uncached roots too, so an existing project is never duplicated
        // just because its sidebar discovery hasn't completed yet.
        const candidates = [];
        for (const s of spaces().filter(s => (s.machine ?? null) === on)) {
          const root = workspace(s.id).cwd;
          const own = cache[pathKey(on, root)] ?? await inspectCheckout(exec, root, on);
          if (pathKey(on, own.root || root) === pathKey(on, folder)) candidates.push(s);
        }
        if (this.closed) return;
        const existing = preferredSpace(candidates);
        if (existing) run("space.select", { id: existing.id });
        else run("space.new", { name: leaf(folder), folder, machine: on ?? "", tab: agent?.name ?? L("Terminal", "Терминал"), ...(agent ? { argv: launchArgv } : {}) });
        closeOverlay(props().overlay);
      } catch (e) { this.error = String(e.message ?? e); }
      this.busy = false; cx.notify();
    });
  }


  // ── drawing ──

  machineTile(t, m) {
    const on = this.on === m.name, ready = m.layout === "ready", enabled = ready && !this.busy && !this.picking;
    const state = !m.name ? thisComputer() : ready ? L("REMOTE", "УДАЛЁННЫЙ") : m.layout === "loading" ? L("CONNECTING", "ПОДКЛЮЧАЮ") : L("OFFLINE", "НЕТ СВЯЗИ");
    return h_flex().id(`project-machine-${m.name ?? "local"}`).h(48).flex_1().min_w(170).px(12).gap(10).items_center().rounded(radius(6))
      .border_1().border_color(on ? alpha(t.foreground, "70") : t.border).bg(on ? alpha(t.foreground, "14") : t.surface)
      .when(enabled && !on, el => el.cursor_pointer().hover(s => s.bg(t.hover).border_color(t.input)))
      .when(enabled, el => el.on_click((_e, cx) => this.machine(m.name, cx)))
      .when(!ready, el => el.opacity(0.5))
      .child(svg(px(m.name ? "server" : "monitor")).size(15).flex_none().text_color(on ? t.foreground : t.muted))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(div().truncate().text_size(fontSize("agents.body")).text_color(t.foreground).child(m.name ?? L("This computer", "Этот компьютер")))
        .child(div().truncate().font_family(mono()).text_size(10).text_color(ready ? t.dim : t.blocked).child(state)))
      .when(on, el => el.child(svg(px("check")).size(15).flex_none().text_color(t.foreground)));
  }

  sessionTile(t, key, program, name, caption) {
    const on = this.choice === key, color = tint(t, key), enabled = !this.busy && !this.picking;
    return h_flex().id(`project-agent-${key}`).w(145).h(48).flex_none().px(9).gap(9).items_center().rounded(radius(6))
      .border_1().border_color(on ? alpha(color, "90") : t.border).bg(on ? alpha(color, "1c") : t.surface)
      .when(enabled && !on, el => el.cursor_pointer().hover(s => s.bg(t.hover).border_color(t.input)))
      .when(enabled, el => el.on_click((_e, cx) => { this.choice = key; cx.notify(); }))
      .when(!enabled && !on, el => el.opacity(0.5))
      .child(glyphTile(t, program, 28, on ? color : t.muted))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(div().truncate().text_size(fontSize("agents.secondary")).text_color(on ? t.foreground : t.muted).when(on, el => el.font_weight(appearance().weights.semibold)).child(name))
        .child(div().truncate().font_family(mono()).text_size(10).text_color(t.dim).child(caption)));
  }

  roleEntries() {
    const out = [], seen = new Set();
    for (const a of this.agents) {
      const type = R.normalizeAgentType(a);
      if (!type || seen.has(type)) continue;
      seen.add(type);
      out.push({ type, name: a.name || type, program: a });
    }
    for (const type of Object.keys(roles.data?.defaults ?? {})) {
      if (seen.has(type)) continue;
      seen.add(type);
      out.push({ type, name: type, program: { key: type } });
    }
    return out;
  }

  roleModelRow(t, type, role, spec, color, canEdit) {
    const activeColor = role === "orchestrator" ? color : role === "reviewer" ? (t.done ?? color) : t.foreground;
    const efforts = EFFORTS[type] ?? [];
    const suggestions = (MODEL_SUGGESTIONS[type] ?? []).slice(0, 5);
    const curModel = spec?.model ?? "";
    const curEffort = spec?.effort ?? "";
    const inputState = this.ensureRoleInput(type, role);
    const chipStyle = (on, el) => el
      .h(24).px(6).flex_none().flex().items_center().rounded(radius(4))
      .border_1().border_color(on ? alpha(activeColor, "90") : t.border)
      .bg(on ? alpha(activeColor, "1c") : t.background)
      .text_size(11).text_color(on ? t.foreground : t.muted)
      .when(on, e => e.font_weight(appearance().weights.semibold));
    return v_flex().id(`open-project-role-${type}-${role}-config`).min_w(0).px(8).pt(4).pb(6).gap(4)
      .border_t(1).border_color(alpha(t.border, "70"))
      .child(h_flex().min_w(0).gap(6).items_center().flex_wrap()
        .child(div().w(82).flex_none().truncate().text_size(11).text_color(t.muted).child(roleLabel(role)))
        .child(h_flex().id(`open-project-role-${type}-${role}-model`).flex_1().min_w(140).h(24).px(7).items_center().overflow_hidden()
          .rounded(radius(4)).border_1().border_color(t.input).bg(t.background)
          .when(!canEdit, e => e.opacity(0.5))
          .child(Input.new(inputState).flex_1().min_w(0).h_full().font_family(appearance().fonts.mono).text_size(11)))
        .when(efforts.length > 0, el => el.child(h_flex().flex_none().gap(3).items_center().flex_wrap()
          .children(efforts.map(eff => {
            const on = curEffort === eff;
            return chipStyle(on, div().id(`open-project-role-${type}-${role}-effort-${eff}`))
              .when(canEdit, e => e.cursor_pointer().hover(s => s.bg(t.hover).border_color(t.input)).on_click((_e, cx) => this.toggleRoleEffort(type, role, eff, cx)))
              .when(!canEdit, e => e.opacity(0.5))
              .child(eff);
          })))))
      .when(suggestions.length > 0, el => el.child(h_flex().min_w(0).gap(4).items_center().flex_wrap()
        .children(suggestions.map((suggestion, i) => {
          const on = curModel === suggestion;
          return div().id(`open-project-role-${type}-${role}-suggest-${i}`).h(22).max_w(190).px(6).flex_none().flex().items_center().rounded(radius(4))
            .border_1().border_color(on ? alpha(activeColor, "90") : t.border).bg(on ? alpha(activeColor, "1c") : t.background)
            .font_family(mono()).text_size(10).text_color(on ? t.foreground : t.dim)
            .when(on, e => e.font_weight(appearance().weights.semibold))
            .tooltip(suggestion)
            .when(canEdit, e => e.cursor_pointer().hover(s => s.bg(t.hover).border_color(t.input)).on_click((_e, cx) => this.setRoleModel(type, role, suggestion, cx, true)))
            .when(!canEdit, e => e.opacity(0.5))
            .child(div().min_w(0).truncate().child(suggestion));
        }))));
  }

  roleRow(t, entry, canEdit) {
    const { type, name, program } = entry;
    const draft = this.roleDraft.get(type);
    const rawDef = roles.loaded && !roles.disabled ? (roles.data?.defaults?.[type] ?? null) : null;
    const defRoles = R.entryRoles(rawDef);
    const selectedRoles = draft?.roles ?? [];
    const isNone = Boolean(draft?.none);
    const hasSelection = selectedRoles.length > 0 || isNone;
    const asDefault = Boolean(draft?.asDefault);
    const color = tint(t, type);
    const defLabel = defRoles.length ? defRoles.map(roleLabel).join(", ") : null;
    const roleBtn = (val, label) => {
      const on = val === "none" ? isNone : selectedRoles.includes(val);
      const activeColor = val === "orchestrator" ? color : val === "reviewer" ? (t.done ?? color) : t.foreground;
      return div().id(`open-project-role-${type}-${val}`).h(24).px(7).flex_none().flex().items_center().rounded(radius(4))
        .border_1().border_color(on ? alpha(activeColor, "90") : t.border).bg(on ? alpha(activeColor, "1c") : t.background)
        .text_size(11).text_color(on ? t.foreground : t.muted)
        .when(on, el => el.font_weight(appearance().weights.semibold))
        .when(canEdit, el => el.cursor_pointer().hover(s => s.bg(t.hover).border_color(t.input)).on_click((_e, cx) => {
          if (val === "none") this.selectNoneRole(type, cx);
          else this.toggleRole(type, val, cx);
        }))
        .when(!canEdit, el => el.opacity(0.5))
        .child(label);
    };
    return v_flex().id(`open-project-role-${type}`).min_w(0).rounded(radius(6))
      .border_1().border_color(hasSelection ? alpha(color, "70") : t.border).bg(t.surface)
      .child(h_flex().min_w(0).min_h(34).px(8).py(4).gap(8).items_center()
        .child(glyphTile(t, program, 22, color))
        .child(v_flex().flex_1().min_w(0).gap(1)
          .child(div().truncate().text_size(fontSize("agents.secondary")).text_color(t.foreground).child(name))
          .when(!hasSelection && Boolean(defLabel), el => el.child(div().truncate().font_family(mono()).text_size(10).text_color(t.dim).child(L(`default: ${defLabel}`, `по умолчанию: ${defLabel}`)))))
        .child(h_flex().flex_none().gap(4).items_center()
          .child(roleBtn("orchestrator", L("Orchestrator", "Оркестратор")))
          .child(roleBtn("helper", L("Helper", "Помощник")))
          .child(roleBtn("reviewer", L("Reviewer", "Ревьюер")))
          .child(roleBtn("none", L("Unassigned", "Не назначена"))))
        .child(h_flex().id(`open-project-role-${type}-default`).h(24).px(7).gap(5).flex_none().items_center().rounded(radius(4))
          .border_1().border_color(asDefault ? alpha(t.foreground, "70") : t.border).bg(asDefault ? alpha(t.foreground, "14") : t.background)
          .text_size(11).text_color(asDefault ? t.foreground : t.dim)
          .tooltip(L("Make default for all projects", "Сделать по умолчанию для всех проектов"))
          .when(canEdit, el => el.cursor_pointer().hover(s => s.bg(t.hover).border_color(t.input)).on_click((_e, cx) => this.toggleDefaultRole(type, cx)))
          .when(!canEdit, el => el.opacity(0.5))
          .child(div().size(11).flex_none().flex().items_center().justify_center().rounded(radius(2)).border_1()
            .border_color(asDefault ? t.foreground : t.input).bg(asDefault ? t.foreground : t.background)
            .when(asDefault, el => el.child(svg(px("check")).size(9).text_color(t.background))))
          .child(L("Default", "По умолчанию"))))
      .when(selectedRoles.length > 0, el => el.children(selectedRoles.map(role => this.roleModelRow(t, type, role, draft?.models?.[role], color, canEdit))));
  }

  render() {
    const t = safeTheme(theme()), p = props();
    const idle = !this.busy && !this.picking;
    const choices = [{ name: null, layout: "ready" }, ...machines().filter(m => m.name)];
    const agent = this.agents.find(a => a.key === this.choice);
    const sessionName = agent?.name ?? L("Terminal", "Терминал");
    const sessionLabel = this.previewSessionLabel(agent, sessionName);
    const working = text => div().font_family(mono()).text_size(10).text_color(t.dim).frames([`${text}`, `${text}.`, `${text}..`, `${text}...`], 280);
    const canOpen = idle && Boolean(this.path.trim()) && (!this.loading || this.choice === "terminal");

    const local = !this.on;
    const roleItems = local ? this.roleEntries() : [];
    const rolesNotice = roles.errorMessage || roles.rulesError;
    const canEditRoles = idle && roles.loaded && !roles.disabled && !roles.readOnly;
    const rolesSection = v_flex().id("open-project-roles").gap(5)
      .when(Boolean(rolesNotice), el => el.child(div().px(8).py(5).rounded(radius(6)).border_1().border_color(alpha(t.blocked, "50")).bg(alpha(t.blocked, "14")).text_size(11).text_color(t.blocked).child(rolesNotice)))
      .when(!roles.loaded && !roles.disabled, el => el.child(div().px(4).text_size(11).text_color(t.dim).child(L("Loading roles…", "Загружаю роли…"))))
      .when(roleItems.length > 0, el => el.children(roleItems.map(entry => this.roleRow(t, entry, canEditRoles))))
      .when(roleItems.length === 0, el => el.child(div().px(4).text_size(11).text_color(t.dim)
        .child(this.loading ? L("Loading agents…", "Загружаю агентов…") : L("No installed agents found.", "Установленные агенты не найдены."))));
    const browseLabel = this.picking ? L("Waiting…", "Жду…") : onMac() ? L("Finder…", "Finder…") : L("Choose…", "Выбрать…");
    const folder = v_flex().gap(6)
      .child(h_flex().gap(6).items_center()
        .child(h_flex().flex_1().min_w(0).h(38).px(10).gap(8).items_center().rounded(radius(6)).border_1().border_color(t.input).bg(t.background)
          .child(svg(px("path")).size(15).flex_none().text_color(t.dim))
          .child(Input.new(this.input).flex_1().min_w(0).h_full().font_family(appearance().fonts.mono).text_size(12)))
        .when(local, el => el.child(h_flex().id("project-browse").h(38).px(12).gap(7).flex_none().items_center().rounded(radius(6))
          .border_1().border_color(this.picking ? alpha(t.foreground, "70") : t.border).bg(t.surface)
          .text_size(fontSize("agents.secondary")).text_color(idle ? t.foreground : t.dim)
          .when(idle, el => el.cursor_pointer().hover(s => s.bg(t.hover).border_color(t.input)).on_click((_e, cx) => this.chooseFolder(cx)))
          .child(svg(px("folder")).size(15).flex_none())
          .child(browseLabel)))
        .child(h_flex().id("project-open").h(38).px(14).gap(7).flex_none().items_center().rounded(radius(6))
          .bg(canOpen ? t.solid : t.raised).text_color(canOpen ? t.solid_foreground : t.dim)
          .text_size(fontSize("agents.secondary")).font_weight(appearance().weights.semibold)
          .when(canOpen, el => el.cursor_pointer().hover(s => s.opacity(0.88)).on_click((_e, cx) => this.submit(cx)))
          .child(this.busy ? L("Opening…", "Открываю…") : L("Open", "Открыть"))
          .child(svg(px("go")).size(15).flex_none())))
      .child(div().min_w(0).text_size(11).text_color(t.dim).child(local
        ? L(`Home folder by default. Opens with ${sessionLabel}; an open project is selected, not duplicated.`, `По умолчанию домашняя папка. Откроется с: ${sessionLabel}; уже открытый проект выберется, а не продублируется.`)
        : L(`Home folder on ${this.on} by default. An already open project is selected, not duplicated.`, `По умолчанию домашняя папка на ${this.on}. Уже открытый проект будет выбран, а не продублирован.`)));

    return v_flex().id("open-project").track_focus(this.handle).size_full().min_h(0).bg(t.popover).text_color(t.foreground)
      .on_key_down((e, cx) => { if (e.key === "escape" && idle) { closeOverlay(p.overlay); cx.stop_propagation(); } })
      .child(h_flex().h(46).flex_none().px(20).items_center().border_b(1).border_color(t.border)
        .child(glitchy(() => div().font_family(mono()).text_size(fontSize("files.body")).font_weight(appearance().weights.semibold), L("OPEN PROJECT", "ОТКРЫТЬ ПРОЕКТ"), t, { at: 30, length: 200 }))
        .child(div().flex_1())
        .child(div().id("project-esc").cursor_pointer().on_click(() => { if (idle) closeOverlay(p.overlay); }).child(kbd(t, "Esc"))))
      .child(v_flex().id("open-project-body").flex_1().min_h(0).px(20).pt(16).pb(8).gap(10).overflow_y_scrollbar()
        .child(stepLabel(t, "01", L("COMPUTER", "КОМПЬЮТЕР")))
        .child(h_flex().gap(6).flex_wrap().children(choices.map(m => this.machineTile(t, m))))
        .child(div().h(6).flex_none())
        .child(stepLabel(t, "02", L("FIRST SESSION", "ПЕРВАЯ СЕССИЯ"), this.loading ? working(L("checking", "проверяю")) : null))
        .child(h_flex().gap(6).flex_wrap()
          .child(this.sessionTile(t, "terminal", null, L("Terminal", "Терминал"), L("DEFAULT", "ПО УМОЛЧАНИЮ")))
          .children(this.agents.map(a => this.sessionTile(t, a.key, a, a.name, (a.run?.[0] ?? a.key).split("/").pop()))))
        .when(local, el => el.child(div().h(6).flex_none())
          .child(stepLabel(t, "03", L("ROLES", "РОЛИ"), roles.error ? div().font_family(mono()).text_size(10).text_color(t.blocked).child(L("READ-ONLY", "ТОЛЬКО ЧТЕНИЕ")) : null))
          .child(rolesSection))
        .child(div().h(6).flex_none())
        .child(stepLabel(t, "04", this.on ? L("FOLDER ON THE SERVER", "ПАПКА НА СЕРВЕРЕ") : L("FOLDER", "ПАПКА")))
        .child(folder)
        .when(Boolean(this.error), el => el.child(h_flex().gap(8).px(10).py(7).items_center().rounded(radius(6)).bg(alpha(t.blocked, "18")).border_1().border_color(alpha(t.blocked, "50"))
          .child(div().size(6).flex_none().bg(t.blocked)).child(div().flex_1().min_w(0).text_size(12).text_color(t.blocked).child(this.error)))));
  }
}
