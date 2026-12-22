// SPDX-License-Identifier: Apache-2.0
// Pure model for agent roles (defaults + per-project overrides), key resolution,
// operation-queued CAS conflict replay, and roles-rules.md generation.
// No `herdr` import: roles.js wires IO/UI and tests drive these functions directly.

export const VERSION = 1;
export const MAX_BYTES = 900 * 1024;
export const ROLES = ["orchestrator", "helper", "reviewer"];
export const PROJECT_STATES = [undefined, "orchestrator", "helper", "reviewer", null];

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
      if (!type || !ROLES.includes(v)) return { status: "corrupt", error: "invalid-role" };
      if (seenDefaults.has(type)) return { status: "corrupt", error: "duplicate-agent-key" };
      seenDefaults.add(type);
      out.defaults[type] = v;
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
        if (!type || (v !== null && !ROLES.includes(v))) return { status: "corrupt", error: "invalid-role" };
        if (seenAgents.has(type)) return { status: "corrupt", error: "duplicate-agent-key" };
        seenAgents.add(type);
        clean[type] = v;
      }
      if (Object.keys(clean).length > 0) out.projects[pk] = clean;
    }
  }
  return { status: "ok", data: out };
}

export function serializeRoles(data) {
  const defaults = {};
  for (const k of Object.keys(data?.defaults ?? {}).sort()) {
    const v = data.defaults[k];
    if (ROLES.includes(v)) defaults[k] = v;
  }
  const projects = {};
  for (const pk of Object.keys(data?.projects ?? {}).sort()) {
    const entry = data.projects[pk];
    if (!isObj(entry)) continue;
    const clean = {};
    for (const k of Object.keys(entry).sort()) {
      const v = entry[k];
      if (v === null || ROLES.includes(v)) clean[k] = v;
    }
    if (Object.keys(clean).length > 0) projects[pk] = clean;
  }
  return JSON.stringify({ version: VERSION, defaults, projects }, null, 2) + "\n";
}

// Resolve effective role for `(agentType, projKey)`.
// Project key has 3 states: absent (undefined -> inherit default), role, or explicit null (no role).
export function resolveRole(data, agentType, projKey = null) {
  const type = normalizeAgentType(agentType);
  if (!type) return { type: null, role: null, source: "none", projectState: undefined, defaultRole: null };
  const defaults = isObj(data?.defaults) ? data.defaults : null;
  const def = defaults && Object.hasOwn(defaults, type) ? defaults[type] : undefined;
  const defaultRole = ROLES.includes(def) ? def : null;
  const pk = projKey ? normalizePath(projKey) : null;
  const projects = isObj(data?.projects) ? data.projects : null;
  const proj = pk && projects && Object.hasOwn(projects, pk) ? projects[pk] : null;
  if (isObj(proj) && Object.hasOwn(proj, type)) {
    const val = proj[type];
    if (val === null) return { type, role: null, source: "project", projectState: null, defaultRole };
    if (ROLES.includes(val)) return { type, role: val, source: "project", projectState: val, defaultRole };
  }
  if (defaultRole) return { type, role: defaultRole, source: "default", projectState: undefined, defaultRole };
  return { type, role: null, source: "none", projectState: undefined, defaultRole: null };
}

// Cycle on card click: inherit default (undefined) -> orchestrator -> helper -> reviewer -> none (null) -> inherit default.
export function nextProjectState(currentState) {
  if (currentState === undefined) return "orchestrator";
  if (currentState === "orchestrator") return "helper";
  if (currentState === "helper") return "reviewer";
  if (currentState === "reviewer") return null;
  return undefined;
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
    if (ROLES.includes(v)) out.defaults[k] = v;
  }
  for (const [pk, entry] of Object.entries(baseData?.projects ?? {})) {
    if (!isObj(entry)) continue;
    const clean = {};
    for (const [k, v] of Object.entries(entry)) {
      if (v === null || ROLES.includes(v)) clean[k] = v;
    }
    if (Object.keys(clean).length > 0) out.projects[pk] = clean;
  }
  for (const op of ops ?? []) {
    const type = normalizeAgentType(op.agentType);
    if (!type) throw new Error("Invalid agent type in role operation");
    if (op.scope === "default") {
      if (ROLES.includes(op.value)) out.defaults[type] = op.value;
      else if (op.value === undefined || op.value === null) delete out.defaults[type];
      else throw new Error(`Invalid role value: ${op.value}`);
    } else if (op.scope === "project") {
      const pk = normalizePath(op.projectKey);
      if (!pk) throw new Error("Invalid project key in role operation");
      if (op.value === undefined) {
        if (out.projects[pk]) {
          delete out.projects[pk][type];
          if (Object.keys(out.projects[pk]).length === 0) delete out.projects[pk];
        }
      } else if (op.value === null || ROLES.includes(op.value)) {
        out.projects[pk] ??= {};
        out.projects[pk][type] = op.value;
      } else {
        throw new Error(`Invalid role value: ${op.value}`);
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
    "",
    "## Правила ролей",
    "",
    "### Оркестратор (`orchestrator`)",
    "- Обсуждает задачу с пользователем, составляет план и файлы задач, раздаёт задачи помощникам и ревьюерам через `hc` (см. `hc --skill`) и принимает результаты (читает отчёт, вердикт и `git diff`).",
    "- **Не правит файлы проекта сам**, не запускает проверки/тесты, не делает уборку и не сливает ветки — это делают помощники и ревьюеры.",
    "- **Одобряет рутинные запросы разрешений у помощников и ревьюеров сам**, если действие остаётся внутри проекта, его worktree, папки handoff или временной папки и является одним из следующих: чтение файлов (кроме секретов), запись или удаление файлов в этих папках, запуск тестов/линтеров/сборок/локальных dev-серверов, команды `git` без `push`, команды `hc`, read-only веб-запросы.",
    "- **Спрашивает пользователя**, если требуется: `sudo`, системные пакеты или службы, любые действия в `/etc`, `/usr`, `/boot`, `/opt`; удаление или перезапись вне указанных папок; остановка или перенастройка программ, которые команда не запускала; чтение или отправка секретов (`.env`, `auth.json`, токены, ключи); `git push`, слияние в основную ветку, публикация, запись во внешние сервисы или платные API; глобальная установка пакетов. При любых сомнениях — спрашивает пользователя.",
    "- Также обращается к пользователю при противоречивых требованиях, принципиальных решениях (архитектура, масштаб/границы задачи, деньги, необратимые изменения) и передаёт пользователю итоговый отчёт.",
    "- Каждому, кто правит файлы проекта, выдаёт отдельный `git worktree` и ветку, без исключений; двое никогда не правят одну рабочую копию. Основную рабочую копию проекта трогают только задачи на слияние и установку, с согласия пользователя.",
    "- Ревьюеру открывает новую сессию (новый терминал) на **каждый раунд** ревью. Задача на раунд со 2-го содержит только: диапазон коммитов исправлений, список обязательных исправлений прошлого раунда (с файлами и строками) и путь к отчёту прошлого раунда. Длинная сессия перечитывает весь накопленный контекст на каждом шаге, её стоимость растёт быстрее числа шагов.",
    "- В задаче на ревью указывает диапазон коммитов, список изменённых файлов и критерии приёмки. Ревьюеру не давать большие файлы целиком (историю ревью, логи, сборки): только `git diff` диапазона задачи и названные файлы; отчёт прошлого раунда — только раздел обязательных исправлений. Исследование (спецификация, разбор документации, обзор кода) — отдельная задача с явными границами, не смешивать с ревью.",
    "- Проводит до 4 раундов ревью на задачу; каждый следующий раунд проверяет только обязательные исправления предыдущего. Мелкие правки (документы, несколько строк) оркестратор проверяет сам по диффу.",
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
