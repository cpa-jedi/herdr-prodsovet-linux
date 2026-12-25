# Changelog

Each release is a Git tag `vX.Y.Z` with GitHub release notes taken from its
section here. Work between releases goes under **Unreleased** as it is
committed; the release moves it under the new version.

## Unreleased

### Added

- Right-click a project in the PROJECTS sidebar and choose "Agent roles…" to change its roles, models and effort without opening a project or tab. The dialog follows external changes to `roles.json` and saves only the agents you edited.

### Fixed

- Pressing Start in AFK Mode again continues the open AFK session in that project tab instead of opening a second tab.

## 0.7.0-linux.9 (2026-12-25)

### Highlights

- All 38 themes are installed again. Cutting them down to 12 in 0.7.0-linux.8 was a mistake.
- With this many themes the Settings window of Herdr 0.1.21 may show an `interrupted` error: it reads the list of layouts again for every theme. The theme is still applied, closing and reopening the window helps, and only Herdr itself can fix this.
- If 0.7.0-linux.8 changed your selected theme, choose it again in Settings → Look. Updating from 0.7.0-linux.7 or older keeps your choice.

## 0.7.0-linux.8 (2026-12-24)

### Highlights

- Fixed the `This view could not be re-rendered` error in Settings, which appeared with 0.7.0-linux.7 because of the number of themes: Herdr interrupts drawing a view after 50 ms.
- The package now installs 12 themes. The other 26 stay in the repository, in `extras/themes`; copying many of them into Herdr's `themes` folder can bring the error back.
- The update removes those 26. If one of them is selected in PA-Advanced or PA-Light, that layout switches to its own theme of the same lightness (`PA-Advanced-Night`, `PA-Advanced-Day`, `PA-Light-Night` or `PA-Light-Day`). Your other themes and settings are not changed.

## 0.7.0-linux.7 (2026-12-24)

### Highlights

- The fonts you choose in Settings > Look now work in PA-Advanced and PA-Light: the terminal font, its size and the interface font. Pick a monospaced font for the terminal.
- 20 new color themes (10 dark, 10 light), 38 in total. Your selected theme does not change.
- PA-Advanced now uses Geist as the default interface font. To get Avenir Next back on macOS, put `{"PA-Advanced": {"fonts": {"ui": "Avenir Next"}}}` into `appearance.local.json` and run `python3 ~/.config/herdr-app/sync_appearance.py`.

- The terminal font must be monospaced: a proportional font breaks the alignment of the terminal grid.
- The update replaces the layout files. A layout that differs from the installed one, for example because Herdr saved panel sizes in it, is kept beside the new one as `….json.before-update`.

- Fonts chosen in Settings > Look now work in PA-Advanced and PA-Light: terminal font, size and interface font. The file editor uses the chosen terminal font too. Without a choice the terminal stays JetBrains Mono 14. A font set in `appearance.local.json` still wins.
- PA-Advanced's default interface font is now Geist instead of Avenir Next. On macOS this changes the look; set `fonts.ui` to `Avenir Next` in `appearance.local.json` to keep it.
- Added 20 color themes (10 dark: `Nord`, `Dracula`, `Kanagawa-Wave`, `One-Dark`, `Solarized-Dark`, `Ayu-Mirage`, `Night-Owl`, `Nightfox`, `GitHub-Dark-Dimmed`, `Flexoki-Dark`; 10 light: `Kanagawa-Lotus`, `One-Light`, `Solarized-Light`, `Ayu-Light`, `Light-Owl`, `Dayfox`, `GitHub-Light`, `Flexoki-Light`, `Alabaster`, `PaperColor-Light`), bringing the package total to 38 themes. Added corresponding upstream MIT license files in `licenses/` and attribution in `NOTICE`, updated `manifest.json`, `README.md`, `README.ru.md`, `tests/test_theme_matrix.mjs`, and `tests/test_install.py`. All 38 repo themes pass WCAG >= 4.5:1 contrast checks.

## 0.7.0-linux.6 (2026-12-23)

### Highlights

- AFK Mode: click the coffee cup on a project's row and an agent works through your task list without waiting for you, for 1 to 24 hours. Pushing to the project's upstream stays off unless you allow it with a separate button, for 30, 60 or 90 minutes.
- New `TASKS` panel in PA-Advanced: your project's to-do list next to the files, where you add tasks and change their status. It works in plain folders too and updates as soon as you switch projects.
- Several task lists per project: click the list name to switch or create one, and each tab remembers its choice.
- A subfolder of a repository now opens in a tab of its own.
- Turn Claude Code skills on or off for each project right in `OPEN PROJECT`.
- One agent can hold several roles in a project, with its own model for each role.
- Pictures on your computer now open as previews inside file tabs (macOS and Linux).
- Better spending and limit control: CloseRouter spend per key, a warning for heavy Codex sessions, and Claude usage percentages no longer jump backwards.
- Choosing a folder no longer starts the project right away, so you can adjust roles and skills first. The Pi agent is now supported in roles and colors.

- Codex model suggestions now include `gpt-6.1-terra` and `gpt-6-luna`, and the team rules start Codex so that the chosen model is actually applied.

- AFK Mode: the coffee cup button on a project's row starts a lead that works through the backlog without waiting for you for 1 to 24 hours, and can separately allow pushing to the project's upstream for 30, 60 or 90 minutes.

- `TASKS` panel: switching projects and changing task lists now show up immediately without pressing Refresh.

- `OPEN PROJECT`: a subfolder of a repository now opens in a tab of its own instead of only selecting the repository's tab; its sidebar cards name the folder, the repository group keeps its own name, and the group row and its `+` prefer the root tab.

- `TASKS` panel: the open list's name is now a menu that switches backlog lists and creates a new one (selected for the tab, added to Git's `info/exclude`).

- Generated `roles-rules.md` gains a «Размер и соразмерность» section: line budgets, plan before code and proportionate review (`prodsovet` `roles-model.js`, `tests/test_roles.mjs`).

- Several backlog lists in one project folder (`prodsovet` `tasks.js`, new `team/backlog.py`, new `tests/test_backlog.py`, `tests/test_tasks_panel.mjs`, `roles-model.js`, `tests/test_roles.mjs`, `ACCESS.md`, `README.md`, `README.ru.md`): the `TASKS` panel lists regular `BACKLOG.local.md` and `BACKLOG.<name>.local.md` files with exact names (`find -type f` / PowerShell `Get-ChildItem -File` without `ReparsePoint`; `<name>`: `[a-z0-9-]{1,32}`, not `local`/`main`; directories, symlinks, FIFOs and names with spaces are ignored) in the project root, resolves Git projects through the first entry of `git worktree list --porcelain` (accepted as the main checkout only when it contains `.git`; otherwise the current worktree from `git rev-parse --show-toplevel`; other Git errors do not guess a root; outside Git `space.folder`/`cwd`), and remembers the choice per project tab (space id) in `~/.config/herdr-app/data/prodsovet/backlogs.json` (under `$HERDR_APP_HOME`; missing, corrupt or invalid-UTF-8 file means the main list). Writes merge the space's entry, re-read before replace and retry up to 5 times (panel uses Herdr CAS; `backlog.py` adds `fcntl.flock` on `backlogs.json.lock` and atomic temporary-file + rename). The panel shows the open list's name, which opens a menu of lists (`main`/`основной` and each custom name; the file name is in the tooltip); a missing or vanished selected file shows «Список <имя> не найден, показан основной» and opens `BACKLOG.local.md` without creating or writing another file; edits, status cycles and new tasks are bound to the open file path and snapshot (stale callbacks and release editors are invalidated on switch, writes are blocked while a list loads) and go only to it with the existing CAS, the 1 s timer also picks up external `backlogs.json` changes without render IO, and the open-task counter follows the open list. New `mods/prodsovet/team/backlog.py` (`python3 -I`, stdlib) provides `list`, `current` and `use <name>` for the terminal from `$HC_TERMINAL_ID` (`hc get` cwd and `herdr.space` label), using the same root/worktree rule, one shared `os.lstat` + `stat.S_ISREG` filter for list/current/use, and locked writes that check again after the temp file's fsync right before `os.replace`, rejecting invalid names and missing files with exit code 1 and repairing corrupt state on `use`; the generated `roles-rules.md` gains a short «Бэклог проекта» section with the commands, format and a reminder not to add the files to Git.

- `OPEN PROJECT`: choosing a folder with `Choose…` / `Finder…` no longer launches the project immediately (`prodsovet` `open-project.js`, `tests/test_projects.mjs`, `tests/test_project_skills.mjs`, `README.md`, `README.ru.md`): `chooseFolder` now writes the path into the input and runs the same `change` handling (`handlePathChange`) to load the selected project's roles and Claude Code skills while keeping the dialog open (guarded against duplicate synchronous `change` callbacks from `set_value`); the primary button is renamed from `Open` / `Открыть` (`Opening…` / `Открываю…`) to `Start project` / `Начать проект` (`Starting…` / `Запускаю…`), and pressing Enter in the folder field still launches the project.

- Image preview when opening local images in file tabs (`file-tab` `main.js`, `image-size.py`, new `tests/test_image_preview.mjs`, `tests/test_file_tab_linux.py`, `verify.py`, `README.md`, `README.ru.md`): local `png`, `jpg`/`jpeg`, `gif`, `webp`, `svg`, and `ico` files on macOS and Linux now open directly in the tab via a symlink in `${appHome()}/data/md-preview/` (same mechanism as `md-preview.js`, never copying user files into the mod folder), fitted to the tab size without upscaling past natural dimensions (using `sips` on macOS with `image-size.py` fallback, and `image-size.py` on Linux, with added `.ico` header support), with a caption showing filename, byte size, and resolution when available, keeping the toolbar `Open in ▾` menu and adding an `Open in app` button. Files larger than 20 MB and empty files skip symlink creation and dimension probing while keeping caption and open buttons; remote (`on`) and Windows files keep the previous behavior; `render()` performs no IO, process execution, or `InputState.new`.

- Per-project Claude Code skills block in `OPEN PROJECT` (`prodsovet` `open-project.js`, new `skills-model.js`, new `project-skills.py`, new `tests/test_project_skills.mjs`, `verify.py`, `ACCESS.md`, `README.md`, `README.ru.md`, `CHECKSUMS.sha256`): added a compact scrollable `CLAUDE SKILLS` / `СКИЛЛЫ CLAUDE` section right after `03 ROLES` for local non-home projects (hidden on remote machines). Scans `~/.claude/skills/*/SKILL.md` and `<projectRoot>/.claude/skills/*/SKILL.md` (name from frontmatter `name:`, else directory name; hidden folders such as `.trash`, nested `synced/` buckets, and plugin skills are skipped), reads current overrides from `<projectRoot>/.claude/settings.local.json` (`skillOverrides`), lets users toggle each skill between `On` (deletes key), `/name` (`"user-invocable-only"`), and `Off` (`"off"`), shows untouched `"name-only"` entries read-only until changed, refuses to overwrite corrupt JSON or symlinks (showing an error with all toggles displayed as `On` and disabled), and saves atomically (`tmp` + `fsync` + `rename`, creating `.claude/` when needed, preserving all unrelated keys and untouched `skillOverrides` entries, deleting empty `skillOverrides`) on `Open` before switching/creating the space. Zero IO, processes, or `InputState.new` run in `render()`.

- `TASKS` panel works in plain project folders outside Git (`prodsovet` `tasks.js`, `tests/test_tasks_panel.mjs`, `README.md`, `README.ru.md`): `location()` now carries `space.folder`, and `refresh()` treats Git's explicit "not a git repository" reply (English or Russian, as in `project-model.js`) as a folder project rooted at `space.folder` or `place.cwd`, so a subfolder resolves to the project root and `BACKLOG.local.md` is read, watched and created there as in Git; other Git errors keep the existing error state without guessing a root. Regression tests cover English and Russian not-a-git replies, subfolder root resolution, the cwd fallback, and other Git errors not reading the file.

- `TASKS` panel follows project switches without a render (`prodsovet` `tasks.js`, `tests/test_tasks_panel.mjs`): `init` registers a 1 s `cx.timer.every` poll that compares `locationKey()` with the loaded context and calls `refresh` with notify when the active space or cwd changed (no file reads or processes while the key is unchanged, no-op after `close()`), so switching projects updates `БЭКЛОГ` without pressing refresh; the regression test fires the timer tick after a space/cwd switch with no `render()` call and asserts the new project's `BACKLOG.local.md` is read while per-space counters stay apart.

- `TASKS` panel backed by `BACKLOG.local.md` (`prodsovet` new `tasks.js`, `main.js`, `file-tabs.js`, `layouts/PA-Advanced.json`, new `tests/test_tasks_panel.mjs`, `verify.py`, `ACCESS.md`, `README.md`, `README.ru.md`): added a compact `TASKS` / `БЭКЛОГ` tab next to `Files` / `Changes` / `GitHub` / `Issues` in `PA-Advanced` with an open-task counter, quick input appending `-[ ] <text>` into `## Новые`, grouped sections (`Новые`, `Потом`, custom `##` headings, and `Сделано` collapsed by default), status cycling (`new → in progress → done → new`, recognizing `-[ ]`/`- [ ]`/`-[~]`/`- [~]`/`-[x]`/`- [X]` and legacy `(в работе, …)` prefixes), automatic move into `## Сделано` on completion, inline `(выпуск <tag>)` editing on completed tasks, missing-file template creation, non-git / no-folder states, folder watching and focus-based reloads without render timers, and byte-preserving atomic compare-and-swap writes that reload on external edits instead of overwriting (all `InputState` instances created in `init()` outside `render()`).

- `OPEN PROJECT` multi-role toggles, per-role models and sidebar display (`prodsovet` `open-project.js`, `projects.js`, `tests/test_projects.mjs`, `tests/test_theme_matrix.mjs`, `README.md`, `README.ru.md`): turned role buttons in block `03 ROLES` into multi-select toggles (`Unassigned` clears all roles and saves explicit `null`; `Default` applies to the whole agent entry), added compact per-role rows with a model `Input`, effort buttons from `EFFORTS[agent]` (second click clears; hidden when empty) and up to 5 chips from `MODEL_SUGGESTIONS[agent]`, prefilled entries from the saved project configuration when a local folder resolves without overwriting user-edited drafts, validated and saved drafts atomically per agent via `makeEntry` (invalid model names show an error under the form without saving), built the local first-session `argv` via `launchSpec` using the post-commit roles data (remote machines remain unchanged) and appended ` · <model>[ · <effort>]` to the preview caption when a model is set; in the `SESSIONS` sidebar, multi-role entries show the primary role with `+N` (and all roles with models in the tooltip), terminals with a parent show the single non-orchestrator role when there is exactly one, and clicking a multi-role project entry makes no write and explains that it is edited in `OPEN PROJECT`.

- Several roles per agent and a model per role (`prodsovet` `roles-model.js`, `roles.js`, new `agent-launch.js`, `tests/test_roles.mjs`, new `tests/test_agent_launch.mjs`, `verify.py`, `README.md`, `README.ru.md`): `roles.json` format version 2 (version 1 still loads without loss) accepts a role string, `null` in projects, or `{roles, models}` per agent; normalization deduplicates/orders roles (`orchestrator, helper, reviewer`), keeps models only for assigned roles, writes a single role without models as a string, deletes entries with an empty role list, and rejects invalid model/effort values with `invalid-model`/`invalid-effort`; `resolveRole` also returns `roles`, `models` and the primary role (orchestrator if present); sidebar click cycling skips multi-role entries (`multi`, no write) and preserves models when cycling a single role; rules describe the new format, multi-role session role selection and per-agent model/effort launch flags; new `agent-launch.js` provides `MODEL_FLAGS`, `EFFORTS`, `MODEL_SUGGESTIONS`, `withModelFlags` and `launchSpec`.

- One reviewer session per round (`prodsovet` `roles-model.js`, `tests/test_roles.mjs`): orchestrator rules now require a fresh reviewer session for every review round (with round 2+ prompts limited to the fix commit range, prior required fixes with file/line refs, and the previous report path, never passing full large files/history/logs/builds); reviewer rules consolidate the 40-step cap into one rule covering economical single-command checks, targeted file reads, and one session per round.

- Hard stop after 4 review rounds (`prodsovet` `roles-model.js`, `tests/test_roles.mjs`): orchestrator rules now require a separate report file per round (`<ID>-review-r<N>.md`), a mandatory stop after round 4 to report status to the user even on `FAIL` (continuing only with user consent), treating non-required findings as a new task for the user, and closing/restarting Codex sessions flagged by the session guard; reviewer rules require separate per-round verdict files and checking only previous required fixes from round 2 onward (listing new findings separately as "out of round" without affecting the verdict).

- Codex session guard (`prodsovet` `limits.py`, `team/agent-limits.py`, `limits-config.js`, `limits-service.js`, `limits-ui.js`, `ACCESS.md`, `README.md`, `README.ru.md`, `tests/test_team_tools.py`, `tests/test_limits_panel.py`, `tests/test_limits_ui.mjs`): extracted the Codex session log reader into `limits.py` (reused by `agent-limits.py` without duplication; reads only `session_meta.cwd`/`id`, timestamps and numeric `token_count` input token fields), added `codexSessionWarnTokens` to `limits-panel.json` (default `5000000`, `0` disables), included active (last 15 min) heavy sessions in `limits.py --panel-config` as `codexHeavy: [{cwd, tokens, since, session}]` (plus `codexHeavyStartedMs` epoch ms map), showed a zero-layout-impact `⚠` icon right after `Codex` in `LIMITS` (no extra rows or width/bar shift; tooltip shows project, path, terminal, start time, input tokens and whether the warning was sent), marked heavy active sessions with `⚠` in `agent-limits.py` without changing exit codes, and added timer-driven `hc send` parent notifications with softer handoff guidance (once per doubling `5M`, `10M`, `20M`, …; unambiguous physical `cwd` + 120 s launch-window match against `created_ms`, live non-self parent required, threshold persisted before send, 75 s send timeout; stores only session IDs and thresholds in `data/prodsovet/codex-guard.json`; silent fallback when no terminal/parent or `hc` fails).

- CloseRouter per-key spending breakdown (`prodsovet` `closerouter.py`, `limits-ui.js`, `ACCESS.md`, `tests/test_closerouter.py`, `tests/test_limits_ui.mjs`): fetches `D` / `7D` / `30D` spend via `GET /v1/usage?group_by=api_key` and key labels via `GET /v1/keys` (falling back to `…` + last 4 id characters for longer unnamed ids or `key N` for short `<=4`-char ids and unsafe labels matching full ids, the auth key, `sk-`/`cr-` prefixes, or 24+ spaceless characters; omitting the breakdown on `/keys` or grouped `/usage` failure or unrecognized shapes; preserving tiny positive spend and exact `30D` sorting while dropping non-finite/overflowed entries without breaking account totals), renders one compact row per key with truncating names, falls back to the single totals row when unavailable, and moves the token summary into the CloseRouter tooltip so 1–2 keys do not increase block height.

- Pi agent support in roles and colors (`prodsovet` `roles-model.js`, `creatures.js`, `agency.js`, `project-ui.js`, `ACCESS.md`, `tests/test_roles.mjs`, `tests/test_projects.mjs`): added `pi` and `pi-coding-agent` aliases to `AGENT_ALIASES` and `accentKind()`, assigned `pi` the unused `ansi2` slot identically in `AGENT_ANSI` across `agency.js` and `project-ui.js` (checking `Object.hasOwn` on `style("agentAccents")` so Pi uses `ansi2` on the profile's own themes instead of falling back to `other`, while keeping `artKind("pi")` as `"other"` with no mascot strip), and confirmed `OPEN PROJECT` picks up Pi dynamically from `knownAgents()` (with `icons/pi.svg`) and `roles.json` defaults.

- `claude-statusline.py` merges `five_hour` and `seven_day` usage windows monotonically per window so stale Claude Code sessions can no longer roll percentages backward or overwrite a newer window.

- Team worktree rules require orchestrators to assign a separate worktree and branch to everyone editing project files, and helpers to edit files only in their assigned worktree, without exceptions. The main checkout is reserved for merging and installation.

## 0.7.0-linux.5 (2026-12-21)

- Project Git identity checks are cached without a periodic TTL. New folders and folders with newly reported Git branches are inspected in background tasks, with at most two checkout checks running concurrently. Unavailable folders retry after 1, 5 and 15 minutes (then every 15 minutes). Project and worktree branch labels, tooltips and archive enrichment use live Herdr metadata.

- Team rules for every role and shared team tools (`prodsovet` `roles-model.js`, new `mods/prodsovet/team/agent-limits.py` and `team/hc-approve.py`, `tests/test_roles.mjs`, `tests/test_team_tools.py`): the generated `roles-rules.md`, which Claude Code, Codex, Antigravity and Hermes all read, now carries the team rules by role instead of by agent. Orchestrator: a worktree and branch for every agent that writes code, a fresh reviewer session per task (same session only for later rounds of that task), review tasks name the commit range, changed files and criteria, research is a separate bounded task, up to 4 review rounds that check only the previous round's required fixes, no duplicate check runs when a reviewer runs them, a limit check before giving work, permission prompts through `hc-approve.py`. Reviewer: only the diff and named files, checks once per round on the reviewed commit, a verdict after about 40 steps with what was not checked, research-shaped tasks flagged in `ACK`. Helper: works only in its worktree, `BLOCKED` without one when others may edit the same copy. New sections: shared OpenAI limit of Codex and Hermes, why long sessions are expensive, the limit rule, and the paths of the installed tools. `agent-limits.py [agent]` shows Claude (only via `claude_status_line()`, never `claude()` / macOS Keychain), Codex, Antigravity and Hermes limits through `limits.py` (never `closerouter()`; missing Claude file prints `NO DATA`; Hermes shows the shared Codex/OpenAI windows alongside its verdict), lists which Codex sessions and folders used the current 5-hour window, and exits `0`/`1`/`2` (go / stop / no data) by the rule: weekly ≥ 85% stop; short window < 80% go; within 60 min of its reset and < 95% go; else stop. `hc-approve.py` approves routine prompts once and stops on risky ones; its safe roots come from the watched terminals' Git project, its worktrees, `~/agent-handoff`, temp and `--root`, not a hardcoded folder, with `HOME`, `/` and their symlinks filtered out across every source; relative paths in write/delete commands are resolved against the terminal's `cwd` (and rejected when containing `..` with an unknown `cwd`).

- Git project header follows Herdr's built-in Rename (`prodsovet` `project-model.js`, `tests/test_projects.mjs`): `projectGroups()` now uses the custom user-given name (`space.named` with non-empty trimmed `space.name`) from the main (non-worktree) checkout's space when present, matching plain folders instead of always showing `leaf(m.main)`. When multiple main-checkout spaces are named, the first one in space order is chosen deterministically; resetting the name (`named: false` or empty/whitespace `name`) restores the folder name. Worktree headers (branch names), project header tooltips (folder path and branch), and non-git folders remain unchanged. Added regression coverage in `tests/test_projects.mjs` (`67` tests total).

- Lighter sidebar render & throttled mascots (`prodsovet` `agents.js`, `projects.js`, `agency.js`, `space-colors.js`, `project-ui.js`, `project-context.js`, `archive.js`, `archive-model.js`, `tests/test_projects.mjs`, `tests/test_archive.mjs`): eliminated repeated per-node/per-space host snapshot reads and quadratic scans during `render()` (keeping `render()` side-effect-free with no `setShared`/`cx.notify`):
  - Built a single per-render `parent → children` index (`buildChildrenIndex`) with memoized `tree()` lookup and cycle protection (cleared in `finally` after `render()` so later mutations cannot hit stale cache), skipped agent card/label/urgency/pin/focus calculations when the `ARCHIVE` tab is active, precomputed urgency ranks and section counts once in `SESSIONS`, and computed folded header status only for collapsed rows.
  - Captured `spaces()`, `panes()`, `terminals()`, and `agents()` once per `render()` in `Agents.render()` and forwarded the indexed snapshot (`panesByTab`, `spaceInfo`, `live`, `hasPendingRoots`) to `ProjectTree.render()`, `ProjectTree.sync()`, `ProjectTree.entries()`, `preferredSpace()`, and `projectTile()`/`spaceColor()` (via `inspectSpaceColors()` with O(N) color counting), deriving space labels directly from the resolved workspace root without re-calling `workspace()` or editing `filesystem.js`, and reusing `Map` order indices in `byOrder()`.
  - Made `settled()` avoid evaluating `terminals()` unless `status === "working"`, accept an O(1) `Map` and a pre-read background-turns snapshot (`readBackgroundTurns()`), and forwarded `live`, `bgTurns`, and the single `readSessionNames()` snapshot into `kidStatus()` and `subRow()`.
  - Lowered the mascot sprite clock from `100 ms` (10 fps) to `250 ms` (`SPRITE_INTERVAL_MS`, ~4 fps, preserving the 1/3 idle rate), paused ticks when the window is hidden (`visible === false`), the sidebar is hidden/narrow, reduced-motion/no-animation settings are enabled, `ARCHIVE` is active, or all projects are folded, and animated only focused/hovered/working/blocked mascots when the card count exceeds `SPRITE_ACTIVE_ONLY_THRESHOLD` (`16`).
  - Added `countCards()` (no sorting), `buildHelpersIndex()` (`rootKey → entries[]`), indexed `helpers()`, and single-pass `cardsPage()` (bounded heap selection before slicing) in `archive-model.js`, and reused a single `sessionNames` snapshot in `ArchiveView.rows()`.
  - Added regression tests in `tests/test_projects.mjs` (`65` tests total) and `tests/test_archive.mjs` (`42` tests total) covering the tree index and cycles, single snapshot counts per render, mascot frame rate/pause/large-list guards, and sort-free archive counting.

- Render-safe sidebar & single-owner shared state (`prodsovet` `archive.js`, `archive-model.js`, `projects.js`, `main.js`, `agents.js`, `spaces.js`, `space-colors.js`, `picker.js`, `file-new-menu.js`, `filesystem.js` across `my-files`/`file-tab`/`find`/`session_fork`/`prodsovet`, `tests/test_projects.mjs`, `tests/test_wayland_linux.mjs`): removed synchronous `cx.notify()` and `setShared()` side effects from `render()` to prevent view re-render interruptions (`This view could not be re-rendered … interrupted`):
  - Moved `archive.observe()` out of `ProjectTree.render()` into the single archive owner's `200 ms` timer (`ArchiveService.tick()`), initial load completion, and owner-routed urgent observation tasks (`requestUrgentObserve()`, triggered from `resume()` or unseen terminal transitions captured during `render()`), releasing `owner` immediately before awaiting flush in `release()` and recovering cancelled `load`/`core`/`resolve`/`write`/`observe` tasks. `cx.notify()` fires only from tasks/timers and only on real applied changes (including filtering stale `applyResolver` replies by `epoch`/`pid`).
  - Made `workspace()`, `spaceLabel()`, `location()`, and `spaceColors()` side-effect-free when called with `{ persist: false }` (and by default for `spaceColors()`), removed `setShared` from `ProjectTree.render()` (inferred managed worktrees, `files.workspace-roots`, `space.colors`) and `ProdSovet.render()` (`files.agents`), batched background `ProjectTree.sync()` Git checkout publications/notifications into one `setShared`/`cx.notify` per batch, and guarded deferred `inferred` writes against overwriting authoritative verified Git metadata in `shared`.
  - Restricted `files.agents` updates to the single mounted `role: "status"` owner copy (releasing ownership in `close()` so another `status` copy can take over), leaving non-status copies (`pane`, `brand`, etc.) read-only.
  - Added regression coverage in `tests/test_projects.mjs` and `tests/test_wayland_linux.mjs` verifying `render()` never triggers `cx.notify`/`setShared`, fast open/close between ticks, cancelled write handoff, inferred vs. verified cache race, batched `sync()`, `files.agents` single owner, and owner-only urgent observe.

- Active project/session highlight on non-agent tabs (`prodsovet` `agents.js`, `tests/test_projects.mjs`): fixed `PROJECTS` and `SESSIONS` session highlight jumping to the first project/session in navigation order when switching to a `file-tab`, plain shell terminal, or other non-agent pane (where Herdr sets `focused().agent` to the first agent in navigation order). `Agents.resolveActiveSession()` resolves direct focus only from `shown`, `terminal`, or `pane` (ignoring `focused().agent` when those are empty), remembers each space's last focused agent (`lastAgentBySpace`), falls back on non-agent tabs to `lastAgentBySpace` or `shared("files.agents")` for that space (and then to the current split tab's unambiguous agent on cold start), and highlights nothing (`null`) when no session can be determined; classic `role: "agents"` and sub-agent fold behavior remain unchanged. Added regression coverage in `tests/test_projects.mjs`.

- Linux / Wayland built-in clipboard, `open_url`, and desktop fixes (`filesystem.js`, `my-files`, `find`, `file-tab`, `prodsovet`, `system.py`, `install.py`):
  - Switched Linux `copyText`, `readClipboard`, `copyPath`, and `pasteInto` from external `wl-clipboard`/`xclip`/`xsel` calls in `system.py` to Herdr's built-in `cx.write_to_clipboard` and `cx.read_from_clipboard` APIs (working seamlessly on both Wayland and X11 without external clipboard tools). For popups that close immediately after paste (such as `find`), `pasteInto` hands off the 700 ms clipboard restore via `shared("clipboard.restore")` to the persistent `prodsovet` `status` / `my-files` root views (keeping `system.py` delayed restore only as fallback when no persistent view is in the layout), and restores the previous clipboard only if it still holds the pasted text so user copies within 700 ms are never overwritten.
  - Opened `https://` links (GitHub PRs, runs, issues, repo links) on Linux through Herdr's built-in `cx.open_url(url)`, while local files and `vscode://`/`obsidian://` links continue through `system.py` `open` (`xdg-open`) with automatic `gio open` fallback when `xdg-open` is missing or exits non-zero.
  - Removed the `xclip`/`xsel`/`wl-clipboard` dependency check on Linux in `install.py` (`dependencies()` now accepts `xdg-open` or `gio` alongside Trash helpers).
  - Updated the Linux Trash confirmation text in `mods/my-files/dialogs.js` to omit `"macOS"` (`"moved to the Trash"` / `"в корзину"`), and updated `mods/find/main.js` and `mods/file-tab/main.js` to shorten the real local Linux `home()` (and remote `/home/<user>` paths) to `~`.
  - Added tests in `tests/test_wayland_linux.mjs`, `tests/test_system_linux.py`, and `tests/test_install.py`.

## 0.7.0-linux.4 (2026-12-16)

- Pixel Codex mascot (`mods/prodsovet/art/creatures/codex-{idle,working,blocked,done}.png`, `NOTICE`, `tests/test_projects.mjs`): replaced the Codex sprite strips with crisp `2x` nearest-neighbor pixel-art adaptations of the OpenAI logo knot (`2048×128` RGBA, `16` frames × `128×128`), unified resting knot anchor across all four states, neutral `#5c6072` 1-art-pixel contour for visibility on both dark and light themes, GIF-synchronized `100 ms` frame timing (`8×2` for `idle`/`blocked`/`done`, uniform `1+2×7+1` stretch for `working`), and continuous `done` loop coverage in `tests/test_projects.mjs`.

## 0.7.0-linux.3 (2026-12-16)

- Eye-friendly soft-contrast themes (`themes/*.json`, `manifest.json`, `licenses/`, `NOTICE`, `README.md`, `README.ru.md`, `tests/test_theme_matrix.mjs`, `tests/test_install.py`): added 6 full Herdr themes with warm, muted palettes (no pure `#000`/`#fff` backgrounds or text) installed automatically via `install.py` — **Everforest** (`Everforest Dark`, `Everforest Light` Medium; MIT, from `sainnhe/everforest`), **Rosé Pine** (`Rose Pine Moon`, `Rose Pine Dawn`; MIT, from `rose-pine/palette` and `rose-pine/ghostty`), and **Gruvbox Material** (`Gruvbox Material Dark`, `Gruvbox Material Light` Medium, material palette; MIT, from `sainnhe/gruvbox-material`). Added `licenses/{Everforest,RosePine,GruvboxMaterial}-MIT.txt`, attribution in `NOTICE`, and WCAG >= 4.5:1 primary-text contrast validation across all 18 repo themes in `tests/test_theme_matrix.mjs` (keeping terminal colors authentic while minimally deepening UI `colors` text/muted/accent tokens on the light variants where upstream values fell below 4.5:1).

- Preserve user-selected layout theme on update (`install.py`, `sync_appearance.py`, `APPEARANCE.md`, `tests/test_install.py`): `sync_appearance.py` (`plan()`) and `install.py` (`update()`) now keep valid user-selected themes in `layouts/PA-*.json` (built-in presets `graphite`/`ink`/`moss`/`paper` and existing `themes/*.json` files) across updates and `appearance.local.json` synchronization so Herdr does not reset the layout or `.state` theme choice back to ProdAdvice (`PA-*-Night`/`PA-*-Day`), falling back to ProdAdvice only on fresh install, when a layout has no `theme`, or when the selected theme no longer exists.

- Limits panel alignment (`prodsovet` `limits-ui.js`): content-measured agent name (`Agent`/agent labels), percentage (`justify_end`, capped at `999+`/`<0%` with full tooltip), and reset-countdown columns unified via `on_size_change` max width across all rows and `5H`/`7D` columns so `flex_1` bars stay equal and grow on stretch, automatically hiding the reset column on narrow panels (keeping reset in tooltip) and showing dim `–` placeholders when percentage or reset time is absent.

## 0.7.0-linux.2 (2026-12-16)

- Bundled Catppuccin & Tokyo Night themes (`themes/*.json`, `manifest.json`, `licenses/`, `NOTICE`, `tests/test_theme_matrix.mjs`): added 8 full Herdr themes (with `ansi` 0–15, `selection`, `cursor`, and all semantic UI `colors`) installed automatically via `install.py` — **Catppuccin** (`Catppuccin Latte`, `Catppuccin Frappe`, `Catppuccin Macchiato`, `Catppuccin Mocha`; MIT, from `catppuccin/palette` / `catppuccin/ghostty`) and **Tokyo Night** (`Tokyo Night`, `Tokyo Night Storm`, `Tokyo Night Moon`, `Tokyo Night Day`; Apache-2.0, from `folke/tokyonight.nvim`). Added `licenses/Catppuccin-MIT.txt`, `licenses/TokyoNight-Apache-2.0.txt`, attribution in `NOTICE`, and WCAG >= 4.5:1 primary-text contrast assertions across all 12 repo themes in `tests/test_theme_matrix.mjs` (keeping terminal colors authentic while deepening `Tokyo-Night-Day` UI `foreground`/`muted`/`accent` tokens where upstream inverted surfaces fell below 4.5:1).

- Cross-theme support & color literal guard (`filesystem.js`, `prodsovet`, `my-files`, `file-tab`, `find`, `session_fork`, `verify.py`, `tests/test_theme_matrix.mjs`): removed hardcoded UI colors (`KIND_COLORS` in `filesystem.js`, `MARK` in `space-colors.js`/`spaces.js`, `#000000` tile letters in `spaces.js`/`picker.js`/`project-ui.js`, `#000000a0`/`#ffffff` video badge in `md-preview.js`, and non-theme brand/agent/pane tints in `main.js`, `agency.js`, `project-ui.js`, `palette.js` whenever a non-PA theme is active via `settings().theme_dark`/`theme_light`); added `safeTheme()` and `contrastText()` in `filesystem.js` so partial themes (such as `win98.json`) and 8-digit hex themes (such as `atom-one-dark`) render safely with high-contrast text; fixed missing `panes` import in `picker.js`; added a hardcoded-color check to `verify.py` and a full cross-theme render matrix test (`tests/test_theme_matrix.mjs`).

- Limits panel & theme colors (`filesystem.js`, `prodsovet`, `find`, `my-files`): add a shared `alpha(color, hexAlpha)` helper handling `#rgb`, `#rrggbb`, `#rgba`, `#rrggbbaa` (multiplying alphas), and safe non-hex fallbacks across all mods to fix crashes with 8-digit theme colors (such as `#ffffff24`); normalize ms/s reset timestamps, render expired windows as `0%` without a trailing plan tick or stale reset text, fix `7D` clipping via `.overflow_y_scrollbar()` and equal `5H`/`7D` flex columns, and preserve UI-language weekdays in `resetIn`.

- Limits panel (`prodsovet` `limits-ui.js`, `limits-config.js`): show each window's reset countdown (`resetIn`, muted `t.dim` at `limits.body` size) inline to the right of the percentage, shorten the `antigravity` label to `Agy` with a compact `48 px` agent column, and stretch the plan/fact bar (`flex_1`, `min_w(16)`) using `on_size_change` so fill and plan tick scale with the panel width while omitting the reset node when `resets` is absent.

- Standalone limits & providers block (`prodsovet` `limits-ui.js`, `limits-service.js`, `limits-config.js`, `limits.py`, `main.js`, `layouts/PA-Advanced.json`, `layouts/PA-Light.json`, `appearance_profiles.json`): moved agent rate limits (`Claude`, `Codex`, `Antigravity` from enabled `limits.local.json` sources + config) and spending/token usage providers out of the bottom `Status` bar into a dedicated collapsible right-side block (`#limits`) that remains visible even when `#panel` (`Files`/`Changes`/`GitHub`/`Issues`) is hidden (`12–13 px` typography, plan/fact mini-bars, reset time in tooltip, single 180 s shared poller cached in `shared("prodsovet.limits.v1")`, collapsed state persisted in `shared("prodsovet.limitsCollapsed")` and `localStorage`). Added pluggable provider adapters (`closerouter` plus read-only `hermes-local` reading numeric token counts and estimated costs for `D`/`7D`/`30D` from `sessions` in `~/.hermes/state.db` without keys, network, or message text) configured via auto-created `~/.config/herdr-app/data/prodsovet/limits-panel.json` (`$HERDR_APP_HOME`).

- Session naming (`prodsovet` `session-names.js`, `session-rename.js`, `agents.js`, `file-tabs.js`, `file-tab-menu.js`, `sub-menu.js`, `main.js`, `picker.js`, `archive.js`): right-clicking any session card (`PROJECTS`, `SESSIONS`, or child helpers via `sub-menu`) offers `Rename` / `Переименовать` and `Reset name` / `Сбросить имя` using a focused `Input` dialog (`Enter` to save, `Esc` to cancel, empty string resets to auto-title; trimmed, capped at `60` characters). Custom names persist in `shared("prodsovet.sessionNames.v1")` by terminal `address` and show identically across cards, tooltips, project tabs, pane headers, quick switcher (`picker`), waiting tooltip, and archive; tab double-click and tab menu `Rename` edit the lead session directly instead of keeping a separate manual name (for split tabs, each pane can still carry its own name while the tab shows the lead session).

- Roles (`prodsovet` `roles-model.js`, `open-project.js`, `projects.js`): added a third **Reviewer** (`reviewer`, `REV` / `РЕВ`) role to the model, `OPEN PROJECT`, and the `SESSIONS` card badge cycle (`inherit -> orchestrator -> helper -> reviewer -> null`), keeping existing `roles.json` files compatible. Updated generated `roles-rules.md` with delegated routine-approval rules for orchestrators, a `reviewer` section (`PASS`/`FAIL` verdicts without project edits), and a common **Cleanup after task** (`Уборка после задачи`) section.

- Tab bar (`prodsovet` `file-tabs.js`, `tab-drag.js`): added smooth project tab reordering when more than one tab is open in a space. Dragging past a `5 px` threshold detaches a floating ghost tab (`#tab-drag-ghost`) tracking the pointer while same-space siblings slide smoothly aside via native `.spring("left")`, settles onto the target slot with a `150 ms ease-out` transition before committing `tab.move` (avoiding post-move double-bounce), cancels smoothly back to the original slot when returned or dropped outside the strip, enforces single-space (`owner`) bounds, and preserves click, double-click rename, close button, context menu, and `scroll_to_item`.

- Mascots (`prodsovet` sidebar & `zoo`): replaced `antigravity-*.png` and `hermes-*.png` (`2048×128`, `16` frames)
  with crisp pixel-art strips matching the Claude (`Clawd`) aesthetic and frame timing (`4 px` working hop +
  sparks, `4 ON / 4 OFF` `!` in `blocked`, looping double-bounce with cyan checkmark in `done`, `4/4` `3 px`
  breathing + `Zzz` in `idle`). Agy uses the Classic Official rainbow arch from AgyPet (MIT, `licenses/AgyPet-MIT.txt`)
  and now loops in `done`; Hermes uses an original `32×32` pixel Nous Girl bust with status headband (`licenses/NousResearch-MIT.txt`).

- Sidebar (`AGENTS` / `PROJECTS` / `SESSIONS`): expanded blocked main session cards show inline `Yes` / `No`
  (`Да` / `Нет`) permission buttons beside `NEEDS YOU` / `ЖДЁТ ТЕБЯ` when background classification confirms a
  clear one-time approval prompt (`Allow once` / `Yes` vs explicit `No` / `Deny`, never `always` / session-wide
  options and never free-form `AskUserQuestion` or ambiguous menus). Classifications stay in RAM keyed by
  `(address, since)` without synchronous `render()` screen reads or disk/log persistence; clicking verifies
  the terminal is still live and blocked, re-reads the screen to confirm the prompt signature matches, and sends
  the response via `hc keys` (supporting both local and `<machine>/` remote targets) while isolating clicks
  from card focus and drag-and-drop.

- Sidebar (`PROJECTS` / `SESSIONS`): hovering the `NEEDS YOU` / `ЖДЁТ ТЕБЯ` label on an expanded session card or the
  `Needs you` / `Ждёт тебя` pill on a sub-agent row opens a narrow wrapped `Popup` after a configurable delay
  (default 200 ms) showing what the agent is waiting for (`Allow: <command>` / `Question: …` / meaningful tail lines),
  read lazily only on hover via `terminalRows` with an `hc read <addr> --json` fallback for unattached tabs,
  pane-less sub-agents, and remote machines. Secret-like tokens (`Bearer`, `*TOKEN*=`, `*KEY*=`, `*SECRET*=`,
  `*PASSWORD*=`, JWTs, long base64/hex) are masked as `***`, previews stay in memory only, and preferences live in
  read-only `~/.config/herdr-app/data/prodsovet/config.json` (`needsYouTooltipDelayMs`, `needsYouTooltipMaxChars`).

- Status bar: clicking `! WAITING N` / `! ЖДУТ N` cycles through all blocked sessions via `agent.focus`
  (oldest waiting first by `since`, falling back to name and address; starting after the currently focused
  waiting session or the last shown one, wrapping around). Both the badge counter and the cycle list now
  include blocked/error pane-less sub-agents (matching the SESSIONS view) as well as pane-owning agents,
  across spaces and remote machines.

- PA-Advanced: user-assigned agent roles (`orchestrator` / `helper` / unassigned) stored in
  `~/.config/herdr-app/data/prodsovet/roles.json` (with generated rules in `roles-rules.md` beside it, both written
  atomically via compare-and-swap with a key-level operation queue). Defaults apply per agent type (`claude`, `agy`,
  `hermes`, `codex`, and other program keys, falling back to OSC 7501 `app` for generic keys); per-project overrides
  use the canonical physical repository/folder key (`HOME` and remote machines never store project overrides; an
  explicit `null` disables the default for that project). Added section `03 ROLES` before `04 FOLDER` in `OPEN PROJECT`
  and a project-role toggle pill on `SESSIONS` cards.
- PA-Advanced: `inspectCheckout` now recognizes Russian Git "not a git repository" output alongside English so
  non-Git folders resolve as `"folder"` instead of `"unavailable"`.

- PA-Advanced: an ARCHIVE tab next to PROJECTS and SESSIONS. It keeps closed sessions and terminals for 90 days:
  a closed tab or pane, a closed space, an agent's `/exit` (seen while the Herdr window is open), a crash or
  restart. Terminals Herdr's core already remembered as finished are imported too. Each card shows the agent,
  name, project and branch, when it closed and why when that is known. "Resume" reopens it: Claude Code, Antigravity
  and Hermes continue the same conversation (`--resume <id>`) with the original long-lived flags in its last folder;
  without a found id the agent starts afresh there; a plain terminal opens a new shell there. "Hide" moves a card to
  "Hidden"; nothing is removed from Herdr's core. Sub-agents fold under their parent's card. The session id comes from
  the agent's own local metadata (see ACCESS.md); an id found only by folder and time is marked as possibly inexact.
  Each card also states by its badge whether the action continues the conversation (`?` if matched from history),
  starts afresh, or opens a terminal.

## 0.7.0-linux.1 (2026-12-08)

First release of the Linux edition (cpa-jedi/herdr-prodsovet-linux), based on v0.7.0.

- Status bar: CloseRouter spending for Hermes Agent users (opt-in `"closerouter": true`): the account's charged
  cost for today (D), 7 and 30 days (7D, 30D) and the balance, from CloseRouter's own billing with Hermes' key;
  tokens per period on hover.
- Personal appearance in `appearance.local.json` (for example a larger status strip: text size and row height),
  laid over a profile, applied again after every install and update and not counted as a hand edit.
- Linux support, tested on Linux Mint 22.3 (Cinnamon, X11) with Herdr App 0.1.20. The installer accepts Linux,
  names missing programs and merges `keys.linux.json` (the Windows keys without `Ctrl+T`, which shells and fzf use).
  Clipboard through `wl-clipboard`, `xclip` or `xsel`; files open with `xdg-open` and show in the file manager
  through its D-Bus `FileManager1` interface; rename never overwrites (`renameat2`); Trash through `gio trash`
  (or trash-cli, kioclient). The real VS Code and Obsidian icons come from their `.desktop` entries, and the
  Markdown preview draws pictures. Session fork works with Claude Code, and Antigravity sessions are named after
  their conversation (read from `/proc`).
- Claude limits can come from Claude Code's own status line on every system: `claude-statusline.py` keeps the
  numbers Claude Code gives it, with no token, and `limits.py` reads them first. The Keychain source stays
  macOS-only and is used only without them. See ACCESS.md.
- Without Codex, Changes suggests the commit subject through Claude Code (`claude -p` with Haiku, no tools,
  MCP servers, settings or hooks).
- "Open project" offers "Choose…" instead of "Finder…" outside macOS.

## 0.7.0 (2026-11-26)

- Drag a file or folder from the file tree, or an open file by its name in the editor, onto a terminal to paste its
  path. A local file dropped onto a terminal on another machine is copied there by Herdr. The "@" button on a
  selected tree row and "@ to agent" in the editor are gone; Enter in the tree still sends the path to the agent.
- A file tab reloads on file events from its folder; drafts are kept, an old watch is cancelled
  when the file moves, a failed watch retries and remote files keep polling.
- Changes ignores diff previews, commit results and commit suggestions that arrive for another space or checkout.
  The file tree cancels its previous folder watch when switching locations or closing the panel.
- macOS: Antigravity sessions are named after their conversation in the sidebar, tabs and pane headers (read from
  the local conversation locks and store with `lsof` and SQLite). Names you gave a tab are kept.
- Sub-agents: a detached worker in another space can return to its parent from its card or tab menu; an idle or
  finished sub-agent shows no status marker. The return action names the parent.
- Tab and session names drop the status glyph or spinner an agent puts before its title, and a bare core id
  (`t119`) falls back to the program name.
- Project scans run at most six checkouts at a time and merge overlapping refreshes.
- A malformed saved preference is reset on its own; the other panel preferences survive.
- Issues opened from the saved list use the active context.
- Status bar now supports Antigravity subscription limits (`AGY` 5h/7d windows) alongside Claude and Codex, opt-in via `"antigravity": true` in `limits.local.json` (or `--with-limits` on macOS and Windows) using `agy -p /usage --output-format json`.
- Antigravity and Gemini terminals show a green dot moving back and forth while working, with a pale green outline around the focused terminal.
- Working Google agents and their sub-agents share a green spinning ring indicator in the tab bar, sidebar and tab picker. Detached workers keep their parent's indicator.
- Antigravity's flask stands on both boots. It taps one toe as turquoise liquid bubbles, shows an amber exclamation mark when it needs input, and drains to a still green pool when a turn finishes. The resting flask has closed eyes and lavender liquid.
- Docs: English README (Russian in README.ru.md), the Gallery card is now "ProdAdvice Advanced (PA-Advanced)" with
  a new description and preview, and the install steps pin the release tag and explain how the package installer adds the themes and key bindings.

## 0.6.0 (2026-11-20)

- PA-Advanced: an Issues panel next to Files, Changes and GitHub (button "Issues" above the panel). It lists the
  repository's issues (open/closed, mine, GitHub search), shows one with its comments, and creates, edits, comments,
  closes (second click) or reopens issues, toggles labels, assigns you, and pastes an issue into the agent. Uses `gh`.
- Open project fills in the chosen computer's home folder, so Open (or Enter) works right away; another folder
  can still be typed in or picked in Finder.
- Open project drops the footer that repeated the chosen session; the sidebar's Open button is now a single
  frameless Finder-style folder icon.
- Sub-agents in the sidebar tree can be managed: hover shows Detach to a tab (or Send back for a detached one)
  and a menu; right-click opens the same menu with Peek/Show, Detach right or below, and Stop (asks with a second click).
- The commit message is suggested only while the Changes panel is on screen and the window is in front, so a hidden
  panel no longer spends model quota; showing it again catches up.
- Claude Code no longer shows as working forever after its turn ends while background shells it started (a dev
  server) keep running: a report of only "N shells still running" counts as done, with the done sound (and a
  notification where agent toasts are shown), until you look at that agent; then it is idle. Sidebar, tabs, pane header and status bar agree.
- A file tab reloads a file that another program changed on disk (when the tab has no unsaved edits), so a generated
  document no longer shows stale text or a stale preview.
- Markdown preview in a file tab now draws pictures: `![alt](path)`, `<img>`, `<figure>` with a caption, and
  `<video>` as a still frame with a play badge. Paths may be relative to the file, absolute, `~/`, `file://`
  or `https://` (downloaded once into `data/md-preview`). macOS only; Windows and remote files keep the text preview.

## 0.5.0 (2026-11-17)

- PA-Advanced: a drop line no longer shows on hover after a click on a
  row's fold, `+` or pin button.

- Windows project identities ignore path case and separator differences, including UNC paths; reopening a project reuses its existing Space.
- Package validation checks raw bytes to reject CRLF line endings.

- **Windows support.** `py install.py --apply` installs the same five mods and
  two layouts on Windows 10/11 with Herdr's Windows key conventions
  (`keys.windows.json`: Ctrl+Shift instead of Cmd, Ctrl+S in the editor,
  Delete for the Recycle Bin in the file tree).
- Windows: Recycle Bin, Explorer, clipboard and "open in default app" through
  the Windows API (`mods/my-files/system.py`, `file-ops.py`); no shell strings.
  Programs and scripts are not opened from the file tools.
- Windows: paths with `\` and drive letters work across the tree, editor tabs,
  search, project grouping (Git's `C:/x` and Herdr's `C:\x` are one checkout)
  and the managed worktree folder.
- Windows: Python is found as `py -3` (not the Store's `python3` stub) and runs
  in UTF-8 mode; Russian messages from the helpers are no longer garbled.
- Commit suggestions read the diff in the helper instead of passing it in
  argv, which would pass Windows' command line limit.
- Claude limits stay macOS-only; on Windows `--with-limits` enables Codex only.
- Go to folder keeps the normalized path; a typed `C:\x/y` matches the tree.
- A file tab that starts before Herdr lists its pane (seen on Windows) looks
  for its tab again, so renames, moves and Trash reach the open editor.
- Session fork on Windows: when the pane's process is Claude Code's launcher,
  the session of its one child process is used (found through the process
  tree, never by age); npm Codex running as `node.exe` is recognized.
- Find: Cmd/Ctrl+Enter no longer also opens the file in a tab, and "to agent"
  and "in app" finish before the popup closes (closing it cancelled the slower
  Windows clipboard and open helpers).
- `.gitattributes` keeps LF line endings on every checkout (Herdr and the
  installer compare files byte for byte); `verify.py` refuses CRLF files.
- Installer receipts always use `/` in file names.

## 0.4.0 (2026-11-16)

- Layouts renamed: ProdAdvice → **PA-Light**, ProdAdvice2 → **PA-Advanced**
  (recommended). Themes `PA-*-Night` / `PA-*-Day`. Former names still work and
  `install.py --update` moves an existing install over.
- PA-Advanced: one PROJECTS / SESSIONS sidebar instead of Spaces + Workshop.
  Projects with their worktrees on a rail, the current session lit on it,
  machine sections, drag to reorder, Sessions sorted by status or by hand.
- Open project dialog (Cmd+N): computer → first session → folder.
- Session menu (+) per project or worktree; unified top tabs per checkout.
- GitHub panel; neutral selection; solid fold arrows; agent icons and mascots.
- "Open in" shows the installed VS Code / Obsidian icons (converted locally,
  no logo shipped).
- `install.py --update`: updates an earlier install, keeps layouts Herdr wrote
  window state into and `limits.local.json`, refuses on edited package files.
- Tested with Herdr 0.1.16.

## 0.3.0

- First public package: ProdAdvice and ProdAdvice2 layouts, files, editor,
  search, conversation forks, opt-in limits.
