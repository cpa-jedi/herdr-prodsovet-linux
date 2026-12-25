// SPDX-License-Identifier: Apache-2.0
// Choose an explicit machine, folder and first session; reuse the tab of that folder.
import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { spaces, machines, knownAgents, pickFolder, exec, run, theme, props, closeOverlay, shared, setShared, home, appHome, checking } from "herdr";
import { workspace, isAbsolute, localOperation, onWindows, onMac, thisComputer, alpha, safeTheme, python } from "./filesystem.js";
import { inspectCheckout, pathKey, leaf, tabFolder } from "./project-model.js";
import { preferredSpace } from "./project-context.js";
import { L, radius, appearance, fontSize } from "./appearance.js";
import { px, glitchy } from "./agency.js";
import { mono, tint, stepLabel, kbd, glyphTile } from "./project-ui.js";
import { roles } from "./roles.js";
import * as R from "./roles-model.js";
import * as S from "./skills-model.js";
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
    const p = props() ?? {};
    this.rolesOnly = p.role === "project-roles";
    this.rolesName = p.name ?? "";
    this.rolesHome = false;
    this.projectResolving = this.rolesOnly;
    this.rolesTimer = null;
    this.on = null; this.path = this.rolesOnly ? String(p.path ?? "") : ""; this.choice = "terminal"; this.agents = []; this.busy = false;
    this.roleDraft = new Map();
    this.projectDrafts = new Map();
    this.pendingDrafts = new Map();
    this.defaultDrafts = new Map();
    this.roleInputs = new Map();
    this.loadedProjectKey = undefined;
    this.pathRequest = 0;
    this.syncingRoles = false;
    this.rolesCx = cx;
    this.skillProjectRoot = null;
    this.skillStatus = "idle";
    this.skillError = "";
    this.skillItems = [];
    this.skillSaved = S.emptyDict();
    this.skillSavedByRoot = new Map();
    this.skillDrafts = new Map();
    this.skillRequest = 0;
    this.skillResolving = false;
    this.input = InputState.new({ value: "", placeholder: L("Absolute project folder", "Полный путь к папке проекта") });
    this.input.on("change", (_e, cx) => {
      if (this.syncingPath) return;
      this.handlePathChange(cx);
    });
    this.input.on("submit", (_e, cx) => this.submit(cx));
    this.handle = cx.focus_handle(); this.handle.focus();
    roles.register(cx);
    this.rolesReady = roles.refresh(cx, { force: true });
    if (this.rolesOnly) this.rolesTimer = cx.timer.every(2000, timerCx => { this.pollRoles(timerCx); });
    cx.spawn(async cx => {
      await this.rolesReady;
      if (this.closed || this.on) return;
      this.ensureRoleInputsForTypes(this.roleEntries().map(entry => entry.type));
      this.syncProjectRoles(cx);
    });
    this.loadAgents(cx);
    if (!this.rolesOnly) {
      this.loadHome(cx);
      cx.timer.after(100, () => this.input.focus());
    }
  }

  async pollRoles(cx) {
    if (this.closed || roles.disabled) return;
    await roles.refresh(cx, { force: true });
    if (this.closed) return;
    this.rebuildActiveDrafts();
    cx.notify();
  }

  // The chosen machine's home folder is the default, so Open works at once;
  // another folder is typed in or picked. A path the person already typed is kept.
  loadHome(cx) {
    const on = this.on, request = this.homeRequest = (this.homeRequest ?? 0) + 1;
    const fill = path => {
      if (!path || this.homeRequest !== request || this.closed || this.path.trim()) return;
      this.path = path; this.input.set_value(path);
      if (!on && this.skillProjectRoot === null && this.skillStatus === "idle") {
        this.skillStatus = "home";
      }
      cx.notify();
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
      const types = new Set(Object.keys(roles.data?.defaults ?? {}));
      for (const a of found) {
        const type = R.normalizeAgentType(a);
        if (type) types.add(type);
      }
      this.ensureRoleInputsForTypes(types);
      this.loading = false; cx.notify();
    });
  }

  machine(on, cx) {
    if (this.busy || this.picking || this.on === on) return;
    this.on = on; this.path = ""; this.input.set_value(""); this.error = "";
    this.pathRequest = (this.pathRequest ?? 0) + 1;
    this.skillRequest = (this.skillRequest ?? 0) + 1;
    this.skillResolving = false;
    this.skillProjectRoot = null;
    this.skillStatus = "idle";
    this.skillError = "";
    this.skillItems = [];
    this.skillSaved = S.emptyDict();
    this.loadAgents(cx);
    this.loadHome(cx);
    if (!on) this.syncProjectRoles(cx);
    cx.timer.after(100, () => this.input.focus());
    cx.notify();
  }

  savedProjectDraft(projEntry, type) {
    if (!projEntry || !Object.hasOwn(projEntry, type)) return null;
    const saved = projEntry[type];
    return saved === null
      ? { roles: [], none: true, models: {}, asDefault: false }
      : { roles: R.entryRoles(saved), none: false, models: cloneModels(R.entryModels(saved)), asDefault: false };
  }

  getProjectDraftMap(key, create = false) {
    let map = this.projectDrafts.get(key);
    if (!map && create) { map = new Map(); this.projectDrafts.set(key, map); }
    return map ?? null;
  }

  deleteProjectDraft(key, type) {
    const map = this.projectDrafts.get(key);
    if (!map) return;
    map.delete(type);
    if (map.size === 0) this.projectDrafts.delete(key);
  }

  rebuildActiveDrafts(typesToSync = null) {
    const key = this.loadedProjectKey ?? null;
    const projEntry = key ? (roles.data?.projects?.[key] ?? null) : null;
    const projMap = key ? this.projectDrafts.get(key) : null;
    const types = new Set([
      ...(typesToSync ?? []),
      ...this.roleDraft.keys(),
      ...this.defaultDrafts.keys(),
      ...(projMap ? projMap.keys() : []),
      ...(!key ? this.pendingDrafts.keys() : []),
      ...Object.keys(projEntry ?? {}),
    ]);
    for (const type of types) {
      let next = null;
      if (this.defaultDrafts.has(type)) next = this.defaultDrafts.get(type);
      else if (projMap?.has(type)) next = projMap.get(type);
      else if (!key && this.pendingDrafts.has(type)) next = this.pendingDrafts.get(type);
      else next = this.savedProjectDraft(projEntry, type);
      if (next) this.roleDraft.set(type, next);
      else this.roleDraft.delete(type);
    }
    this.ensureRoleInputsForTypes(types);
    this.syncingRoles = true;
    try {
      for (const type of types) {
        const draft = this.roleDraft.get(type) ?? null;
        for (const role of R.ROLES) {
          this.syncRoleInputValue(type, role, draft?.models?.[role]?.model ?? "");
        }
      }
    } finally {
      this.syncingRoles = false;
    }
  }

  applyLoadedProject(key, cx) {
    if (this.rolesOnly) this.projectResolving = false;
    if (this.loadedProjectKey === key) return;
    const wasUndetermined = this.loadedProjectKey == null;
    this.loadedProjectKey = key;
    if (key && wasUndetermined && this.pendingDrafts.size > 0) {
      const target = this.getProjectDraftMap(key, true);
      for (const [type, draft] of this.pendingDrafts) {
        if (!this.defaultDrafts.has(type) && !target.has(type)) target.set(type, draft);
      }
      this.pendingDrafts.clear();
    }
    this.rebuildActiveDrafts();
    cx.notify();
  }

  skillsDisabled() {
    return typeof checking === "function" ? checking() : false;
  }

  setSkillState(status, { root = null, error = "", items = [], saved = S.emptyDict() } = {}, cx = null) {
    this.skillProjectRoot = root;
    this.skillStatus = status;
    this.skillError = error;
    this.skillItems = items;
    this.skillSaved = S.toSafeDict(saved);
    if (cx) cx.notify();
  }

  loadProjectSkills(skillRoot, physHome, _pathReq, cx) {
    if (this.closed || this.on || this.skillsDisabled()) return;
    if (
      this.skillProjectRoot === skillRoot
      && (this.skillStatus === "ready" || this.skillStatus === "corrupt" || this.skillStatus === "loading")
    ) {
      if (cx) cx.notify();
      return;
    }
    const req = this.skillRequest = (this.skillRequest ?? 0) + 1;
    this.skillProjectRoot = skillRoot;
    this.skillStatus = "loading";
    this.skillError = "";
    this.skillItems = [];
    this.skillSaved = S.emptyDict();
    cx.notify();
    cx.spawn(async cx => {
      try {
        const script = `${appHome()}/mods/prodsovet/project-skills.py`;
        const payload = JSON.stringify({ action: "load", home: physHome, projectRoot: skillRoot });
        const r = await python([script, payload], { timeout: 8000 });
        if (this.closed || this.on || this.skillRequest !== req) return;
        let res = null;
        try { res = JSON.parse(r.stdout); } catch { res = null; }
        if (!res || r.code || !res.ok) {
          this.setSkillState("error", {
            root: skillRoot,
            error: res?.message || r?.stderr?.trim() || L("Failed to load Claude Code skills.", "Не удалось загрузить скиллы Claude Code."),
          }, cx);
          return;
        }
        const items = S.mergeSkillLists(res.userSkills, res.projectSkills);
        if (res.settingsError && res.settingsStatus !== "corrupt") {
          this.setSkillState("error", {
            root: skillRoot,
            error: res.settingsMessage || L("Could not read .claude/settings.local.json.", "Не удалось прочитать .claude/settings.local.json."),
            items,
          }, cx);
          return;
        }
        if (res.settingsStatus === "corrupt") {
          this.setSkillState("corrupt", {
            root: skillRoot,
            error: L(
              "Invalid .claude/settings.local.json — skills are shown as On and the file will not be overwritten.",
              "Файл .claude/settings.local.json повреждён — скиллы показаны как «Вкл», файл не перезаписывается.",
            ),
            items,
          }, cx);
          return;
        }
        const saved = S.toSafeDict(res.skillOverrides);
        this.skillSavedByRoot.set(skillRoot, saved);
        this.setSkillState("ready", { root: skillRoot, items, saved }, cx);
      } catch (e) {
        if (this.closed || this.on || this.skillRequest !== req) return;
        this.setSkillState("error", {
          root: skillRoot,
          error: String(e?.message ?? e),
        }, cx);
      }
    });
  }

  async saveProjectSkills(folder, changes) {
    const script = `${appHome()}/mods/prodsovet/project-skills.py`;
    const payload = JSON.stringify({ action: "write", projectRoot: folder, changes });
    const r = await python([script, payload], { timeout: 8000 });
    let res = null;
    try { res = JSON.parse(r.stdout); } catch { res = null; }
    if (!res) {
      return { ok: false, error: "write", message: r?.stderr?.trim() || L("Failed to save Claude Code skills.", "Не удалось сохранить скиллы Claude Code.") };
    }
    if (r.code || !res.ok) {
      return { ok: false, error: res.error || "write", message: res.message || r?.stderr?.trim() || L("Failed to save Claude Code skills.", "Не удалось сохранить скиллы Claude Code.") };
    }
    return res;
  }

  displayedSkillState(name) {
    if (this.skillStatus === "corrupt") return "on";
    const draftMap = this.skillProjectRoot ? this.skillDrafts.get(this.skillProjectRoot) : null;
    if (draftMap?.has(name)) return draftMap.get(name);
    return S.effectiveSkillState(this.skillSaved, name);
  }

  setSkillDraft(name, mode, cx) {
    if (!this.skillProjectRoot || this.skillStatus !== "ready" || this.skillResolving) return;
    const action = S.normalizeSkillAction(mode);
    if (!action) return;
    const root = this.skillProjectRoot;
    const saved = this.skillSaved;
    const hasSaved = Object.hasOwn(saved, name);
    const savedVal = hasSaved ? saved[name] : undefined;
    const isSame = action === "on" ? !hasSaved : savedVal === action;
    let map = this.skillDrafts.get(root);
    if (isSame) {
      if (map) {
        map.delete(name);
        if (map.size === 0) this.skillDrafts.delete(root);
      }
    } else {
      if (!map) {
        map = new Map();
        this.skillDrafts.set(root, map);
      }
      map.set(name, action);
    }
    this.error = "";
    cx.notify();
  }

  getSkillChanges(projectRoot) {
    if (!projectRoot) return S.emptyDict();
    const draftMap = this.skillDrafts.get(projectRoot);
    if (!draftMap || draftMap.size === 0) return S.emptyDict();
    const saved = this.skillSavedByRoot.has(projectRoot)
      ? this.skillSavedByRoot.get(projectRoot)
      : (this.skillProjectRoot === projectRoot && this.skillStatus === "ready" ? this.skillSaved : null);
    return S.computeSkillChanges(saved, draftMap);
  }

  syncProjectRoles(cx) {
    const request = this.pathRequest = (this.pathRequest ?? 0) + 1;
    const doRoles = roles.loaded && !roles.disabled;
    const doSkills = !this.rolesOnly && !this.skillsDisabled();
    if (this.closed || this.on || (!doRoles && !doSkills)) return;
    if (this.rolesOnly) { this.projectResolving = true; this.rolesHome = false; }
    const raw = this.path.trim();
    if (!raw || !isAbsolute(raw)) {
      if (doRoles) this.applyLoadedProject(null, cx);
      if (doSkills) {
        this.skillResolving = false;
        this.skillRequest = (this.skillRequest ?? 0) + 1;
        this.setSkillState("idle", {}, cx);
      }
      return;
    }
    if (doSkills) this.skillResolving = true;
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
        if (!cwd) {
          if (doRoles) this.applyLoadedProject(null, cx);
          if (doSkills) {
            this.skillResolving = false;
            this.skillRequest = (this.skillRequest ?? 0) + 1;
            this.setSkillState("idle", {}, cx);
          }
          return;
        }
        const physHome = await roles.physicalHome();
        if (this.closed || this.on || this.pathRequest !== request) return;
        if (!physHome || R.isHomePath(cwd, physHome)) {
          if (doRoles) {
            if (this.rolesOnly) this.rolesHome = Boolean(physHome && R.isHomePath(cwd, physHome));
            this.applyLoadedProject(null, cx);
          }
          if (doSkills) {
            this.skillResolving = false;
            this.skillRequest = (this.skillRequest ?? 0) + 1;
            this.setSkillState("home", {}, cx);
          }
          return;
        }
        const meta = await inspectCheckout(exec, cwd, null).catch(() => null);
        if (this.closed || this.on || this.pathRequest !== request) return;
        if (doRoles) {
          const key = R.projectKey({ cwd, home: physHome, on: null, meta });
          if (this.rolesOnly) { this.rolesCwd = cwd; this.rolesMeta = meta; }
          this.applyLoadedProject(key, cx);
        }
        if (doSkills) {
          this.skillResolving = false;
          const skillRoot = meta && !meta.unavailable ? (meta.root || cwd) : null;
          if (!skillRoot) {
            this.skillRequest = (this.skillRequest ?? 0) + 1;
            this.setSkillState("unavailable", {
              error: L("Could not determine project root for Claude Code skills.", "Не удалось определить корень проекта для скиллов Claude Code."),
            }, cx);
          } else if (R.isHomePath(skillRoot, physHome)) {
            this.skillRequest = (this.skillRequest ?? 0) + 1;
            this.setSkillState("home", {}, cx);
          } else {
            this.loadProjectSkills(skillRoot, physHome, request, cx);
          }
        }
      } catch {
        if (!this.closed && !this.on && this.pathRequest === request) {
          if (doRoles) this.applyLoadedProject(null, cx);
          if (doSkills) {
            this.skillResolving = false;
            this.skillRequest = (this.skillRequest ?? 0) + 1;
            this.setSkillState("idle", {}, cx);
          }
        }
      }
    });
  }

  getDraft(type) {
    return this.roleDraft.get(type) ?? { roles: [], none: false, models: {}, asDefault: false };
  }

  writeDraft(type, next, syncInputs = true) {
    const key = this.loadedProjectKey ?? null;
    const empty = !next.roles.length && !next.none && !next.asDefault;
    if (next.asDefault) {
      if (key) this.deleteProjectDraft(key, type);
      else this.pendingDrafts.delete(type);
      this.defaultDrafts.set(type, next);
      this.roleDraft.set(type, next);
    } else {
      this.defaultDrafts.delete(type);
      if (empty) {
        if (key) {
          if (Object.hasOwn(roles.data?.projects?.[key] ?? {}, type)) {
            this.getProjectDraftMap(key, true).set(type, null);
          } else {
            this.deleteProjectDraft(key, type);
          }
        } else {
          this.pendingDrafts.delete(type);
        }
        this.roleDraft.delete(type);
      } else {
        if (key) this.getProjectDraftMap(key, true).set(type, next);
        else this.pendingDrafts.set(type, next);
        this.roleDraft.set(type, next);
      }
    }
    if (syncInputs) {
      const active = this.roleDraft.get(type) ?? null;
      this.syncingRoles = true;
      try {
        for (const role of R.ROLES) {
          this.syncRoleInputValue(type, role, active?.models?.[role]?.model ?? "");
        }
      } finally {
        this.syncingRoles = false;
      }
    }
  }

  syncRoleInputValue(type, role, value) {
    const st = this.roleInputs.get(`${type}:${role}`);
    if (st && st.value() !== value) st.set_value(value);
  }

  ensureRoleInputs(type) {
    for (const role of R.ROLES) this.ensureRoleInput(type, role);
  }

  ensureRoleInputsForTypes(types) {
    for (const type of types) {
      if (type) this.ensureRoleInputs(type);
    }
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
    const models = cloneModels(cur.models);
    if (has) delete models[role];
    this.ensureRoleInputs(type);
    this.writeDraft(type, { roles: nextRoles, none: false, models, asDefault: cur.asDefault });
    this.error = "";
    cx.notify();
  }

  selectNoneRole(type, cx) {
    const cur = this.getDraft(type);
    this.writeDraft(type, { roles: [], none: true, models: {}, asDefault: cur.asDefault });
    this.error = "";
    cx.notify();
  }

  toggleDefaultRole(type, cx) {
    const cur = this.getDraft(type);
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
    this.writeDraft(type, { roles: [...cur.roles], none: cur.none, models, asDefault: cur.asDefault }, syncInput);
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
    this.writeDraft(type, { roles: [...cur.roles], none: cur.none, models, asDefault: cur.asDefault });
    this.error = "";
    cx.notify();
  }

  buildDraftEntry(agentType, entry, strict = true) {
    if (!strict) {
      const allowedEfforts = EFFORTS[agentType] ?? [];
      const cleanModels = {};
      for (const role of entry.roles) {
        const spec = entry.models?.[role];
        if (!spec) continue;
        const clean = {};
        if (R.isValidModel(spec.model)) clean.model = spec.model;
        if (R.isValidEffort(spec.effort) && allowedEfforts.includes(spec.effort)) clean.effort = spec.effort;
        if (Object.keys(clean).length > 0) cleanModels[role] = clean;
      }
      return R.makeEntry(entry.roles, cleanModels);
    }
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

  plannedRoleOps(projKey, baseData = roles.data, { strict = true } = {}) {
    const defaultOps = [];
    const projectOps = [];
    for (const [agentType, entry] of this.defaultDrafts) {
      if (!entry.none && entry.roles.length === 0) continue;
      defaultOps.push({
        scope: "default",
        agentType,
        value: entry.none ? undefined : this.buildDraftEntry(agentType, entry, strict),
      });
    }
    const projectMap = projKey ? this.projectDrafts.get(projKey) : null;
    if (projectMap) {
      for (const [agentType, entry] of projectMap) {
        if (this.defaultDrafts.has(agentType)) continue;
        if (entry === null) {
          if (Object.hasOwn(baseData?.projects?.[projKey] ?? {}, agentType)) {
            projectOps.push({ scope: "project", projectKey: projKey, agentType, value: undefined });
          }
          continue;
        }
        if (!entry.none && entry.roles.length === 0) continue;
        projectOps.push({
          scope: "project",
          projectKey: projKey,
          agentType,
          value: entry.none ? null : this.buildDraftEntry(agentType, entry, strict),
        });
      }
    }
    if (this.loadedProjectKey == null && this.pendingDrafts.size > 0) {
      for (const [agentType, entry] of this.pendingDrafts) {
        if (this.defaultDrafts.has(agentType) || projectMap?.has(agentType)) continue;
        if (!entry.none && entry.roles.length === 0) continue;
        projectOps.push({
          scope: "project",
          projectKey: projKey,
          agentType,
          value: entry.none ? null : this.buildDraftEntry(agentType, entry, strict),
        });
      }
    }
    return { defaultOps, projectOps };
  }

  previewSessionSpec(agent, sessionName) {
    if (this.on || !agent) return { model: "", effort: "", label: sessionName };
    const type = R.normalizeAgentType(agent);
    if (!type) return { model: "", effort: "", label: sessionName };
    const allowedEfforts = EFFORTS[type] ?? [];
    const projKey = this.loadedProjectKey ?? null;
    const { defaultOps, projectOps } = this.plannedRoleOps(projKey, roles.data, { strict: false });
    const ops = projKey ? [...defaultOps, ...projectOps] : defaultOps;
    const effective = ops.length > 0 ? R.applyOperations(roles.data, ops) : roles.data;
    let model = "", effort = "";
    if (!projKey && this.pendingDrafts.has(type) && !this.defaultDrafts.has(type)) {
      const draft = this.pendingDrafts.get(type);
      if (!draft.none && draft.roles.length) {
        const primary = R.primaryRole(draft.roles);
        const spec = primary && draft.models && Object.hasOwn(draft.models, primary) ? draft.models[primary] : {};
        if (R.isValidModel(spec.model)) model = spec.model;
        if (allowedEfforts.includes(spec.effort)) effort = spec.effort;
      }
    } else if (roles.loaded && !roles.disabled || ops.length > 0) {
      const res = R.resolveRole(effective, type, projKey);
      const spec = res.role && res.models && Object.hasOwn(res.models, res.role) ? res.models[res.role] : {};
      if (R.isValidModel(spec.model)) model = spec.model;
      if (allowedEfforts.includes(spec.effort)) effort = spec.effort;
    }
    if (!model) return { model: "", effort: "", label: sessionName };
    return { model, effort, label: effort ? `${sessionName} · ${model} · ${effort}` : `${sessionName} · ${model}` };
  }

  close() { this.closed = true; this.rolesTimer?.cancel?.(); roles.detach(this.rolesCx); }

  handlePathChange(cx) {
    this.path = this.input.value();
    this.error = "";
    this.syncProjectRoles(cx);
    cx.notify();
  }

  chooseFolder(cx) {
    if (this.on || this.busy || this.picking || this.closed) return;
    this.picking = true; this.error = ""; cx.notify();
    cx.spawn(async cx => {
      try {
        const path = await pickFolder({ prompt: L("Open project folder", "Открыть папку проекта") });
        if (path && !this.closed) {
          this.syncingPath = true;
          try { this.input.set_value(path); }
          finally { this.syncingPath = false; }
          this.picking = false;
          this.handlePathChange(cx);
        }
      } catch (e) { this.error = String(e.message ?? e); }
      finally { this.picking = false; cx.notify(); }
    });
  }

  async saveRoleDrafts(cx, { on, cwd, meta, agent = null, projectKey }) {
    if (on || roles.disabled) return { effectiveRoles: roles.data, physHome: null, resolvedKey: null };
    if (agent) {
      await (this.rolesReady ?? roles.refresh(cx));
      if (this.closed) return null;
    }
    const out = { effectiveRoles: roles.data, physHome: null, resolvedKey: null };
    const hasPending = this.loadedProjectKey == null && [...this.pendingDrafts.entries()].some(([t, e]) => !this.defaultDrafts.has(t) && (e.none || e.roles.length > 0));
    const needsProjectKey = hasPending || Boolean(agent) || projectKey !== undefined;
    // Validate defaults and pending drafts before checking project root / HOME.
    const preDefault = this.plannedRoleOps(null, roles.data, { strict: true });
    let targetProjectKey = projectKey ?? null;
    if (projectKey === undefined && (needsProjectKey || this.projectDrafts.size > 0)) {
      out.physHome = await roles.physicalHome().catch(() => null);
      out.resolvedKey = out.physHome ? R.projectKey({ cwd, home: out.physHome, on, meta }) : null;
      targetProjectKey = out.resolvedKey;
    }
    const planned = this.plannedRoleOps(targetProjectKey, roles.data, { strict: true });
    const hasNonDeleteProjectDraft = Boolean(
      (targetProjectKey && [...(this.projectDrafts.get(targetProjectKey)?.entries() ?? [])].some(([t, e]) => !this.defaultDrafts.has(t) && e !== null && (e.none || e.roles.length > 0)))
      || hasPending,
    );
    if (!targetProjectKey && hasNonDeleteProjectDraft) {
      const metaRoot = meta?.main || R.stripTrailingDotGit(meta?.repo) || meta?.root;
      if (out.physHome && (R.isHomePath(cwd, out.physHome) || R.isHomePath(metaRoot, out.physHome))) {
        throw Error(L("Home folder cannot have project-specific roles; check 'Default' instead.", "Для домашней папки нельзя задать роль только для проекта — отметь «По умолчанию»."));
      }
      throw Error(L("Could not determine project root for saving roles.", "Не удалось определить корень проекта для сохранения ролей."));
    }
    const ops = targetProjectKey ? [...planned.defaultOps, ...planned.projectOps] : preDefault.defaultOps;
    if (ops.length > 0) {
      if (this.closed) return null;
      const committed = await roles.commit(ops, cx);
      if (committed && typeof committed === "object") out.effectiveRoles = committed;
    }
    return out;
  }

  hasRoleChanges(key) {
    const bad = [...this.roleDraft.values()].some(d => Object.values(d?.models ?? {}).some(m => (m?.model && !R.isValidModel(m.model)) || (m?.effort && !R.isValidEffort(m.effort))));
    if (bad) return true;
    const { defaultOps, projectOps } = this.plannedRoleOps(key, roles.data, { strict: false });
    const ops = [...defaultOps, ...projectOps];
    return ops.length > 0 && R.serializeRoles(R.applyOperations(roles.data, ops)) !== R.serializeRoles(roles.data);
  }

  rolesEditable() {
    return !this.busy && !this.projectResolving && !this.rolesHome && this.loadedProjectKey != null
      && roles.loaded && !roles.disabled && !roles.readOnly;
  }

  saveRolesOnly(cx) {
    if (this.closed || !this.rolesEditable() || !this.hasRoleChanges(this.loadedProjectKey)) return;
    this.busy = true; this.error = ""; cx.notify();
    cx.spawn(async cx => {
      try {
        await (this.rolesReady ?? roles.refresh(cx));
        if (this.closed) return;
        const saved = await this.saveRoleDrafts(cx, { on: null, cwd: this.rolesCwd, meta: this.rolesMeta, projectKey: this.loadedProjectKey });
        if (!saved || this.closed) return;
        closeOverlay(props().overlay);
      } catch (e) { this.error = String(e?.message ?? e); }
      this.busy = false; cx.notify();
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
        const opened = tabFolder(cwd, meta.root);
        const savedRoles = await this.saveRoleDrafts(cx, { on, cwd, meta, agent });
        if (!savedRoles) return;
        let { effectiveRoles, physHome, resolvedKey } = savedRoles;
        if (this.closed) return;
        if (!on && !this.skillsDisabled()) {
          const skillChanges = this.getSkillChanges(folder);
          if (Object.keys(skillChanges).length > 0) {
            if (!physHome) physHome = await roles.physicalHome().catch(() => null);
            if (physHome && (R.isHomePath(cwd, physHome) || R.isHomePath(folder, physHome))) {
              throw Error(L("Home folder cannot have project-specific Claude Code skills.", "Для домашней папки нельзя сохранять скиллы проекта."));
            }
            if (this.closed) return;
            const corruptMsg = L(
              "Skill settings are corrupt — changes not saved",
              "Настройки скиллов повреждены — изменения не сохранены",
            );
            if (this.skillProjectRoot === folder && this.skillStatus === "corrupt") {
              throw Error(corruptMsg);
            }
            const writeRes = await this.saveProjectSkills(folder, skillChanges);
            if (!writeRes.ok) {
              if (writeRes.error === "corrupt") {
                if (this.skillProjectRoot === folder) {
                  this.skillRequest = (this.skillRequest ?? 0) + 1;
                  this.skillStatus = "corrupt";
                  this.skillError = L(
                    "Invalid .claude/settings.local.json — skills are shown as On and the file will not be overwritten.",
                    "Файл .claude/settings.local.json повреждён — скиллы показаны как «Вкл», файл не перезаписывается.",
                  );
                  this.skillSaved = S.emptyDict();
                }
                throw Error(corruptMsg);
              }
              throw Error(writeRes.message || L("Could not save Claude Code skills to .claude/settings.local.json.", "Не удалось сохранить скиллы Claude Code в .claude/settings.local.json."));
            }
            this.skillDrafts.delete(folder);
            if (writeRes.skillOverrides && typeof writeRes.skillOverrides === "object") {
              const saved = S.toSafeDict(writeRes.skillOverrides);
              this.skillSavedByRoot.set(folder, saved);
              if (this.skillProjectRoot === folder) {
                this.skillRequest = (this.skillRequest ?? 0) + 1;
                this.skillSaved = saved;
                this.skillStatus = "ready";
              }
            }
          }
        }
        let launchArgv = agent?.run;
        if (!on && agent && !roles.disabled) {
          const agentType = R.normalizeAgentType(agent) ?? agent.key;
          launchArgv = launchSpec(effectiveRoles, agentType, resolvedKey, agent.run);
        }
        if (this.closed) return;
        const cache = { ...(shared("projects.checkouts.v1") ?? {}), [pathKey(on, opened)]: { ...meta, cwd: opened } };
        setShared("projects.checkouts.v1", cache);
        // Resolve uncached roots too, so an existing project is never duplicated
        // just because its sidebar discovery hasn't completed yet.
        const candidates = [];
        for (const s of spaces().filter(s => (s.machine ?? null) === on)) {
          const root = workspace(s.id).cwd;
          const own = cache[pathKey(on, root)] ?? await inspectCheckout(exec, root, on);
          if (pathKey(on, tabFolder(root, own.root)) === pathKey(on, opened)) candidates.push(s);
        }
        if (this.closed) return;
        const existing = preferredSpace(candidates);
        if (existing) run("space.select", { id: existing.id });
        else run("space.new", { name: leaf(opened), folder: opened, machine: on ?? "", tab: agent?.name ?? L("Terminal", "Терминал"), ...(agent ? { argv: launchArgv } : {}) });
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
    const extra = this.rolesOnly && this.loadedProjectKey != null ? Object.keys(roles.data?.projects?.[this.loadedProjectKey] ?? {}) : [];
    for (const type of [...Object.keys(roles.data?.defaults ?? {}), ...extra]) {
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
    const inputState = this.roleInputs.get(`${type}:${role}`) ?? null;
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
          .child(inputState
            ? Input.new(inputState).flex_1().min_w(0).h_full().font_family(appearance().fonts.mono).text_size(11)
            : div().flex_1().min_w(0).h_full().font_family(appearance().fonts.mono).text_size(11)
              .when(Boolean(curModel), el => el.child(curModel))))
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

  skillRow(t, skill, domId, canEdit) {
    const state = this.displayedSkillState(skill.name);
    const hasDraft = Boolean(this.skillProjectRoot && this.skillDrafts.get(this.skillProjectRoot)?.has(skill.name));
    const activeBorder = state === "off"
      ? t.blocked
      : state === "user-invocable-only"
        ? (t.working ?? t.accent)
        : t.foreground;
    const scopeLabel = skill.scope === "project" ? L("proj", "проект") : L("user", "польз.");
    const tip = `${skill.name} (${skill.scope === "project" ? L("project skill", "скилл проекта") : L("user skill", "пользовательский скилл")}${skill.dir && skill.dir !== skill.name ? ` · ${skill.dir}` : ""})`;
    const segBtn = (val, label) => {
      const on = state === val;
      const color = val === "off" ? t.blocked : val === "user-invocable-only" ? (t.working ?? t.accent) : t.foreground;
      return div().id(`open-project-skill-${domId}-${val}`).h(22).px(6).flex_none().flex().items_center().rounded(radius(4))
        .border_1().border_color(on ? alpha(color, "90") : t.border)
        .bg(on ? alpha(color, "1c") : t.background)
        .text_size(10).text_color(on ? t.foreground : t.muted)
        .when(on, el => el.font_weight(appearance().weights.semibold))
        .when(canEdit, el => el.cursor_pointer().hover(s => s.bg(t.hover).border_color(t.input)).on_click((_e, cx) => this.setSkillDraft(skill.name, val, cx)))
        .when(!canEdit, el => el.opacity(0.5))
        .child(label);
    };
    return h_flex().id(`open-project-skill-${domId}`).min_w(0).min_h(28).px(8).py(3).gap(8).items_center().rounded(radius(5))
      .border_1().border_color(hasDraft || state === "off" || state === "user-invocable-only" ? alpha(activeBorder, "60") : t.border)
      .bg(t.surface)
      .child(h_flex().flex_1().min_w(0).gap(6).items_center().tooltip(tip)
        .child(div().min_w(0).truncate().text_size(fontSize("agents.secondary")).text_color(state === "off" ? t.dim : t.foreground).child(skill.name))
        .child(div().flex_none().font_family(mono()).text_size(9).text_color(t.dim).child(scopeLabel))
        .when(state === "name-only", el => el.child(div().flex_none().px(4).rounded(radius(3)).border_1().border_color(t.border).font_family(mono()).text_size(9).text_color(t.dim).child("name-only"))))
      .child(h_flex().flex_none().gap(3).items_center()
        .child(segBtn("on", L("On", "Вкл")))
        .child(segBtn("user-invocable-only", L("/name", "По /имени")))
        .child(segBtn("off", L("Off", "Выкл"))));
  }

  skillsSection(t, idle, working) {
    const canEditSkills = idle && !this.skillResolving && this.skillStatus === "ready" && Boolean(this.skillProjectRoot) && !this.skillsDisabled();
    const skillItems = this.skillItems ?? [];
    const seenIds = new Map();
    const rowDomId = (name, idx) => {
      const base = String(name).replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "") || String(idx);
      const count = seenIds.get(base) ?? 0;
      seenIds.set(base, count + 1);
      return count === 0 ? base : `${base}-${count}`;
    };
    const draftChanges = this.skillProjectRoot ? Object.keys(this.getSkillChanges(this.skillProjectRoot)).length : 0;
    const right = this.skillStatus === "corrupt"
      ? div().font_family(mono()).text_size(10).text_color(t.blocked).child(L("CORRUPT JSON", "БИТЫЙ JSON"))
      : (this.skillStatus === "error" || this.skillStatus === "unavailable")
        ? div().font_family(mono()).text_size(10).text_color(t.blocked).child(L("READ-ONLY", "ТОЛЬКО ЧТЕНИЕ"))
        : this.skillStatus === "loading"
          ? working(L("loading", "загружаю"))
          : skillItems.length > 0
            ? div().font_family(mono()).text_size(10).text_color(t.dim).child(draftChanges > 0 ? L(`${skillItems.length} · ${draftChanges} edited`, `${skillItems.length} · изм.: ${draftChanges}`) : String(skillItems.length))
            : null;
    const header = h_flex().h(18).flex_none().gap(8).items_center().font_family(mono()).text_size(fontSize("agents.meta"))
      .child(div().font_weight(appearance().weights.semibold).text_color(t.foreground).child(L("CLAUDE SKILLS", "СКИЛЛЫ CLAUDE")))
      .child(div().flex_1().h(1).bg(t.border))
      .when(right != null, el => el.child(right));
    const body = v_flex().id("open-project-skills").gap(4)
      .when(Boolean(this.skillError), el => el.child(div().id("open-project-skills-error").px(8).py(5).rounded(radius(6)).border_1().border_color(alpha(t.blocked, "50")).bg(alpha(t.blocked, "14")).text_size(11).text_color(t.blocked).child(this.skillError)))
      .when(this.skillStatus === "home", el => el.child(div().px(4).text_size(11).text_color(t.dim).child(L("Choose a project folder to configure Claude Code skills.", "Выбери папку проекта, чтобы настроить скиллы Claude Code."))))
      .when(this.skillStatus === "loading" && skillItems.length === 0, el => el.child(div().px(4).text_size(11).text_color(t.dim).child(L("Loading skills…", "Загружаю скиллы…"))))
      .when(skillItems.length > 0, el => el.child(v_flex().id("open-project-skills-list").max_h(190).min_h(0).gap(3).overflow_y_scrollbar()
        .children(skillItems.map((skill, idx) => this.skillRow(t, skill, rowDomId(skill.name, idx), canEditSkills)))))
      .when(this.skillStatus === "ready" && skillItems.length === 0, el => el.child(div().px(4).text_size(11).text_color(t.dim).child(L("No Claude Code skills found (~/.claude/skills, .claude/skills).", "Скиллы Claude Code не найдены (~/.claude/skills, .claude/skills)."))));
    return { header, body };
  }

  rolesSection(t, items, canEdit) {
    const rolesNotice = roles.errorMessage || roles.rulesError;
    return v_flex().id("open-project-roles").gap(5)
      .when(Boolean(rolesNotice), el => el.child(div().px(8).py(5).rounded(radius(6)).border_1().border_color(alpha(t.blocked, "50")).bg(alpha(t.blocked, "14")).text_size(11).text_color(t.blocked).child(rolesNotice)))
      .when(!roles.loaded && !roles.disabled, el => el.child(div().px(4).text_size(11).text_color(t.dim).child(L("Loading roles…", "Загружаю роли…"))))
      .when(items.length > 0, el => el.children(items.map(entry => this.roleRow(t, entry, canEdit))))
      .when(items.length === 0, el => el.child(div().px(4).text_size(11).text_color(t.dim)
        .child(this.loading ? L("Loading agents…", "Загружаю агентов…") : L("No installed agents found.", "Установленные агенты не найдены."))));
  }

  renderRolesOnly(t, p) {
    const idle = !this.busy;
    const canEdit = this.rolesEditable();
    const canSave = canEdit && this.hasRoleChanges(this.loadedProjectKey);
    return v_flex().id("project-roles").track_focus(this.handle).size_full().min_h(0).bg(t.popover).text_color(t.foreground)
      .on_key_down((e, cx) => { if (e.key === "escape" && idle) { closeOverlay(p.overlay); cx.stop_propagation(); } })
      .child(h_flex().h(46).flex_none().px(20).items_center().border_b(1).border_color(t.border)
        .child(glitchy(() => div().font_family(mono()).text_size(fontSize("files.body")).font_weight(appearance().weights.semibold), `${L("ROLES", "РОЛИ")} · ${this.rolesName}`, t, { at: 30, length: 200 }))
        .child(div().flex_1())
        .child(div().id("project-esc").cursor_pointer().on_click(() => { if (idle) closeOverlay(p.overlay); }).child(kbd(t, "Esc"))))
      .child(v_flex().id("project-roles-body").flex_1().min_h(0).px(20).pt(16).pb(16).gap(10).overflow_y_scrollbar()
        .when(this.rolesHome, el => el.child(div().id("project-roles-home").px(4).text_size(11).text_color(t.dim)
          .child(L("The home folder has no project roles. Set default roles in OPEN PROJECT.", "У домашней папки нет ролей проекта. Роли по умолчанию задаются в окне «Открыть проект»."))))
        .when(!this.rolesHome, el => el.child(this.rolesSection(t, this.roleEntries(), canEdit)))
        .child(div().id("project-roles-hint").text_size(11).text_color(t.dim)
          .child(L("Already running agents take the new role at their next task; a model applies at the next start.", "Уже запущенные агенты возьмут новую роль со следующей задачи, модель — при следующем запуске.")))
        .when(Boolean(this.error), el => el.child(h_flex().id("project-roles-error").gap(8).px(10).py(7).items_center().rounded(radius(6)).bg(alpha(t.blocked, "18")).border_1().border_color(alpha(t.blocked, "50"))
          .child(div().size(6).flex_none().bg(t.blocked)).child(div().flex_1().min_w(0).text_size(12).text_color(t.blocked).child(this.error))))
        .child(h_flex().justify_end().child(h_flex().id("project-roles-save").h(38).px(14).gap(7).flex_none().items_center().rounded(radius(6))
          .bg(canSave ? t.solid : t.raised).text_color(canSave ? t.solid_foreground : t.dim)
          .text_size(fontSize("agents.secondary")).font_weight(appearance().weights.semibold)
          .when(canSave, el => el.cursor_pointer().hover(s => s.opacity(0.88)).on_click((_e, cx) => this.saveRolesOnly(cx)))
          .child(this.busy ? L("Saving…", "Сохраняю…") : L("Save", "Сохранить")))));
  }

  render() {
    const t = safeTheme(theme()), p = props();
    if (this.rolesOnly) return this.renderRolesOnly(t, p);
    const idle = !this.busy && !this.picking;
    const choices = [{ name: null, layout: "ready" }, ...machines().filter(m => m.name)];
    const agent = this.agents.find(a => a.key === this.choice);
    const sessionName = agent?.name ?? L("Terminal", "Терминал");
    const sessionPreview = this.previewSessionSpec(agent, sessionName);
    const working = text => div().font_family(mono()).text_size(10).text_color(t.dim).frames([`${text}`, `${text}.`, `${text}..`, `${text}...`], 280);
    const canOpen = idle && Boolean(this.path.trim()) && (!this.loading || this.choice === "terminal");

    const local = !this.on;
    const roleItems = local ? this.roleEntries() : [];
    const canEditRoles = idle && roles.loaded && !roles.disabled && !roles.readOnly;
    const rolesSection = this.rolesSection(t, roleItems, canEditRoles);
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
          .child(this.busy ? L("Starting…", "Запускаю…") : L("Start project", "Начать проект"))
          .child(svg(px("go")).size(15).flex_none())))
      .when(local && Boolean(sessionPreview.model), el => el.child(h_flex().id("open-project-session-preview").min_w(0).w_full().items_center().text_size(11).text_color(t.dim)
        .tooltip(sessionPreview.label)
        .child(div().flex_1().min_w(0).truncate().child(L(`Opens with: ${sessionPreview.label}`, `Откроется с: ${sessionPreview.label}`)))))
      .child(div().min_w(0).text_size(11).text_color(t.dim).child(local
        ? (sessionPreview.model
          ? L("Home folder by default; an open project is selected, not duplicated.", "По умолчанию домашняя папка; уже открытый проект выберется, а не продублируется.")
          : L(`Home folder by default. Opens with ${sessionName}; an open project is selected, not duplicated.`, `По умолчанию домашняя папка. Откроется с: ${sessionName}; уже открытый проект выберется, а не продублируется.`))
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
        .when(local, el => {
          const skills = this.skillsSection(t, idle, working);
          return el.child(div().h(6).flex_none())
            .child(stepLabel(t, "03", L("ROLES", "РОЛИ"), roles.error ? div().font_family(mono()).text_size(10).text_color(t.blocked).child(L("READ-ONLY", "ТОЛЬКО ЧТЕНИЕ")) : null))
            .child(rolesSection)
            .child(div().h(4).flex_none())
            .child(skills.header)
            .child(skills.body);
        })
        .child(div().h(6).flex_none())
        .child(stepLabel(t, "04", this.on ? L("FOLDER ON THE SERVER", "ПАПКА НА СЕРВЕРЕ") : L("FOLDER", "ПАПКА")))
        .child(folder)
        .when(Boolean(this.error), el => el.child(h_flex().gap(8).px(10).py(7).items_center().rounded(radius(6)).bg(alpha(t.blocked, "18")).border_1().border_color(alpha(t.blocked, "50"))
          .child(div().size(6).flex_none().bg(t.blocked)).child(div().flex_1().min_w(0).text_size(12).text_color(t.blocked).child(this.error)))));
  }
}
