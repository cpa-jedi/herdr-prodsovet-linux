// SPDX-License-Identifier: Apache-2.0
// Pure model for agent roles (defaults + per-project overrides), key resolution,
// operation-queued CAS conflict replay, and roles-rules.md generation.
// No `herdr` import: roles.js wires IO/UI and tests drive these functions directly.

export const VERSION = 2;
export const MAX_BYTES = 900 * 1024;
export const ROLES = ["orchestrator", "helper", "reviewer"];
export const PROJECT_STATES = [undefined, "orchestrator", "helper", "reviewer", null];
export const MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 ._:/()+-]{0,99}$/;
export const EFFORT_PATTERN = /^[a-z]{1,12}$/;

const utf8Encoder = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;
export function byteLength(s) {
  if (utf8Encoder) return utf8Encoder.encode(s).length;
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const c2 = s.charCodeAt(i + 1);
      if (c2 >= 0xdc00 && c2 <= 0xdfff) { n += 4; i++; continue; }
      n += 3;
    } else n += 3;
  }
  return n;
}

const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = v => typeof v === "string";
export const isValidModel = v => isStr(v) && MODEL_PATTERN.test(v);
export const isValidEffort = v => isStr(v) && EFFORT_PATTERN.test(v);

// Windows path rules match mods/prodsovet/filesystem.js and project-model.js.
const WINDOWS_PATH = /^(?:[A-Za-z]:(?:[\\/]|$)|[\\/]{2}[^\\/]+[\\/][^\\/]+)/;
export const isWindowsPath = p => isStr(p) && WINDOWS_PATH.test(p);
export const isAbsolutePath = p => isStr(p) && (p.startsWith("/") || isWindowsPath(p));
const windowsRoot = p => /^(?:[A-Za-z]:|\\\\[^\\]+\\[^\\]+)/.exec(p)[0] + "\\";

export function nativePath(p) {
  if (!isWindowsPath(p)) return p;
  let s = p.replace(/\//g, "\\").replace(/^[a-z]:/, d => d.toUpperCase());
  s = s.slice(0, 2) + s.slice(2).replace(/\\{2,}/g, "\\");
  const root = windowsRoot(s);
  return s.length <= root.length ? root : s.replace(/\\+$/, "");
}

export function normalizePath(p) {
  if (!isStr(p) || !p.trim()) return null;
  if (isWindowsPath(p)) return nativePath(p).toLowerCase();
  const collapsed = p.replace(/\/{2,}/g, "/");
  return collapsed.length > 1 ? collapsed.replace(/\/+$/, "") : collapsed;
}

export function stripTrailingDotGit(repoPath) {
  if (!isStr(repoPath) || !repoPath.trim()) return null;
  if (isWindowsPath(repoPath)) {
    const n = nativePath(repoPath);
    return n.toLowerCase().endsWith("\\.git") ? n.slice(0, -5) : n;
  }
  const n = repoPath.replace(/\/{2,}/g, "/").replace(/\/+$/, "") || "/";
  return n.endsWith("/.git") ? (n.slice(0, -5) || "/") : n;
}

export function isHomePath(cwd, home) {
  const a = normalizePath(cwd), b = normalizePath(home);
  return Boolean(a && b && a === b);
}

// Single shared project-key calculation for both SESSIONS cards and OPEN PROJECT.
// Returns null for remote machines, HOME (before and after Git), unknown home/cwd,
// relative paths, or unverified/unavailable/inferred metadata.
export function projectKey({ cwd, home = null, on = null, meta = null } = {}) {
  if (on != null && on !== "") return null;
  if (!isAbsolutePath(cwd) || !isAbsolutePath(home)) return null;
  if (isHomePath(cwd, home)) return null;
  if (!isObj(meta) || meta.unavailable || meta.inferred) return null;
  let raw = null;
  if (isStr(meta.main) && meta.main.trim()) raw = meta.main;
  else if (isStr(meta.repo) && meta.repo.trim()) raw = stripTrailingDotGit(meta.repo);
  else if (isStr(meta.root) && meta.root.trim()) raw = meta.root;
  else if (meta.kind === "folder") raw = isStr(meta.cwd) && meta.cwd.trim() ? meta.cwd : cwd;
  else return null;
  if (!isAbsolutePath(raw)) return null;
  const key = normalizePath(raw);
  if (!key) return null;
  if (isHomePath(key, home)) return null;
  return key;
}

const AGENT_ALIASES = new Map([
  ["claude", "claude"],
  ["claude-code", "claude"],
  ["claude_code", "claude"],
  ["agy", "agy"],
  ["antigravity", "agy"],
  ["antigravity-cli", "agy"],
  ["hermes", "hermes"],
  ["hermes-agent", "hermes"],
  ["codex", "codex"],
  ["codex-cli", "codex"],
  ["gemini", "gemini"],
  ["gemini-cli", "gemini"],
  ["pi", "pi"],
  ["pi-coding-agent", "pi"],
]);
const GENERIC_KEYS = new Set(["", "agent", "program", "shell", "terminal", "unknown"]);
const SAFE_AGENT_KEY = /^[a-z0-9][a-z0-9._-]{0,63}$/;

// Specific program keys win; generic keys ("agent", "program", "shell") fall back to OSC 7501 `app`.
export function normalizeAgentType(programOrAgent, app = null) {
  let rawKey = null, rawApp = app;
  if (isObj(programOrAgent)) {
    rawKey = programOrAgent.program?.key ?? programOrAgent.key ?? null;
    if (rawApp == null) rawApp = programOrAgent.app ?? null;
  } else {
    rawKey = programOrAgent;
  }
  const k = isStr(rawKey) ? rawKey.trim().toLowerCase() : "";
  if (k && !GENERIC_KEYS.has(k)) {
    return AGENT_ALIASES.get(k) ?? (SAFE_AGENT_KEY.test(k) ? k : null);
  }
  const a = isStr(rawApp) ? rawApp.trim().toLowerCase() : "";
  if (a && !GENERIC_KEYS.has(a)) {
    return AGENT_ALIASES.get(a) ?? (SAFE_AGENT_KEY.test(a) ? a : null);
  }
  return null;
}

export function emptyRoles() {
  return { version: VERSION, defaults: {}, projects: {} };
}

// One normalization path shared by parse, serialize, resolve and applyOperations.
// Returns the canonical string/object/null/undefined value or an error code.
function normalizeEntry(value, { allowNull = true } = {}) {
  if (value === null) return allowNull ? { ok: true, value: null } : { ok: false, error: "invalid-role" };
  if (isStr(value)) return ROLES.includes(value) ? { ok: true, value } : { ok: false, error: "invalid-role" };
  if (!isObj(value) || !Array.isArray(value.roles)) return { ok: false, error: "invalid-role" };
  const present = new Set();
  for (const role of value.roles) {
    if (!ROLES.includes(role)) return { ok: false, error: "invalid-role" };
    present.add(role);
  }
  const roles = ROLES.filter(role => present.has(role));
  if (roles.length === 0) return { ok: true, value: undefined };
  if (value.models !== undefined && value.models !== null && !isObj(value.models)) return { ok: false, error: "invalid-role" };
  const rawModels = isObj(value.models) ? value.models : {};
  const models = {};
  for (const role of roles) {
    if (!Object.hasOwn(rawModels, role)) continue;
    const raw = rawModels[role];
    if (!isObj(raw)) return { ok: false, error: "invalid-model" };
    const clean = {};
    for (const field of ["model", "effort"]) {
      const v = raw[field];
      if (v === undefined || v === null || v === "") continue;
      if (field === "model") {
        if (!isValidModel(v)) return { ok: false, error: "invalid-model" };
      } else if (!isValidEffort(v)) {
        return { ok: false, error: "invalid-effort" };
      }
      clean[field] = v;
    }
    if (Object.keys(clean).length > 0) models[role] = clean;
  }
  if (roles.length === 1 && Object.keys(models).length === 0) return { ok: true, value: roles[0] };
  return { ok: true, value: Object.keys(models).length > 0 ? { roles, models } : { roles } };
}

export function entryRoles(value) {
  if (isStr(value)) return ROLES.includes(value) ? [value] : [];
  if (!isObj(value) || !Array.isArray(value.roles)) return [];
  const present = new Set(value.roles.filter(role => ROLES.includes(role)));
  return ROLES.filter(role => present.has(role));
}

export function entryModels(value) {
  if (!isObj(value) || !isObj(value.models)) return {};
  const out = {};
  for (const role of entryRoles(value)) {
    const raw = value.models[role];
    if (!isObj(raw)) continue;
    const clean = {};
    if (isValidModel(raw.model)) clean.model = raw.model;
    if (isValidEffort(raw.effort)) clean.effort = raw.effort;
    if (Object.keys(clean).length > 0) out[role] = clean;
  }
  return out;
}

export function primaryRole(roles) {
  const list = Array.isArray(roles) ? roles : entryRoles(roles);
  for (const role of ROLES) if (list.includes(role)) return role;
  return null;
}

export function makeEntry(roles, models) {
  const norm = normalizeEntry({ roles: Array.isArray(roles) ? roles : [], models: models ?? {} }, { allowNull: false });
  if (!norm.ok) throw new Error(`Invalid role entry: ${norm.error}`);
  return norm.value;
}

export function parseRoles(text) {
  if (text === null) return { status: "empty", data: emptyRoles() };
  if (!isStr(text) || !text.trim()) return { status: "corrupt", error: "invalid-json" };
  let raw;
  try { raw = JSON.parse(text); } catch { return { status: "corrupt", error: "invalid-json" }; }
  if (!isObj(raw)) return { status: "corrupt", error: "invalid-shape" };
  if (!Number.isInteger(raw.version) || raw.version < 1) return { status: "corrupt", error: "invalid-version" };
  if (raw.version > VERSION) return { status: "newer", version: raw.version };

  const out = emptyRoles();
  if (raw.defaults !== undefined) {
    if (!isObj(raw.defaults)) return { status: "corrupt", error: "invalid-defaults" };
    const seenDefaults = new Set();
    for (const [k, v] of Object.entries(raw.defaults)) {
      const type = normalizeAgentType(k);
      if (!type) return { status: "corrupt", error: "invalid-role" };
      if (seenDefaults.has(type)) return { status: "corrupt", error: "duplicate-agent-key" };
      const norm = normalizeEntry(v, { allowNull: false });
      if (!norm.ok) return { status: "corrupt", error: norm.error };
      seenDefaults.add(type);
      if (norm.value !== undefined) out.defaults[type] = norm.value;
    }
  }
  if (raw.projects !== undefined) {
    if (!isObj(raw.projects)) return { status: "corrupt", error: "invalid-projects" };
    const seenProjects = new Set();
    for (const [rawProjKey, entry] of Object.entries(raw.projects)) {
      if (!isAbsolutePath(rawProjKey)) return { status: "corrupt", error: "invalid-project-key" };
      const pk = normalizePath(rawProjKey);
      if (!pk || !isObj(entry)) return { status: "corrupt", error: "invalid-project-entry" };
      if (seenProjects.has(pk)) return { status: "corrupt", error: "duplicate-project-key" };
      seenProjects.add(pk);
      const clean = {};
      const seenAgents = new Set();
      for (const [k, v] of Object.entries(entry)) {
        const type = normalizeAgentType(k);
        if (!type) return { status: "corrupt", error: "invalid-role" };
        if (seenAgents.has(type)) return { status: "corrupt", error: "duplicate-agent-key" };
        const norm = normalizeEntry(v, { allowNull: true });
        if (!norm.ok) return { status: "corrupt", error: norm.error };
        seenAgents.add(type);
        if (norm.value !== undefined) clean[type] = norm.value;
      }
      if (Object.keys(clean).length > 0) out.projects[pk] = clean;
    }
  }
  return { status: "ok", data: out };
}

export function serializeRoles(data) {
  const defaults = {};
  for (const k of Object.keys(data?.defaults ?? {}).sort()) {
    const norm = normalizeEntry(data.defaults[k], { allowNull: false });
    if (norm.ok && norm.value !== undefined) defaults[k] = norm.value;
  }
  const projects = {};
  for (const pk of Object.keys(data?.projects ?? {}).sort()) {
    const entry = data.projects[pk];
    if (!isObj(entry)) continue;
    const clean = {};
    for (const k of Object.keys(entry).sort()) {
      const norm = normalizeEntry(entry[k], { allowNull: true });
      if (norm.ok && norm.value !== undefined) clean[k] = norm.value;
    }
    if (Object.keys(clean).length > 0) projects[pk] = clean;
  }
  return JSON.stringify({ version: VERSION, defaults, projects }, null, 2) + "\n";
}

// Resolve effective roles and models for `(agentType, projKey)`.
// Project key has 3 states: absent (undefined -> inherit default), role entry, or explicit null (no role).
export function resolveRole(data, agentType, projKey = null) {
  const type = normalizeAgentType(agentType);
  if (!type) return { type: null, role: null, roles: [], models: {}, source: "none", projectState: undefined, defaultRole: null };
  const defaults = isObj(data?.defaults) ? data.defaults : null;
  const rawDef = defaults && Object.hasOwn(defaults, type) ? defaults[type] : undefined;
  const defNorm = rawDef === undefined ? null : normalizeEntry(rawDef, { allowNull: false });
  const defVal = defNorm?.ok ? defNorm.value : undefined;
  const defaultRoles = entryRoles(defVal);
  const defaultRole = primaryRole(defaultRoles);
  const pk = projKey ? normalizePath(projKey) : null;
  const projects = isObj(data?.projects) ? data.projects : null;
  const proj = pk && projects && Object.hasOwn(projects, pk) ? projects[pk] : null;
  if (isObj(proj) && Object.hasOwn(proj, type)) {
    const val = proj[type];
    if (val === null) return { type, role: null, roles: [], models: {}, source: "project", projectState: null, defaultRole };
    const norm = normalizeEntry(val, { allowNull: true });
    if (norm.ok && norm.value !== undefined && norm.value !== null) {
      const roles = entryRoles(norm.value);
      if (roles.length > 0) {
        return { type, role: primaryRole(roles), roles, models: entryModels(norm.value), source: "project", projectState: norm.value, defaultRole };
      }
    }
  }
  if (defaultRole) return { type, role: defaultRole, roles: defaultRoles, models: entryModels(defVal), source: "default", projectState: undefined, defaultRole };
  return { type, role: null, roles: [], models: {}, source: "none", projectState: undefined, defaultRole: null };
}

// Cycle on card click: inherit default (undefined) -> orchestrator -> helper -> reviewer -> none (null) -> inherit default.
// Multi-role project entries are not cycled ("multi"); single-role entries carry their model to the new role.
export function nextProjectState(currentState) {
  if (currentState === undefined) return "orchestrator";
  if (currentState === null) return undefined;
  const roles = entryRoles(currentState);
  if (roles.length > 1) return "multi";
  const role = roles[0] ?? (ROLES.includes(currentState) ? currentState : null);
  if (!role) return undefined;
  const nextRole = role === "orchestrator" ? "helper" : role === "helper" ? "reviewer" : null;
  if (nextRole === null) return null;
  if (isObj(currentState)) {
    const models = entryModels(currentState);
    const carried = models[role] ? { [nextRole]: models[role] } : {};
    return makeEntry([nextRole], carried);
  }
  return nextRole;
}

function opKey(op) {
  if (op.scope === "default") return `d\u0000${normalizeAgentType(op.agentType)}`;
  return `p\u0000${normalizePath(op.projectKey)}\u0000${normalizeAgentType(op.agentType)}`;
}

export function coalesceOperations(ops) {
  const byKey = new Map();
  for (const op of ops ?? []) {
    const key = opKey(op);
    if (byKey.has(key)) byKey.delete(key);
    byKey.set(key, op);
  }
  return [...byKey.values()];
}

// Apply key-level operations on top of a parsed roles object (used on initial write and CAS replay).
export function applyOperations(baseData, ops) {
  const out = emptyRoles();
  for (const [k, v] of Object.entries(baseData?.defaults ?? {})) {
    const norm = normalizeEntry(v, { allowNull: false });
    if (norm.ok && norm.value !== undefined) out.defaults[k] = norm.value;
  }
  for (const [pk, entry] of Object.entries(baseData?.projects ?? {})) {
    if (!isObj(entry)) continue;
    const clean = {};
    for (const [k, v] of Object.entries(entry)) {
      const norm = normalizeEntry(v, { allowNull: true });
      if (norm.ok && norm.value !== undefined) clean[k] = norm.value;
    }
    if (Object.keys(clean).length > 0) out.projects[pk] = clean;
  }
  for (const op of ops ?? []) {
    const type = normalizeAgentType(op.agentType);
    if (!type) throw new Error("Invalid agent type in role operation");
    if (op.scope === "default") {
      if (op.value === undefined || op.value === null) {
        delete out.defaults[type];
      } else {
        const norm = normalizeEntry(op.value, { allowNull: false });
        if (!norm.ok) throw new Error(`Invalid role value (${norm.error})`);
        if (norm.value === undefined) delete out.defaults[type];
        else out.defaults[type] = norm.value;
      }
    } else if (op.scope === "project") {
      const pk = normalizePath(op.projectKey);
      if (!pk) throw new Error("Invalid project key in role operation");
      if (op.value === undefined) {
        if (out.projects[pk]) {
          delete out.projects[pk][type];
          if (Object.keys(out.projects[pk]).length === 0) delete out.projects[pk];
        }
      } else {
        const norm = normalizeEntry(op.value, { allowNull: true });
        if (!norm.ok) throw new Error(`Invalid role value (${norm.error})`);
        if (norm.value === undefined) {
          if (out.projects[pk]) {
            delete out.projects[pk][type];
            if (Object.keys(out.projects[pk]).length === 0) delete out.projects[pk];
          }
        } else {
          out.projects[pk] ??= {};
          out.projects[pk][type] = norm.value;
        }
      }
    } else {
      throw new Error(`Unknown operation scope: ${op.scope}`);
    }
  }
  return out;
}

export function renderRulesMarkdown({ dataDir = "~/.config/herdr-app/data/prodsovet" } = {}) {
  const cleanDir = String(dataDir || "~/.config/herdr-app/data/prodsovet").replace(/[/\\]+$/, "");
  const sep = isWindowsPath(cleanDir) ? "\\" : "/";
  const rolesFile = `${cleanDir}${sep}roles.json`;
  const rulesFile = `${cleanDir}${sep}roles-rules.md`;
  const dataSuffix = `${sep}data${sep}prodsovet`;
  const hasDataSuffix = isWindowsPath(cleanDir)
    ? cleanDir.toLowerCase().endsWith(dataSuffix)
    : cleanDir.endsWith(dataSuffix);
  const teamDir = hasDataSuffix && cleanDir.length > dataSuffix.length
    ? `${cleanDir.slice(0, -dataSuffix.length)}${sep}mods${sep}prodsovet${sep}team`
    : "~/.config/herdr-app/mods/prodsovet/team";
  const teamSep = isWindowsPath(teamDir) ? "\\" : "/";
  const approveScript = `${teamDir}${teamSep}hc-approve.py`;
  const limitsScript = `${teamDir}${teamSep}agent-limits.py`;
  const backlogScript = `${teamDir}${teamSep}backlog.py`;
  const afkScript = `${teamDir}${teamSep}afk.py`;
  return [
    "# Роли агентов в Herdr",
    "",
    `Источники: \`${rolesFile}\` (по умолчанию \`~/.config/herdr-app/data/prodsovet/roles.json\`, учитывая \`$HERDR_APP_HOME\`) и этот файл \`${rulesFile}\`.`,
    "",
    "Обязательно: **перечитай roles.json и этот файл перед каждой новой задачей**. Если роль изменилась посреди текущей задачи, текущая задача сохраняет уже прочитанную роль, а новая роль вступает в силу со следующей задачи.",
    "",
    "## Как определить свою роль",
    "",
    "1. **Тип агента**: используй канонический ключ своей среды (`claude`, `agy`, `hermes`, `codex`, `gemini` или другой ключ программы).",
    "2. **Стартовая папка терминала**:",
    "   - если задан `$HC_TERMINAL_ID`, возьми `.cwd` из `hc get \"$HC_TERMINAL_ID\" --json` (иначе `pwd -P`);",
    "   - приведи путь к физическому пути (разрешив symlink, например `pwd -P`).",
    "3. **Домашняя папка `~` (HOME) до поиска Git**: сравни физический `CWD` с физическим `HOME`. Если физический `HOME` определить не удалось или они совпадают, ключ проекта не вычисляется — действуют только `defaults`.",
    "4. **Ключ проекта (`projectRoot`)** (та же последовательность команд, что и в интерфейсе мода):",
    "   - выполни `git -C \"$CWD\" rev-parse --path-format=absolute --show-toplevel` и `git -C \"$CWD\" rev-parse --path-format=absolute --git-common-dir` (подавляя/сохраняя stderr для проверки);",
    "   - если обе команды завершились с кодом 0, или `--git-common-dir` завершился с кодом 0 и `git -C \"$CWD\" rev-parse --is-bare-repository` вернул `true` (bare-репозиторий): возьми вывод `--git-common-dir`; если он оканчивается на `/.git` (на Windows `\\.git`), отбрось `/.git`, иначе оставь `--git-common-dir` (единый ключ для основного checkout, связанного worktree, отдельного `--git-dir` и bare-репозитория). **После вычисления проверь повторно**: если полученный `projectRoot` совпал с физическим `HOME` (например, подпапка в репозитории dotfiles в `~`), проектную запись не читай — используй только `defaults`;",
    "   - если команды вернули ошибку с явным ответом «не Git» (`not a git repository` / `не найден git репозиторий` / `не является репозиторием git`): это подтверждённая папка вне Git — используй физический `$CWD` как `projectRoot`;",
    "   - при любой другой ошибке Git (недоступная папка, ошибка запуска `git`): не угадывай ключ проекта — проектное переопределение не применяй.",
    "   - На Windows нормализуй разделители к `\\` и приведи путь к нижнему регистру.",
    "5. **Примеры вычисления ключа**:",
    "   - *Symlink*: `/tmp/link-to-app` -> физический `/work/app` -> ключ `/work/app`.",
    "   - *Связанный worktree*: `/work/app-wt` (`--git-common-dir` = `/work/app/.git`) -> отрезаем `/.git` -> ключ `/work/app` (единый с основным checkout).",
    "   - *Отдельный git-dir / bare-репозиторий*: `/work/app`, его worktree `/work/app-wt` и bare `/var/git/app.git` имеют `--git-common-dir` = `/var/git/app.git` -> суффикса `/.git` нет -> ключ `/var/git/app.git`.",
    "6. **Порядок поиска в `roles.json`**:",
    "   - если ключ проекта определён, проверь `projects[projectRoot][agentType]`: значение `\"orchestrator\"`, `\"helper\"` или `\"reviewer\"` задаёт роль; значение `null` явно отключает роль в этом проекте (поиск останавливается, `defaults` не применяются);",
    "   - если ключа в `projects[projectRoot]` нет (или это `HOME` / ключ неизвестен), проверь `defaults[agentType]`;",
    "   - если записи нет нигде — роль не назначена (работай как обычно без ограничений роли).",
    "7. **Формат значения агента** (`projects[projectRoot][agentType]` и `defaults[agentType]`): строка роли (`\"orchestrator\"`, `\"helper\"`, `\"reviewer\"`), `null` (только в `projects` — явно без роли) или объект `{ \"roles\": [...], \"models\": { \"<роль>\": { \"model\": \"...\", \"effort\": \"...\" } } }`. Пример: в проекте Claude — оркестратор на Opus и помощник-кодер на Sonnet 5.6, Pi — помощник на DeepSeek: `\"claude\": { \"roles\": [\"orchestrator\", \"helper\"], \"models\": { \"orchestrator\": { \"model\": \"claude-opus-5-6\", \"effort\": \"high\" }, \"helper\": { \"model\": \"claude-sonnet-5-6\", \"effort\": \"medium\" } } }` и `\"pi\": { \"roles\": [\"helper\"], \"models\": { \"helper\": { \"model\": \"deepseek/deepseek-v4.1-flash-1214\" } } }`.",
    "8. **Если ролей несколько**:",
    "   - сессия, которую открыл пользователь (задача пришла не от ведущего), берёт `orchestrator`, если он есть в списке, иначе первую по порядку `orchestrator, helper, reviewer`;",
    "   - сессия, запущенная ведущим с задачей (`<hc from=...>` или файл задачи в handoff), берёт роль, названную в файле задачи; она должна быть в списке, иначе `BLOCKED`. Если в задаче роль не названа — `helper`, если он есть в списке, иначе `reviewer`.",
    "",
    "## Правила ролей",
    "",
    "### Оркестратор (`orchestrator`)",
    "- Обсуждает задачу с пользователем, составляет план и файлы задач, раздаёт задачи помощникам и ревьюерам через `hc` (см. `hc --skill`) и принимает результаты (читает отчёт, вердикт и `git diff`).",
    "- В каждом файле задачи пиши роль исполнителя (`helper` или `reviewer`). Запуская помощника или ревьюера, бери модель и уровень из `models[<роль>]` этого агента и передавай флагами (параметры `hc run` — до команды агента):",
    "",
    "| Агент | Флаги |",
    "| --- | --- |",
    "| `claude` | `--model M --effort E` |",
    "| `codex` | `-m M -c model_reasoning_effort=\"E\"`; вместо `codex` пиши `\"$(command -v codex)\" --no-daemon` (имя занято шаблоном `hc`) |",
    "| `agy` | `--model M --effort E` |",
    "| `pi` | `--model M --thinking E` |",
    "| `hermes` | `-m M` (уровень не передаётся) |",
    "",
    "- Если модели нет — запускай без флагов (модель агента по умолчанию).",
    "- **Не правит файлы проекта сам**, не запускает проверки/тесты, не делает уборку и не сливает ветки — это делают помощники и ревьюеры.",
    "- **Одобряет рутинные запросы разрешений у помощников и ревьюеров сам**, если действие остаётся внутри проекта, его worktree, папки handoff или временной папки и является одним из следующих: чтение файлов (кроме секретов), запись или удаление файлов в этих папках, запуск тестов/линтеров/сборок/локальных dev-серверов, команды `git` без `push`, команды `hc`, read-only веб-запросы.",
    "- **Спрашивает пользователя**, если требуется: `sudo`, системные пакеты или службы, любые действия в `/etc`, `/usr`, `/boot`, `/opt`; удаление или перезапись вне указанных папок; остановка или перенастройка программ, которые команда не запускала; чтение или отправка секретов (`.env`, `auth.json`, токены, ключи); `git push`, слияние в основную ветку, публикация, запись во внешние сервисы или платные API; глобальная установка пакетов. При любых сомнениях — спрашивает пользователя.",
    "- Также обращается к пользователю при противоречивых требованиях, принципиальных решениях (архитектура, масштаб/границы задачи, деньги, необратимые изменения) и передаёт пользователю итоговый отчёт.",
    "- Каждому, кто правит файлы проекта, выдаёт отдельный `git worktree` и ветку, без исключений; двое никогда не правят одну рабочую копию. Основную рабочую копию проекта трогают только задачи на слияние и установку, с согласия пользователя.",
    "- Ревьюеру открывает новую сессию (новый терминал) на **каждый раунд** ревью. Задача на раунд со 2-го содержит только: диапазон коммитов исправлений, список обязательных исправлений прошлого раунда (с файлами и строками) и путь к отчёту прошлого раунда. Длинная сессия перечитывает весь накопленный контекст на каждом шаге, её стоимость растёт быстрее числа шагов.",
    "- В задаче на 1-й раунд ревью указывает диапазон коммитов, список изменённых файлов и критерии приёмки. Ревьюеру не давать большие файлы целиком (историю ревью, логи, сборки): только `git diff` диапазона задачи и названные файлы; отчёт прошлого раунда — только раздел обязательных исправлений. Исследование (спецификация, разбор документации, обзор кода) — отдельная задача с явными границами, не смешивать с ревью.",
    "- Проводит до 4 раундов ревью на задачу. Мелкие правки (документы, несколько строк) оркестратор проверяет сам по диффу.",
    "- Каждый раунд ревью — отдельный файл отчёта (`<ID>-review-r<N>.md`), отчёты не дописываются в один файл. После 4-го раунда оркестратор **обязан остановиться** и показать пользователю итог (что сделано, что осталось), даже если вердикт FAIL; продолжать — только с согласия пользователя. Находки, которые не являются обязательными исправлениями прошлого раунда, — новая задача, её решает пользователь. Если сторож Codex сообщил о тяжёлой сессии — закрыть её и продолжать в новой.",
    "- Проверки (тесты, линтеры) при ревью запускает ревьюер; оркестратор их не дублирует, а читает отчёт и `git diff --stat` (не вышел ли исполнитель за рамки).",
    `- Перед выдачей задачи агенту проверяет лимит: \`python3 -I ${limitsScript} <agent>\` (код \`0\` — можно, \`1\` — не давать, \`2\` — нет данных; см. раздел «Инструменты»).`,
    "- Запросы разрешений помощников и ревьюеров обрабатывает через `hc-approve.py` (одобряет рутину один раз, на риске останавливается и зовёт пользователя).",
    "",
    "### Помощник (`helper`)",
    "- Выполняет назначенную задачу строго по файлу задачи; отправляет `ACK`, `DONE` или `BLOCKED` через `hc send` и пишет отчёт с настоящим выводом проверок.",
    "- Правит файлы только в выданном `worktree`. Если `worktree` не выдан — отправляет `BLOCKED` с просьбой выдать его, даже если кажется, что больше никто не правит. В основной рабочей копии проекта — только слияние и установка по отдельной задаче на слияние.",
    "- Не делает `git push` и не запускает других агентов.",
    "",
    "### Ревьюер (`reviewer`)",
    "- Проверяет работу других по критериям приёмки задачи: читает `git diff` и отчёт, запускает проверки и выносит вердикт `PASS` или `FAIL` с разбором причин по каждому критерию и списком обязательных исправлений.",
    "- Читает только дифф из задачи и названные файлы; проект шире задачи не исследует.",
    "- Проверки из задачи запускает один раз за раунд, на проверяемом коммите.",
    "- Пишет вердикт каждого раунда в отдельный файл; со 2-го раунда проверяет только обязательные исправления прошлого раунда и не ищет новое — новые находки перечисляет отдельным списком «вне раунда», они не влияют на вердикт.",
    "- Работает экономно: проверки одной командой, файлы читает нужными участками, а не по кусочку и не целиком без нужды; одна сессия — один раунд. Если сессия перевалила за ~40 шагов — выносит вердикт по проверенному и заканчивает.",
    "- Если задача по сути исследование, а не ревью, — пишет об этом в `ACK` и ждёт уточнения ведущего.",
    "- Не меняет файлы проекта сам, не делает `git push` и не запускает других агентов; работает по тому же протоколу `ACK` / `DONE` / `BLOCKED`.",
    "- Вердикт ревьюера решает споры между агентами; к пользователю обращаются только тогда, когда оркестратор не согласен с вердиктом ревьюера.",
    "",
    "### Роль не назначена",
    "- Работай в обычном режиме без ограничений ролей.",
    "",
    "## Размер и соразмерность",
    "",
    "- **Бюджет.** Оркестратор пишет в каждой задаче на код бюджет строк кода (без тестов, документации и контрольных сумм): исправление — до 50, небольшая функция — до 200, средняя — до 400; больше — разбить на части. Тестов не больше, чем кода: один тест на критерий приёмки, а не на каждый крайний случай.",
    "- **Что в рамках.** Всегда: потеря или порча данных пользователя, безопасность, падение приложения, ошибка в обычном сценарии. Вне рамок: редкий случай, последствие которого — неудобство и легко исправляется (выбрать заново, обновить, перезапустить).",
    '- **Сначала план.** Для новой функции помощник до кода присылает ведущему план в 3–5 строк (`hc send <ведущий> "PLAN <ID> ..."`) и ждёт ответа, если в задаче не сказано, что план утверждён. Из решений выбирать самое простое, одну логику не писать дважды.',
    "- **Проверка размера до ревью.** Помощник указывает в отчёте число строк кода и бюджет, превышение объясняет. Если код больше бюджета в 1,5 раза и более чем на 50 строк, оркестратор возвращает задачу на упрощение и не запускает ревью.",
    "- **Соразмерное ревью.** Обязательное исправление — только то, что «в рамках». Крайние случаи и лишнюю сложность ревьюер пишет в список «вне раунда», на вердикт они не влияют.",
    "- **Отбор замечаний.** Оркестратор до отправки на исправление вычёркивает из обязательных то, что вне рамок, и передаёт ревьюеру следующего раунда уже отобранный список.",
    "",
    "## Бэклог проекта",
    "",
    "- Списки задач лежат в корне проекта: `BACKLOG.local.md` (основной) и `BACKLOG.<имя>.local.md`, где `<имя>` — `[a-z0-9-]{1,32}`, не `local` и не `main`.",
    "- Выбор списка хранится на вкладку проекта (space id) в `data/prodsovet/backlogs.json`; у каждой вкладки свой, по умолчанию основной.",
    `- Команды: \`python3 -I ${backlogScript} list\` — списки и выбранный, \`current\` — путь выбранного файла, \`use <имя>\` — выбрать список вкладки (\`main\`/\`local\` — основной; файл должен существовать). Работают по \`$HC_TERMINAL_ID\` (cwd терминала и метка \`herdr.space\`).`,
    "- Формат: разделы `## Новые`, `## Потом`, `## Сделано`; задачи `-[ ]` новая, `-[~]` в работе, `-[x]` сделана.",
    "- Файлы `BACKLOG*.local.md` в git не добавлять.",
    "- В начале работы узнай свой список командой `backlog.py current` и работай только с ним; другие списки этой папки ведут другие вкладки. Это важнее более ранних записей, где назван только `BACKLOG.local.md`.",
    "",
    "## AFK Mode",
    "",
    `Оркестратор перед задачей, слиянием, установкой и push запускает \`python3 -I ${afkScript} status\`; если включён AFK или push-окно, действует по правилам из вывода (они важнее «спрашивает пользователя» о слиянии, установке и push выше). Сам их не включает и \`afk.json\` не правит.`,
    "",
    "## Уборка после задачи",
    "",
    "- Правило общее для всех ролей: задача не считается завершённой, пока не выполнена уборка и её результат не перечислен в отчёте.",
    "- **Удалить** всё, что команда создала для задачи: временные файлы и папки, резервные копии (`*.bak*`, `*.orig`, `*.before-*`, `*.tmp`), файлы задач и отчётов в папке handoff (нужные факты предварительно перенести в документацию проекта), worktree и их ветки после слияния или отказа, другие ветки, полностью влитые в основную ветку, а также запущенные командой терминалы и фоновые процессы.",
    "- **Сохранить**: логи, которые программы ведут для себя (история сессий, логи приложения и CI), всё, что пользователь просил оставить, а также файлы и ветки, которые команда не создавала.",
    "- **Спросить пользователя** (одним списком в итоговом отчёте) перед удалением неслитой ветки, созданной не командой, или любых объектов неясного происхождения.",
    "",
    "## Лимиты",
    "",
    "- Общее правило для всех ролей: Codex и Hermes (на подписке OpenAI) делят один лимит OpenAI.",
    "- Длинные сессии дороги, потому что каждый шаг заново отправляет весь накопленный контекст; на новую задачу открывай новую сессию.",
    "- Правило проверки лимита (используется в `agent-limits.py`, см. раздел «Инструменты»): недельное окно >= 85% — стоп; короткое окно < 80% — можно; до сброса короткого окна <= 60 мин и занято < 95% — можно (неиспользованное сгорит); иначе стоп. Коды выхода: `0` — можно, `1` — не давать задачу, `2` — нет данных.",
    "",
    "## Инструменты",
    "",
    "Установленные копии инструментов команды (по умолчанию `~/.config/herdr-app/mods/prodsovet/team/`, с учётом `$HERDR_APP_HOME`):",
    `- \`${approveScript}\` — следит за терминалами через \`hc\`, один раз одобряет рутинные запросы разрешений в пределах безопасных корней и останавливается на рискованных, чтобы позвать пользователя.`,
    `- \`${limitsScript}\` — показывает лимиты подключённых агентов (включая общий лимит Codex и Hermes и сессии Codex за текущее 5-часовое окно) и возвращает код \`0\`/\`1\`/\`2\` для выбранного агента.`,
    "",
  ].join("\n");
}
