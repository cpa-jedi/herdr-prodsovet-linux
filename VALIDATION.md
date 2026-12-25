# Validation record

## Unreleased: Project roles menu and dialog live check (2026-12-25)

Linux, Herdr App 0.1.21 in an isolated Xephyr window (`PA-Advanced`, separate
`HOME`/`HERDR_APP_HOME`, plain shell terminals, two Git repos with one linked
worktree, one plain folder, and a `roles.json` entry with an uninstalled agent).

- Live checks `a–f` passed via `xdotool` and inspected screenshots with zero
  errors in `herdr-app status`: right-click menu items (including
  `Remove worktree` only on the linked checkout and no worktree items on the
  plain folder), arrows/Enter/Esc, `Rename`, `New worktree`, and `Open worktree`
  dialogs, `ROLES` dialog scrolling and dim-to-solid `Save`, home-folder EN/RU
  text fix, saving edits without adding spaces/tabs, 3 s external `roles.json`
  refresh preserving unsaved edits and merging both on `Save`, slow typing and
  cursor stability plus full model deletion across 2 s refreshes, and
  `OPEN PROJECT` blocks. Not checked live: remote space menu, clicking `Close`
  or `Remove worktree`, dark theme, running agents, Wayland, macOS, Windows.

## Release v0.7.0-linux.9 (2026-12-25)

On Linux (Python 3.12.3, Node.js v26.8.1).

- `python3 -I -B verify.py`: PASS, 163 Python tests (`OK (skipped=6)`), all Node
  suites passed.
- Temporary homes with stub built-in mods: a clean `--apply` installed 208 files
  and 38 themes.
- Update from tag v0.7.0-linux.8: 38 themes, 0 files removed, the chosen themes
  kept; hand-made copies of the 26 `extras/themes` files, identical to the
  package's, caused no `Name collision`. A second update wrote nothing.
- Update from tag v0.7.0-linux.7 with `Solarized-Dark` chosen: the choice kept.
  Updates from tags v0.7.0-linux.1 to linux.6 also kept the chosen theme.
- Through linux.8 (from linux.7, `Solarized-Dark` chosen): linux.8 switched to
  `PA-Advanced-Night`, and linux.9 does not switch back.
- Timings of drawing Settings > Look in a separate Herdr App 0.1.21 window (X11,
  Xephyr, 38 themes): median 44–48 ms, maximum 90 ms, against Herdr's limit of
  50 ms. With `layouts()` called only once: median 17–25 ms, maximum 33 ms.
- Not checked: Wayland, macOS, Windows.

## Release v0.7.0-linux.8 (2026-12-24)

On Linux (Python 3.12.3, Node.js v26.8.1).

- `python3 -I -B verify.py`: appearance profiles synchronized, package structure,
  JSON, module copies and privacy scan PASS, 163 Python tests (`OK (skipped=6)`),
  all Node suites passed; the theme matrix still covers the 38 themes in
  `themes/` and `extras/themes/`.
- Temporary homes with stub built-in mods: a clean `--apply` installed 182 files
  and 12 themes.
- Update from tag v0.7.0-linux.7 (38 themes): 26 themes removed, the ones now in
  `extras/themes/`; `win98`, `atom-one-dark`, `settings.json`, `shared.json`,
  `keys.json` and `appearance.local.json` unchanged. With `Solarized-Light` and
  `Dracula` chosen in PA-Advanced, it switched to `PA-Advanced-Day` and
  `PA-Advanced-Night`. In PA-Light the chosen `Catppuccin-Latte` stayed and the
  removed `Catppuccin-Frappe` became `PA-Light-Night`. A second update left every
  file as it was.
- Herdr App 0.1.21 in a separate window (X11, Xephyr, own home and core),
  updated from linux.7 with removed themes selected: it started on PA-Advanced
  without errors. With the 12 themes plus `win98` and `atom-one-dark`, 60 openings
  of Settings > Look (124 renders) and 60 theme changes with `app.theme`
  (60 renders) had 0 interrupted renders; median/max 25/46 ms and 31/44 ms.
- Control in the same window with the 26 other themes copied back: 18 of 123 and
  17 of 61 renders were interrupted.
- Renders were counted by log lines added to the test window's copy of the
  Settings screen. Zoom 1.2, dark appearance, a single machine; the 50 ms limit
  is Herdr's, so a slower or busier computer has less margin.
- Not checked: a layout of your own that names a removed theme, Wayland, macOS,
  Windows.

## Release v0.7.0-linux.7 (2026-12-24)

On Linux (Python 3.12.3, Node.js v26.8.1).

- `python3 -I -B verify.py`: appearance profiles synchronized, package structure,
  JSON, module copies and privacy scan PASS, 163 Python tests (`OK (skipped=6)`),
  all Node suites passed.
- Temporary homes with stub built-in mods: a clean `--apply` installed 208 files
  and 38 themes; no layout names `font`, `font_size` or `ui_font`.
- Update from tag v0.7.0-linux.6 (18 themes) after choosing other themes in both
  layouts: 30 files written, 38 themes, the chosen themes kept, the font fields
  gone, the earlier layouts kept as `….json.before-update`; a second update wrote
  nothing. `appearance.local.json` with `Avenir Next` put that font back.
- Fonts were checked in a separate Herdr App 0.1.21 window (below) and work in
  the maintainer's installed window.
- Not checked: the 20 new themes one by one in a running window, Wayland, macOS,
  Windows.

### Fonts from Settings (2026-12-23)

Linux, Herdr App 0.1.21 in a separate window (X11, Xephyr) with its own home,
core session and plain shells.

- Before: with `Andale Mono` 22 chosen in `settings.json`, PA-Advanced stayed at
  14 px (38 x 86 cells); removing the font fields from the layout applied it.
- After `install.py --update --apply` over the old layout: the terminal showed
  Andale Mono 22 (27 x 53), the chosen `graphite` theme was kept, and a second
  sync and update wrote nothing.
- The open file editor changed with the terminal font, the panels with
  `ui_font`, and PA-Light showed the chosen font and size. Without a choice the
  terminal was back at JetBrains Mono 14 (38 x 86).
- `terminalSize: 18` in `appearance.local.json` won over Settings and survived
  an update; `--check` passed; deleting the file released the layout again.
- Not checked: clicking through the Settings screen (values were written to
  `settings.json`), Wayland, macOS, Windows.

### Add 20 color themes (10 dark, 10 light) (2026-12-23)

On Linux (Python 3.12.3, Node.js v26.8.1).

- `node --experimental-vm-modules tests/test_theme_matrix.mjs`: `65 theme matrix tests passed (65 themes across PA-Advanced and PA-Light)` — `7` built-in presets, all `38` repo `themes/*.json` (`18` existing + `10` new dark + `10` new light), and `20` user themes, validating `1784` color attributes per theme and WCAG >= 4.5:1 contrast across terminal `foreground`/`background`, UI `colors.foreground` on all 8 surface tokens (`canvas`, `chrome`, `background`, `surface`, `popover`, `raised`, `hover`, `selected`), `muted`/`background`, `accent_foreground`/`accent`, and `solid_foreground`/`solid`.
- `python3 -I -B -m unittest discover -s tests -p test_install.py -v`: `Ran 29 tests ... OK` (installs all 38 themes without changing the user's selected theme).
- `python3 -I -B verify.py`: `Appearance profiles are synchronized.`, `Package structure, JSON, module copies and privacy scan: PASS`, `Ran 160 tests ... OK (skipped=6)` (Windows/macOS-only), all 24 Node suites passed (`All package checks passed.`).
- Not checked live in this worktree step: visual appearance of the 20 new themes inside a running Herdr GUI window.

## Release v0.7.0-linux.6 (2026-12-23)

- AFK Mode and the `TASKS` panel project switch were checked in a separate
  Herdr App 0.1.21 window (Linux, X11, Xephyr) with a stub agent.
- AFK Mode was not checked with a real agent, or on Wayland, macOS or Windows.

### TASKS panel backed by BACKLOG.local.md (2026-12-22)

On Linux (Python 3.12.3, Node.js v26.8.1).

- `python3 -I -B verify.py`: package structure, JSON, module copies, privacy scan, hardcoded JS color literal guard, 139 Python unit tests (`OK (skipped=6)` Windows/macOS-only), and all 21 Node suites (including new `tests/test_tasks_panel.mjs` with `9` tests covering all checkbox markers `-[ ]`/`- [ ]`/`-[~]`/`- [~]`/`-[x]`/`- [X]`, case-insensitive `x`, legacy `(в работе, …)` prefix, `(выпуск <tag>)` suffix, sections and fenced code blocks, byte-preserving single-line status/release edits, moving completed tasks into `## Сделано` and creating missing sections, appending into `## Новые` with CRLF preservation, missing-file template creation, non-git / no-folder states, UI rendering with `Сделано` collapsed by default, status cycle, inline release editing, `file-tabs.js` `workspace.panels` migration and open-task counter badge, zero `InputState.new` / `setShared` / `cx.notify` calls in `render()`, external modification conflict reload without overwrite, and `watchFolder` reload without render timers; and `45` themes in `tests/test_theme_matrix.mjs` validating `1772` color attrs per theme across `PA-Advanced` and `PA-Light`), `All package checks passed.`
- Personal username / home path scan (`git grep`) exited `1` (no matches); `git diff --check` exited `0`.
- `CHECKSUMS.sha256` was updated for the 11 files added or touched by this task (5 unrelated entries already differed on base `941e6a0`).
- Not checked live in this worktree step: interactive rendering inside a running Herdr GUI window (assessed after merge and install).

### OPEN PROJECT multi-role toggles, per-role models and sidebar display (2026-12-22)

On Linux (Python 3.12.3, Node.js v26.8.1).

- `python3 -I -B verify.py`: package structure, JSON, module copies, privacy scan, hardcoded JS color literal guard, 139 Python unit tests (`OK (skipped=6)` Windows/macOS-only), and all 20 Node suites (`72` tests in `tests/test_projects.mjs`, adding HPS-A56 coverage for multi-role toggles, `Unassigned` clearing roles and collapsing model rows, suggestion chip fill, effort toggle-off on second click, `hermes` having no effort buttons, single role without model saving as a string, invalid model blocking save and space open without writing, prefill from saved project entry without overwriting user-edited drafts, deleting a saved override by toggling off its only role, first-session `argv` via `launchSpec` with/without flags and remote unchanged, preview caption `Откроется с: Claude · claude-opus-5-6 · high`, sidebar `+N` badge with full models tooltip, single non-orchestrator role for a parented terminal vs `+2` when two non-orchestrator roles remain, and multi-role clicks / `verifyAndCycleProjectRole` returning `{ ok: false, reason: "multi" }` without writing; `45` themes in `tests/test_theme_matrix.mjs` validating `1766` color attrs per theme including the new model input, effort buttons, and suggestion chips across `PA-Advanced` and `PA-Light`), `All package checks passed.`
- Personal username / home path scan (`git grep`) exited `1` (no matches); `git diff --check` exited `0`.
- `CHECKSUMS.sha256` was updated for the 8 files touched by this task (5 unrelated entries already differed on base `fa7a579`).

### Several roles per agent and a model per role (2026-12-22)

On Linux (Python 3.12.3, Node.js v26.8.1).

- `python3 -I -B verify.py`: package structure, JSON, module copies, privacy scan, hardcoded JS color literal guard, 139 Python unit tests (`OK (skipped=6)` Windows/macOS-only), and all 20 Node suites (`25` tests in `tests/test_roles.mjs`, covering roles.json v1 read -> v2 write without loss, single-role object -> string, role order/dedup, models only for own roles, invalid model/effort -> `corrupt` with `invalid-model`/`invalid-effort`, `resolveRole` `roles`/`models`/primary role, `applyOperations` with objects, click cycle `multi` without write and model preservation, and new rules; `6` tests in `tests/test_agent_launch.mjs`, covering `MODEL_FLAGS`/`EFFORTS`/`MODEL_SUGGESTIONS`, `withModelFlags` for all five agents, missing model, invalid effort/model, unknown agent, and `launchSpec`), `All package checks passed.`
- Personal username / home path scan (`git grep`) exited `1` (no matches); `git diff --check` exited `0`.
- `CHECKSUMS.sha256` was updated for the 10 files touched by this task (6 unrelated entries already differed on base `b5b0068`).

### Codex session guard & hard stop after 4 review rounds (2026-12-22)

On Linux (Python 3.12.3, Node.js v26.8.1).

- `python3 -I -B verify.py`: package structure, JSON, module copies, privacy scan, hardcoded JS color literal guard, 139 Python unit tests (`OK (skipped=6)` Windows/macOS-only; `tests/test_limits_panel.py` covers `codex_heavy_sessions_with_meta` threshold, 15-minute activity window, exact boundary with `last_token_usage`, `warn_tokens=0` disabling, config validation, strict `{cwd, tokens, since, session}` fields without chat text, `codexHeavyStartedMs`, and `limits.py --panel-config` opt-in gating; `tests/test_team_tools.py` covers `agent-limits.py codex` marking heavy active sessions with `⚠` while leaving exit codes unchanged, idle/disabled sessions unmarked, and window-spanning session totals), and all 19 Node suites (`13` tests in `tests/test_limits_ui.mjs`, covering `codexSessionWarnTokens` config, zero-layout-impact `⚠` icon beside `Codex` with no `limits-codex-heavy-*` rows, unchanged name-column width and row layout with/without `codexHeavy`, exact Russian/English tooltip with project/path/terminal/sent status, soft handoff notification text, doublings `5M`/`10M`/`20M`, pre-send persistence, `75 s` send timeout, unreadable/corrupt/unwritable `codex-guard.json`, physical `cwd` + `120 s` launch-window `created_ms` matching, live non-self parent requirement, and `hc` failures/invalid JSON/exceptions without crashing; `19` tests in `tests/test_roles.mjs`, covering separate per-round review files, one reviewer session per round, mandatory stop after round 4, "out of round" reviewer findings, and Codex guard guidance), `All package checks passed.`
- No real `hc send` calls were made in tests; all `hc` interactions used stubbed handlers. No conversation text from Codex logs was read.
- Personal username / home path scan (`git grep`) exited `1` (no matches). `CHECKSUMS.sha256` was updated for the 15 files touched by this task (6 unrelated entries already differed on base `0c5a517`).

### CloseRouter spend per key (2026-12-22)

On Linux (Python 3.12.3, Node.js v26.8.1).

- `python3 -I -B verify.py`: package structure, JSON, module copies, privacy scan, hardcoded JS color literal guard, 137 Python unit tests (`OK (skipped=6)` Windows/macOS-only; `tests/test_closerouter.py` covers `by_api_key` / `by_key` / `api_keys` / `rows` / custom container parsing, unrecognized `/usage?group_by=api_key` or `/keys` shapes and `/keys` or grouped `/usage` failures omitting `keys` while keeping account totals, `/v1/keys` `name`/`label`/`title` lookup, `…` + 4-character id tail for longer unnamed ids, `key N` fallback for short `<=4`-char unnamed ids, masking unsafe labels matching known full ids / the auth key / `sk-` or `cr-` prefixes / 24+ spaceless characters, duplicate row summing, preserving tiny positive spend and exact `30D` sorting, ignoring non-numeric/bool/NaN/Infinity `cost`, dropping overflowed key sums with strict `json.dumps(..., allow_nan=False)`, and hiding zero-`30D` keys), and all 19 Node suites (`11` tests in `tests/test_limits_ui.mjs`, including compact per-key rows with truncating names, fallback totals row without keys, and token summary moved to the CloseRouter tooltip), `All package checks passed.`
- No real CloseRouter keys were read and no live CloseRouter API requests were made; all tests use stubbed `fetch`.
- Personal username / home path scan (`git grep`) exited `1` (no matches). `CHECKSUMS.sha256` was updated for the 7 files touched by this task (`verify.py` does not check it; 8 unrelated entries already differed on base `13935da`).

## Unreleased: Check project Git identity once in background tasks (2026-12-21)

On Linux (Herdr 0.1.21, Python 3.12.3, Node.js v26.8.1).

- Before (HPS-R21, approximately 3 minutes): three abandoned PROJECTS renders, with Git identity sync taking 263, 266 and 229 ms at approximately 60-second intervals; a completed render reached 172 ms. Herdr's render budget is 50 ms.
- After (HPS-A49, four-minute live measurement using the same temporary instrumentation and 12 spaces / 13 agents / 35 panes): completed PROJECTS render maxima per logged interval were 24, 36, 31, 32 and 30 ms; zero logged renders over 50 ms, zero abandoned spans, and no project sync samples over 20 ms. The probe logs only samples over 20 ms and flushes maxima once a minute. Archive timer/task peaks of 86 and 85 ms occurred outside render. The temporary instrumentation and its log were removed and the clean build reinstalled.
- `python3 -I -B verify.py`: 122 Python tests, `OK (skipped=6)`, all 19 Node suites including 69 project tree tests and 18 role tests, `All package checks passed.` Project regressions cover no time-based refresh, no exec in render, live pane and space branches, folder-to-Git discovery, 1/5/15/15-minute backoff, and two concurrent checkout checks.
- `herdr-app check` passed on all five mods; the native checker reported reload-stranded task warnings while reloading other mods.
- Personal username / home path scan (`git grep`) exited `1` (no matches); `git diff --check` and `sha256sum -c CHECKSUMS.sha256 --quiet` passed.

## Unreleased: Team rules for every role and shared team tools (2026-12-18)

On Linux (Python 3.12.3, Node.js v26.8.1).

- `python3 -I -B verify.py`: package structure, JSON, module copies, privacy scan, hardcoded JS color literal guard, 122 Python unit tests (116 passed, 6 skipped Windows/macOS-only; `tests/test_team_tools.py` covers `hc-approve.py` decisions, safe roots from a Git project and its worktrees without a hardcoded folder, broad-root filtering for `HOME`, `/` and their symlinks across `--root`, `TMPDIR`, Git and defaults, and relative write/delete paths resolved against terminal `cwd` plus `..` rejection when `cwd` is unknown; and `agent-limits.py` verdicts, Codex session list, shared Codex/OpenAI windows on the Hermes row including single-agent `hermes`, and regression checks that `claude()` / macOS Keychain `security` and `closerouter()` are never called), and all Node suites passed (`18` role tests in `tests/test_roles.mjs`, including the new orchestrator, reviewer, helper, limits and tools rules in the generated `roles-rules.md`).
- `herdr-app check` passed on all five mods.
- `python3 -I mods/prodsovet/team/agent-limits.py` exited `0` and printed one row per agent (Claude 5H 17% / 7D 47% `GO`, Codex 5H 85% / 7D 47% `STOP`, Antigravity 5H 25% / 7D 86% `STOP`, Hermes 5H 85% / 7D 47% sharing the OpenAI limit `STOP`) plus the Codex sessions of the current 5-hour window; `python3 -I mods/prodsovet/team/agent-limits.py hermes` printed the shared OpenAI windows and exited `1`.
- Personal username / home path scan (`git grep`) exited `1` (no matches).
- Updated `CHECKSUMS.sha256` (`sha256sum -c CHECKSUMS.sha256 --quiet` passed).
- Not checked live in this worktree step: regeneration of the installed `roles-rules.md` by the running mod (assessed after merge and install).

## Unreleased: Git project header follows Herdr Rename (2026-12-18)

On Linux (Python 3.12.3, Node.js v26.8.1).

- `python3 -I -B verify.py`: package structure, JSON, module copies, privacy scan, hardcoded JS color literal guard, 109 Python unit tests (103 passed, 6 skipped Windows/macOS-only), and all 19 Node suites passed (`67` project-tree tests in `tests/test_projects.mjs`, including `A47` covering unnamed git project fallback to folder name, named main checkout regardless of entry order, deterministic first-named selection across multiple main-checkout spaces, reset via `named: false` and empty/whitespace `name`, worktree space names ignored in both main+worktree and worktree-only groups, non-git folders unchanged, rendered project header/tooltip/worktree branch preservation, and reset back to folder name).
- `herdr-app check mods/prodsovet` passed (`check passed`).
- Personal username / home path scan (`git grep`) exited `1` (no matches).
- Updated `CHANGELOG.md` and `CHECKSUMS.sha256` (`sha256sum -c CHECKSUMS.sha256 --quiet` passed).
- Not checked live in this worktree step: interactive Rename (`space.rename` / `⇧F2`) inside a running Herdr GUI window (assessed after merge and install).

## Unreleased: Lighter sidebar render & throttled mascots (2026-12-18)

On Linux (Python 3.12.3, Node.js v26.8.1).

- `python3 -I -B verify.py`: package structure, JSON, module copies, privacy scan, hardcoded JS color literal guard, 109 Python unit tests (103 passed, 6 skipped Windows/macOS-only), and all 19 Node suites passed (`65` project-tree tests in `tests/test_projects.mjs` including indexed `tree()` vs. legacy + cycles, single `spaces`/`panes`/`terminals`/`agents`/`sessionNames` snapshot counts across `PROJECTS`/`SESSIONS`/`ARCHIVE` with `setShared === 0`, and mascot `250 ms` clock / pause guards / large-list active-only animation; `42` archive tests in `tests/test_archive.mjs` including `countCards` with 0 `.sort()` calls, `cardsPage` bounded top-K selection, and `buildHelpersIndex` + cycle handling).
- `herdr-app check` passed on all five mods (`prodsovet`, `my-files`, `file-tab`, `find`, `session_fork`).
- Rough VM benchmark (30 projects × 4 agents × 3 helpers = 30 spaces, 120 agents, 360 helpers; `ARCHIVE` with 500 closed + 400 helpers + 200 hidden, `withRoots=true`, 20-iter mean): `PROJECTS` `28.92 ms → 12.26 ms/render` (`spaces` `34 → 1`, `panes` `33 → 1`, `terminals` `1081 → 1`, `shared` `11029 → 1067`), `SESSIONS` `60.16 ms → 14.18 ms/render` (`spaces` `124 → 1`, `panes` `33 → 1`, `terminals` `1081 → 1`, `shared` `12191 → 1774`), `ARCHIVE` `29.62 ms → 3.89 ms/render` (`spaces` `4 → 1`, `panes` `3 → 1`, `terminals` `361 → 1`, `shared` `3594 → 956`).
- Personal username / home path scan (`git grep`) exited `1` (no matches).
- Not checked live in this worktree step: interactive rendering inside a running Herdr GUI window (assessed after merge and install).

## Unreleased: Render-safe sidebar & single-owner shared state (2026-12-18)

On Linux (Python 3.12.3, Node.js v26.8.1).

- `python3 -I -B verify.py`: package structure, JSON, module copies (`file-tab`, `find`, `prodsovet`, `session_fork` synced from `mods/my-files/filesystem.js`), privacy scan, hardcoded JS color literal guard, 109 Python unit tests (103 passed, 6 skipped Windows/macOS-only), and all 19 Node suites passed (`62` project-tree tests in `tests/test_projects.mjs` including render-guard checks across `projects`/`sessions`/`archive`/`Spaces`/`Picker`/`NewMenu`, batched `sync()`, inferred vs. verified cache race, fast open/close between ticks, non-owner `resume` observe routing, stale resolver epoch filtering, and cancelled write handoff, plus `9` tests in `tests/test_wayland_linux.mjs` including single-owner `files.agents` updates and `render()` throwing guards on `cx.notify`/`setShared`).
- `herdr-app check` passed on all five mods (`prodsovet`, `my-files`, `file-tab`, `find`, `session_fork`).
- Personal username / home path scan (`git grep`) exited `1` (no matches).
- Not checked live in this worktree step: interactive rendering inside a running Herdr GUI window (assessed after merge and install).

## Unreleased: Active project/session highlight on file-tab and non-agent tabs (2026-12-17)

On Linux (Python 3.12.3, Node.js v26.8.1).

- `python3 -I -B verify.py`: package structure, JSON, module copies, privacy scan, hardcoded JS color literal guard, 109 Python unit tests (103 passed, 6 skipped Windows/macOS-only), and all 19 Node suites passed (`58` project-tree tests in `tests/test_projects.mjs`, including `file-tab and non-agent tabs keep highlight in the current space and never jump to the first project` covering `PROJECTS` and `SESSIONS`, cold start without history returning no highlight even when `focused().agent` is set, split-tab cold start vs. confirmed space history priority, `file-tab` and plain shell terminal fallback to last agent in the space, sub-agent focus unfolded/folded without transferring to parent, classic `role: "agents"` compatibility, empty agentless spaces, and `null` focus).
- `herdr-app check` passed on `mods/prodsovet` (and `ARCHIVE` in `mods/prodsovet/archive.js` verified to use no active-session highlight).
- Personal username / home path scan (`git grep`) exited `1` (no matches).
- Not checked live in this worktree step: interactive tab switching in the running Herdr GUI window (assessed after merge and install).

## Unreleased: Linux / Wayland built-in clipboard, `open_url`, and desktop fixes (2026-12-17)

On Linux (Python 3.12.3, Node.js v26.8.1).

- `python3 -I -B verify.py`: package structure, JSON, module copies (`file-tab`, `find`, `prodsovet`, `session_fork` synced from `mods/my-files/filesystem.js`), privacy scan, hardcoded JS color literal guard, 105 Python unit tests (99 passed, 6 skipped Windows/macOS-only, including `tests/test_system_linux.py` for `xdg-open`/`gio open` fallback and `tests/test_install.py` for Linux dependencies without `xclip`/`xsel`/`wl-clipboard`), and all 19 Node suites passed (`7` tests in `tests/test_wayland_linux.mjs` covering `copyText`, `readClipboard`, `pasteInto`, persistent `shared("clipboard.restore")` handoff after `Find` popup close, non-clobbering guard on user clipboard changes, `cx.open_url` for `https://`, `system.py` for local/app links, Linux Trash confirmation text, and `home()`/`/home/<user>` `~` shortening).
- `herdr-app check` passed on all five mods (`prodsovet`, `my-files`, `file-tab`, `find`, `session_fork`).
- Personal username / home path scan (`git grep`) exited `1` (no matches).
- Not checked live in this worktree step: interactive X11/Wayland desktop clipboard, browser `open_url`, and `gio open` inside a live Herdr GUI window (manual check list provided in report; assessed after merge and install).

## Unreleased: Pixel Codex mascot from OpenAI knot GIFs (2026-12-16)

On Linux (Python 3.12.3, Node.js v26.8.1).

- `python3 -I -B verify.py`: package structure, JSON, module copies, privacy scan, hardcoded JS color literal guard, 98 Python unit tests (92 passed, 6 skipped Windows/macOS-only), and all 18 Node suites passed (`57` project-tree tests in `tests/test_projects.mjs`, including `a finished Codex mascot loops continuously on the sprite clock`).
- Verified `mods/prodsovet/art/creatures/codex-{idle,working,blocked,done}.png` (`2048×128 RGBA`, `16` frames × `128×128`, transparent corners), updated `NOTICE` attribution, `CHANGELOG.md`, and `CHECKSUMS.sha256`.
- `herdr-app check` passed on `mods/prodsovet`.
- Personal username / home path scan (`git grep`) exited `1` (no matches).
- Not checked live in this worktree step: visual appearance inside an installed Herdr GUI window across dark and light themes (previewed on `#1b1b1f` and `#faf4ed` at `128 px` and `44 px`; live GUI assessed after merge and install).

## Unreleased: Everforest, Rosé Pine & Gruvbox Material soft themes (2026-12-16)

On Linux (Python 3.12.3, Node.js v26.8.1).

- `python3 -I -B verify.py`: package structure, JSON, module copies, privacy scan, hardcoded JS color literal guard, 98 Python unit tests (92 passed, 6 skipped Windows/macOS-only, including `tests/test_install.py` verifying install/uninstall of all 6 new `themes/*.json`), and all 18 Node suites passed, including:
  - `tests/test_theme_matrix.mjs` (39 themes across both `PA-Advanced` and `PA-Light` profiles, 1722 rendered color attributes validated per theme): 7 built-in/edge-case presets, all 18 repo `themes/*.json` (`4` `PA-*`, `4` `Catppuccin-*`, `4` `Tokyo-Night*`, `2` `Everforest-*`, `2` `Rose-Pine-*`, `2` `Gruvbox-Material-*`), and 14 user `~/.config/herdr-app/themes/*.json` files. Verified WCAG >= 4.5:1 contrast for terminal `foreground`/`background`, UI `colors.foreground` across all 8 UI surface tokens (`canvas`, `chrome`, `background`, `surface`, `popover`, `raised`, `hover`, `selected`), `muted`/`background`, `accent_foreground`/`accent`, and `solid_foreground`/`solid` on all 18 repo themes without using pure `#000000` or `#ffffff` in any of the 6 new soft-contrast themes (`Everforest-Dark`, `Rose-Pine-Moon`, `Gruvbox-Material-Dark` use 100% upstream palette colors; `Everforest-Light` keeps authentic terminal colors at 5.18:1 while minimally deepening UI `colors.foreground` `#5c6a72 -> #526068`, `muted` `#829181 -> #657366`, `dim` `#939f91 -> #768577`, and `accent`/`done` `#8da101 -> #5b6c10` because upstream light UI surfaces/accents fell below 4.5:1; `Rose-Pine-Dawn` keeps upstream terminal/foreground/pine accent and deepens UI `muted` `#797593 -> #6c6885`; `Gruvbox-Material-Light` keeps upstream terminal/foreground/blue accent and deepens UI `muted` `#7c6f64 -> #74675c` and `dim` `#928374 -> #85776a`).
- `herdr-app check` passed on all five mods (`prodsovet`, `my-files`, `file-tab`, `find`, `session_fork`).
- Personal username / home path scan (`git grep`) exited `1` (no matches).
- Not checked live in this worktree step: interactive rendering inside an installed Herdr GUI window (assessed after merge and install).

## Unreleased: Preserve selected theme on update (2026-12-16)

On Linux (Python 3.12.3, Node.js v26.8.1).

- `python3 -I -B verify.py`: package structure, JSON, module copies, privacy scan, hardcoded JS color literal guard, 98 Python unit tests (92 passed, 6 skipped Windows/macOS-only, including 3 new `tests/test_install.py` cases covering fresh install ProdAdvice defaults, preserving third-party/built-in/custom themes across unchanged and changed layout updates with `appearance.local.json`, and falling back to ProdAdvice when a selected theme is missing or deleted), and all 18 Node suites passed (`All package checks passed.`).
- `herdr-app check` passed on all five mods (`prodsovet`, `my-files`, `file-tab`, `find`, `session_fork`).
- Personal username / home path scan (`git grep`) exited `1` (no matches).
- Not checked live in this worktree step: installed update preserving the active user theme in `~/.config/herdr-app` (verified after merge and `install.py --update --apply`).

## Unreleased: Catppuccin & Tokyo Night themes (2026-12-16)

On Linux Mint 22.3 (Python 3.12.3, Node.js v26.8.1).

- `python3 -I -B verify.py`: package structure, JSON, module copies, privacy scan, hardcoded JS color literal guard, 95 Python unit tests (89 passed, 6 skipped Windows/macOS-only, including `tests/test_install.py` verifying install/uninstall of all 8 new `themes/*.json`), and all 18 Node suites passed, including:
  - `tests/test_theme_matrix.mjs` (25 themes across both `PA-Advanced` and `PA-Light` profiles, 1722 rendered color attributes validated per theme): 7 built-in/edge-case presets, all 12 repo `themes/*.json` (`4` `PA-*`, `4` `Catppuccin-*`, `4` `Tokyo-Night*`), and 6 user `~/.config/herdr-app/themes/*.json` files. Verified WCAG >= 4.5:1 contrast for terminal `foreground`/`background`, UI `colors.foreground` across all 8 UI surface tokens (`canvas`, `chrome`, `background`, `surface`, `popover`, `raised`, `hover`, `selected`), `muted`/`background`, `accent_foreground`/`accent`, and `solid_foreground`/`solid` on all 12 repo themes (`Tokyo-Night-Day` keeps upstream `#3760bf`/`#e1e2e7` terminal colors at 4.52:1 while deepening UI `colors.foreground` to `#264691`, `muted` to `#49588f`, `dim` to `#56618a`, and `accent` to `#2468c8` because upstream `bg_dark` 3.99:1, `bg_highlight` 3.52:1, `bg_visual` 3.28:1, and `#ffffff` on `#2e7de9` 4.02:1 are below 4.5:1).
- `herdr-app check` passed on all five mods (`prodsovet`, `my-files`, `file-tab`, `find`, `session_fork`).
- Personal username / home path scan (`git grep`) exited `1` (no matches).
- Not checked live in this worktree step: interactive rendering inside an installed Herdr GUI window (assessed after merge and install).

## Unreleased: Cross-theme mod compatibility & color literal guard (2026-12-16)

On Linux Mint 22.3 (Python 3.12, Node.js 26.8.1).

- `python3 -I -B verify.py`: package structure, JSON, module copies, privacy scan, hardcoded JS color literal guard, 95 Python unit tests (89 passed, 6 skipped Windows/macOS-only), and all 18 Node suites passed, including:
  - `tests/test_theme_matrix.mjs` (17 themes across both `PA-Advanced` and `PA-Light` profiles, 1722 rendered color attributes validated per theme): built-in Herdr presets (`graphite`, `ink`, `moss`, `paper`, `win98-partial`, `atom-one-dark-alpha8`, `minimal-partial`), all 4 repo `themes/*.json` files, and all 6 readable user `~/.config/herdr-app/themes/*.json` files (`PA-*`, `atom-one-dark`, `win98`), covering `LimitsView`, `Agents`/`ProjectTree`/`ArchiveView`, `Status`/`Brand`/`PaneHead`/`Toast`, `Tabs`, `Spaces`, `Picker`, menus, `OpenProject`, `GitHub`, `Issues`, `Changes`, `NeedsYouTooltip`, `Files`, `FileTab`/`MdPreview`, `Find`, and `SessionFork`.
  - `tests/test_appearance.mjs` (15 tests): includes verification that `settings().theme_dark` overrides `layout().theme` and disables packaged `PA-*` terminal pane tints in `palette.js`.
- `herdr-app check` passed on all five mods (`prodsovet`, `my-files`, `file-tab`, `find`, `session_fork`).
- Personal username / home path scan (`git grep`) exited `1` (no matches).
- Not checked live in this worktree step: visual appearance inside an installed Herdr GUI window across every theme (assessed after merge and install).

## Unreleased: Standalone limits & providers block (`hermes-local`) (2026-12-15)

On Linux Mint 22.3 (Python 3.12, Node.js 26.8.1).

- `python3 -I -B verify.py`: 94 Python unit tests (88 passed, 6 skipped Windows/macOS-only) and all 17 Node suites passed, including:
  - `tests/test_limits_panel.py` (4 tests): `hermes_local` read-only SQLite aggregation over `D` / `7D` / `30D` on synthetic temp `state.db`, SQLite authorizer proving zero reads of `messages` or text columns (`title`, `content`), symlinked DB rejection, and `--panel-config` agent gating, provider ordering/disabling, and unknown-type skipping.
  - `tests/test_limits_ui.mjs` (5 tests): standalone `#limits` node outside `#panel` in `PA-Advanced.json` and `PA-Light.json`, `12–13 px` `text.limits` sizes in `appearance_profiles.json`, `limits-config.js` parsing/defaults/ordering/disable/corrupt recovery, `limits-panel.json` auto-creation and 180 s single-poller deduplication, `LimitsView` table/provider rendering + collapse persistence (`shared("prodsovet.limitsCollapsed")`, `localStorage`, `layout.resize`), and unloaded `Status` bar verification.
- `herdr-app check` passed on `mods/prodsovet`.
- Personal username / home path scan (`git grep`) exited `1` (no matches).
- Not checked live in this worktree step: visual layout sizing and interactive collapse inside an installed Herdr GUI window (assessed after merge and install).

## Unreleased: Unified session rename (2026-12-14)

On Linux Mint 22.3 (Python 3.12, Node.js 26.8.1).

- `python3 -I -B verify.py`: 90 Python unit tests (84 passed, 6 skipped Windows/macOS-only) and all 16 Node suites passed, including `tests/test_session_names.mjs` (6 unit tests: normalization/60-char cap, prototype-safe lookup, set/reset, `custom > manual tab.name > auto` priority, `tabLeadPane`, safe pruning), `tests/test_archive.mjs` (41 tests, including custom session name in snapshot & `displayName`), and `tests/test_projects.mjs` (56 tests covering right-click card menu without focus/drag interference, `Input` dialog submit & reset, unified display across `PROJECTS`/`SESSIONS`/`Tabs`, tab double-click & `TabMenu` editing lead session, split-tab behavior, and helper `SubAgentMenu` rename/reset).
- `herdr-app check` passed on `mods/prodsovet`.
- Not checked live in this worktree step: interactive typing in the `RenameSession` dialog inside an installed Herdr GUI window (assessed after merge and install).

## Unreleased: Reviewer role, delegated approvals, and cleanup rule (2026-12-14)

On Linux Mint 22.3 (Python 3.12, Node.js 26.8.1).

- `python3 -I -B verify.py`: 90 Python unit tests (84 passed, 6 skipped Windows/macOS-only) and all 15 Node suites passed, including `tests/test_roles.mjs` (18 tests: `reviewer` 5-state cycle/parse/legacy compatibility, delegated approval policy, reviewer role rules, cleanup section) and `tests/test_projects.mjs` (55 tests: `SESSIONS` 5-state `РЕВ` badge cycle and `OPEN PROJECT` `Reviewer` selection).
- `herdr-app check` passed on `mods/prodsovet`.
- Rendered `renderRulesMarkdown()` verified free of personal names, `/home/...` paths in rule bodies, and agent product names.
- Not checked live in this worktree step: `roles-rules.md` regeneration inside an installed Herdr GUI window (assessed after merge and install).

## Unreleased: Smooth project tab drag (2026-12-14)

On Linux Mint 22.3 (Python 3.12, Node.js 26.8.1).

- `python3 -I -B verify.py`: 90 Python unit tests (84 passed, 6 skipped Windows/macOS-only) and all 15 Node suites passed, including `tests/test_tab_drag.mjs` (6 tests) and `tests/test_projects.mjs` (55 project-tree tests covering sub-threshold click, double-click rename, argumentless `on_mouse_up()`, left/right tab reordering with `150 ms ease-out` settling and native `.spring("left")` neighbor shifts, post-commit motion cleanup, cross-space block, and outside-strip / return-to-origin cancellation).
- `herdr-app check` passed on `mods/prodsovet`.
- Not checked live in this worktree step: interactive pointer drag smoothness inside an installed Herdr GUI window (assessed after merge and install).

## Unreleased: Pixel-art mascots for Agy and Hermes (2026-12-14)

On Linux Mint 22.3 (Python 3.12, Node.js 26.8.1).

- `python3 -I -B verify.py`: 90 Python unit tests (84 passed, 6 skipped Windows/macOS-only) and all 14 Node suites passed (`53` project-tree tests in `tests/test_projects.mjs`, including `a finished Antigravity mascot loops continuously on the sprite clock`).
- Verified `mods/prodsovet/art/creatures/antigravity-{working,blocked,done,idle}.png` and `hermes-{working,blocked,done,idle}.png` (`2048×128 RGBA`, `16` frames × `128×128`), `licenses/AgyPet-MIT.txt`, updated `NOTICE` attribution, `creatures.js` (`artFrame`), and `agents.js` removal of one-shot `flaskDoneSince`.
- `herdr-app check` passed on `mods/prodsovet`.
- Not checked live in this worktree step: visual appearance inside an installed Herdr GUI window (assessed in Part 3 after merge and install).

## Unreleased: Permission Yes/No quick actions (2026-12-11)

On Linux Mint 22.3 (Python 3.12, Node.js 26.8.1).

- `python3 -I -B verify.py`: 90 Python unit tests (84 passed, 6 skipped Windows/macOS-only) and all 14 Node suites passed, including `tests/test_permission_actions.mjs` (8 tests).
- `tests/test_permission_actions.mjs` covers: `classifyPermissionPrompt` (Claude Code old boxed & new dashed-divider 2/3-option layouts selecting one-time `Yes` and explicit `No` while never selecting `don't ask` / `session` / `always` / `allow all`; Agy 2/4-option `Allow once` vs `Deny`; Hermes numbered, `[1. Allow once]`-keyed, and `[y/N]` prompts while rejecting unkeyed bracket bars; rejecting free questions, `AskUserQuestion`, `Type something`, always-only, and ambiguous menus), background `(address, since)` in-memory caching without synchronous `render()` screen reads, RU/EN button labels and tooltips on expanded main cards, exclusion of `subRow` pills and collapsed `!` markers, event isolation from card focus and `dragEnd()`, live re-read & prompt-signature re-verification before `hc keys` (local and `<machine>/` remote), abort + notification on changed prompt or non-live/non-blocked state, `inFlight` double-click guard, and zero prompt/permission writes to `localStorage` or disk.
- `herdr-app check` passed on `mods/prodsovet`.
- Not checked live: interactive mouse clicks on real running terminals in a Herdr GUI window, remote SSH `hc read`/`hc keys`, macOS, and Windows.

## Unreleased: Needs-you prompt tooltip (2026-12-11)

On Linux Mint 22.3 (Python 3.12, Node.js 26.8.1).

- `python3 -I -B verify.py`: 90 Python unit tests (84 passed, 6 skipped Windows/macOS-only) and all 13 Node suites passed, including `tests/test_prompt_preview.mjs` (11 tests).
- `tests/test_prompt_preview.mjs` covers: Claude Code bash permission & question extraction (without earlier assistant prose, old boxed and new `╌╌╌╌`-sectioned `│`/`┆`/`┊`/`╎`/`▏`/`┃` layouts with/without description and scrolled headers, and putting commands ahead of `permissions.blockReadsOutsideWorkingDirectories` warnings), Agy `Requesting permission for:` / `Reason:` and question prompts, Hermes approval & inline `[y/N]` / question prompts, generic and empty/`report.msg` fallbacks, secret masking (`Bearer`, `*TOKEN*=`, `*KEY*=`, `*SECRET*=`, `*PASSWORD*=`, `--token`, JWT, long hex/base64 while preserving paths and short SHAs), ellipsis truncation, `userConfig` defaults/corrupt/bounds/2s throttle without writing, `readTerminalRowsText` empty-cell space restoration and wide Cyrillic/emoji/CJK graphemes with soft-wrap joining, hover-delay `Popup` opening via `terminalRows`, in-memory `(address, status, since)` caching, early-exit timer cancellation, `hc read` fallback with loading state on `subRow` pills, compact `!` exclusion, and drag suppression.
- `herdr-app check` passed on `mods/prodsovet`.
- Not checked live: interactive pointer hover timing and `Popup` positioning in a running Herdr GUI window, remote SSH `hc read`, macOS, and Windows.

## Unreleased: Clickable waiting status indicator (2026-12-11)

On Linux Mint 22.3 (Python 3.12, Node.js 26.8.1).

- `python3 -I -B verify.py`: 90 Python unit tests (84 passed, 6 skipped Windows/macOS-only) and all 12 Node suites passed, including `tests/test_waiting.mjs` (6 tests).
- `tests/test_waiting.mjs` covers: `since` ascending sort with `null` at end and name/address fallback, `terminal.status_ms` and custom title fallback, live pane-less descendant sub-agents (`blocked` and `error`) counted once and included in cycle without duplicating kept sub-agents, round-robin cycling (`focused` priority, `lastAddress` fallback, list shrink/change between clicks, empty list), and mocked-host `Status` UI rendering/click (`#status-waiting`, RU/EN tooltips, `mouse_down` `stop_propagation`, `agent.focus` dispatch across sub-agents and remote `<machine>/` addresses).
- `herdr-app check` passed on `mods/prodsovet`.
- Not checked live: interactive mouse clicks on the status bar in a running Herdr GUI window, remote offline machines, macOS, and Windows.

## Unreleased: Agent roles (2026-12-09)

On Linux Mint 22.3 (Python 3.12, Node.js 26.8.1).

- `python3 -I -B verify.py` passed: 90 Python unit tests (84 passed, 6 skipped Windows/macOS-only) and all 11 Node
  suites, including `test_roles.mjs` (18 tests) and `test_projects.mjs` (53 tests).
- `test_roles.mjs` covers the 3 project-key states (`undefined` / role / `null`), 4-step card click cycle, `defaults`
  inheritance, `HOME` rejection before and after Git, real temporary Git repositories with symlink, linked worktree,
  separate `--git-dir`, and bare repository (`--is-bare-repository`), Windows case/separator and `.git` normalization,
  generic program key fallback to `app` (and refusal without `app`), `constructor` key round-trip, rejection of
  relative/duplicate normalized keys, CAS conflict replay between two editors including deletions and same-key
  last-saved-wins, corrupt/newer-version file preservation, `roles-rules.md` generation/error visibility/CAS
  maintenance, host-faithful `spawn`/`AsyncContext` + delayed-read discard, rapid queued clicks, generation/TTL
  `pending` state and `hc get` fallback TTL refresh, click-time symlink A->B verification, view close & forced task
  cancellation recovery, and 2 s focus refresh throttling.
- `test_projects.mjs` covers the `SESSIONS` role badge (shown only in `SESSIONS`, disabled before initial load, two
  separate repos verifying terminal initial `cwd` and tooltip target, 4-state cycle and rapid queued clicks, bubbling
  dispatch isolation of `mouse_down`/`mouse_up`/`click` from row focus and drag while normal clicks and drags work,
  exclusion of `HOME`, neutral state on remote cards even with matching local paths, generic keys without `app`, and
  click-time abort on repointed symlink A->B), and `OPEN PROJECT` (`01..04` order with `04` kept on remote, scope
  separated from explicit role pick, CAS save before `space.new`/`space.select`, keeping the dialog open with draft on
  write error or `HOME` project draft, external close abort before commit, close->reopen during pending read/write,
  and skipping saves on remote machines).
- Not checked live: interactive clicks in the Herdr GUI window, `herdr-app check` after installation, global agent
  instruction files (excluded from this phase), live agents re-reading `roles.json` / `roles-rules.md`, remote
  machines, macOS, and Windows.

## Unreleased: ARCHIVE tab (2026-12-09)

On the same machine (Linux Mint 22.3, Herdr App 0.1.20, Core 0.1.23).

- `python3 -B verify.py` passed: 89 Python tests (6 skipped, Windows-only) and all ten Node suites, including
  `test_archive.mjs` (38 tests) and `test_sessions_resolver.py` (11 tests). `herdr-app check` passed for prodsovet.
- Live probes in a temporary mod: after `/exit` an agent's terminal stays alive; `program.agent` turns false within
  0.1 s and `foreground` returns to the wrapper shell (`[sh, "-i"]`) within about 1 s; a relaunch in the same pane
  gets a new `foreground.pid`. `herdr-app do <command> <json>` answers `{space, tab, terminal}` to a mod; a failing
  agent still leaves a live shell, so a resume is confirmed only when the agent itself shows up.
- The resolver matched the live Claude Code and Antigravity sessions of this machine by process.
- Not checked live: the ARCHIVE tab and its buttons in the Herdr window (to do after installation), keep-recovery
  after a core crash (model tests only), remote machines, macOS and Windows.
- Known limits: `/exit` while the Herdr window was closed is recorded as a plain close when the tab closes; a
  helper whose parent could not be read from the core at import time may be missed; on Windows `/exit` shows only
  when the terminal closes.

## Unreleased: Linux port (2026-12-07)

Verified on Linux Mint 22.3 (Cinnamon, X11, Nemo), Herdr App 0.1.20, Core 0.1.23,
Python 3.12 and Node.js 26.8.1.

- `python3 -B verify.py` passed. Of 68 Python tests, 62 passed and six were skipped
  (Windows-only and macOS-only). All nine Node suites passed, including the new
  `test_file_tab_linux.mjs`. Before the port, the file operation tests failed on Linux
  at the platform check.
- On this machine, without mocks: a rename onto an existing name was refused and the
  files kept (`renameat2` with `RENAME_NOREPLACE`); a rename to a free name worked. A
  file sent to the Trash appeared in `gio trash --list` with its original path. Without
  a clipboard program the clipboard action named the package to install. Opening a
  script was refused. `org.freedesktop.FileManager1` was present on the session bus.
- The installer's dry run and apply on the real Herdr home wrote 147 files and 19 new
  bindings with no key conflicts; the active layout was not changed. `herdr-app check`
  passed for prodsovet, my-files, file-tab, find and session_fork. An update from the
  working copy wrote one file.
- The session fork resolver ran read-only against live Herdr terminals: two Claude Code
  sessions resolved to their exact session ids and a `claude --resume <id>
  --fork-session` command; Antigravity and Hermes terminals got the expected "pick a
  Codex or Claude Code pane" answer. No fork was launched.
- A live `agy` process got its conversation title from `/proc/<pid>/fd` and the
  local summary store; ambiguous and missing locks were checked with synthetic data.
- The VS Code (`code.desktop`, `pixmaps/vscode.png`) and Obsidian
  (`md.obsidian.Obsidian.desktop`, hicolor 64x64) icons were found and copied
  byte for byte, with no window opened.
- Commit subjects through Claude Code (Haiku) came back valid in Russian and English
  for a test repository and for this repository's own change.
- The Claude status line bridge round trip: sample status line input, the cache file
  and `limits.py` output, including a window whose reset time had passed.
- In the Herdr window on this machine, after `layout.switch --name PA-Advanced`:
  the layout loaded and the person using it reported the panels working.
  This is a general report, not a per-feature checklist.
- Not checked yet: Wayland, GNOME and KDE, and Codex on Linux (not installed on the
  test machine).

## Release v0.7.0 (2026-11-26)

Verified on macOS 26.5.2 (arm64), Herdr App 0.1.18, Core 0.1.22,
Python 3.15.2 and Node.js 22.14.0.

- `python3 -B verify.py` passed. Of 50 Python tests, 45 passed and five
  Windows-only tests were skipped. All eight Node suites passed.
- The clean install and upgrade used isolated Herdr homes seeded with seven stock
  mods and the 0.1.18 macOS key bindings. Both dry runs preserved the files.
  The clean install added both layouts, four themes and the packaged bindings.
  Optional usage limits remained off.
- `herdr-app check` loaded prodsovet, my-files, file-tab, find and session_fork
  from the clean install. These checks cover initial rendering. Physical drag
  gestures, a real cross-machine file transfer and an interactive window were
  outside this run.
- Upgrading the published v0.6.0 tag to v0.7.0 wrote 32 files and removed none.
  The upgraded receipt and all 144 payload files matched the clean install.
- Uninstall removed the receipt and payload and restored the stock bindings.
  Native checks left jsconfig.json and gpui-kit.d.ts in each of the five mod
  directories. Reinstall reported a name collision. Inspecting and moving those
  directories to a temporary backup allowed a clean reinstall.
- A synthetic macOS Antigravity resolver check used a temporary SQLite title
  store and simulated open lock records. A unique conversation matched its
  process. Ambiguous locks, an invalid identifier and an unrelated PID were ignored.
- Windows was not run natively for v0.7.0. Platform-independent and mocked Windows
  tests ran on macOS. The Gallery image is an illustration using fictional projects.

## Release v0.6.0 (2026-11-20)

Maintainer validation on macOS 26.5, Herdr App 0.1.16, Python 3.15.2,
Node.js 22.14.0.

- `python3 -B verify.py`: 47 Python cases (42 passed, 5 Windows-only skipped)
  and all Node suites passed (118 `ok` lines, 41 project cases), including the
  new suites for the Issues panel (6 cases, `gh` mocked) and Markdown blocks.
- New regressions cover: the home folder prefilled in Open project (local and
  remote), sub-agent menu actions (keep/park/kill with a second click), commit
  suggestions only while the Changes panel is shown, and a Claude Code turn that
  ends with background shells counting as done until seen, then idle.
- All five mods passed `herdr-app check` from a clean install in a temporary
  home. The v0.5.0 tag installed in another temporary home updated to 0.6.0
  (17 files written, 0 removed) and its payload matched the clean install byte
  for byte. Uninstall removed the package files and restored keys.json exactly.
- In the maintainer's own window: the Issues panel listed a real repository's
  open issues with labels; the Open project dialog, the new sidebar icon and the
  idle state of a Claude Code session with two background shells were seen in
  screenshots. Creating, editing, commenting on or closing a real issue, the
  sub-agent menu on a live sub-agent and the background-turn sound were not
  exercised natively; they are covered by the mocked suites only.
- Windows was not rerun. The Issues panel passes text to `gh` as arguments, so
  on Windows an issue body or comment near 32,000 characters can exceed the
  command-line limit.

## Release v0.5.0 (2026-11-17)

Maintainer validation on macOS 26.5.2, Herdr App 0.1.16, Python 3.12.6,
Node.js 22.14.0. Includes the Windows contribution from PR #1, the maintainer's
path/CRLF fixes and the existing project-row drag-release fix.

- `python3 -B verify.py`: 47 Python cases (42 passed, 5 Windows-only skipped)
  and all 108 Node cases passed, including 39 project cases. The Windows
  platform suite runs against a mocked host on macOS.
- New regressions cover drive/UNC aliases, case and separator differences,
  one project/checkout for aliases, shared tabs, and reopening the existing
  Space. POSIX path case and machine separation remain distinct.
- A temporary CRLF file is rejected by `verify.py` before the test suites.
- All five mods passed `herdr-app check` in isolated copies forced to each
  profile: PA-Light and PA-Advanced (10 checks). These validate initial native
  loading/materialization, not every callback, interaction or painted frame.
- Clean installation and uninstall in a temporary home passed. An actual
  v0.4.0 tagged package was installed in another temporary home and updated to
  v0.5.0; payload bytes, receipt version, custom keys/state, layout width and
  custom limits configuration were checked. The real installed mods were not
  changed during this validation.
- The fork resolver identified the current live Codex session in read-only
  mode; no fork was launched.

Windows native evidence below belongs to the contributor's 2026-11-16 run.
The maintainer did not rerun Windows, full interactive macOS search/clipboard
or a newly launched fork. Windows Codex fork after `/title`, native external
app opening and the folder picker retain the limitations recorded below.

## Windows port (included in v0.5.0)

Date: 2026-11-16. Host: Windows 11 Home 26300 x64, Python 3.13.5, Node.js 26.3,
ripgrep 15.1. Herdr App was not installed on this host, so nothing below was
checked in the native window.

Passed:

- `python -B verify.py`: structure, JSON, both key files bind the same
  commands, five identical filesystem.js copies, LF-only files, privacy scan;
  43 Python cases (5 skipped: 4 need symlinks, which Windows allows only with
  Developer Mode; 1 is the macOS Trash) and all Node suites, including 11
  Windows platform cases, 16 dialog/editor integration cases that run the real
  file-ops.py, and 36 project tree cases that run real Git on Windows paths.
- Real Windows file operations: Cyrillic names, case-only rename, refusal of an
  existing name, invalid and reserved names, drive root and home refused,
  copy/duplicate/move, Recycle Bin for a file and a folder (the test removes its
  own items from the Recycle Bin afterwards).
- system.py on the real clipboard: Cyrillic text round trip (~50 ms a call),
  delayed write, refusal of programs and unknown links; the previous clipboard
  text was restored.
- ripgrep output with `--path-separator /` and `--null` matches the parser.
- install / update / uninstall into a temporary home seeded with Herdr's real
  Windows `keys.json`: 132 files, 21 bindings, no key conflicts, defaults kept,
  no CRLF installed, `{"claude": false, "codex": true}` with `--with-limits`,
  uninstall restored keys.json exactly.

Native Herdr App 0.1.16 on the same host (fresh home, Windows PowerShell 5.1
terminals), driven with `herdr-app do` and checked with `herdr-app shot`:

- `py install.py --apply` into the real home: 131 files, 21 bindings, no
  conflicts with Herdr's Windows defaults; `herdr-app status` reports no errors.
- `herdr-app check` passed for all five mods.
- PA-Advanced renders: THIS PC and the branch in the status strip, Windows
  window buttons, `Ctrl+Shift+P COMMANDS`; the PA-Advanced font fallback is
  readable.
- A Git test project with Cyrillic names: one project in PROJECTS, the file tree
  lists Cyrillic names with Git marks, the file tab opens `Заметки\план.md`
  with its text and a `~\…` folder label, Find lists files through ripgrep
  (`/` relative paths, newest first) with Windows key hints, Changes shows the
  diff with Cyrillic text.
- Python inside Herdr: the fork popup on a PowerShell terminal answers with
  resolve.py's own Russian message, so `py -3 -X utf8 -c <script>`, the core
  lookup (`hc get` reports `powershell.exe` with pid and cwd as foreground) and
  UTF-8 output all work. The commit helper's snapshot runs; generation stops
  with "Codex unavailable" because no Codex CLI is installed on this host.

Clicks and keys in the native window (mouse and keyboard on the real window;
frames read with `herdr-app shot`, because screen capture returned blank
frames on this host):

- Context menu labels: Show in Explorer, Delete to Recycle Bin…
- Show in Explorer opened an Explorer window on the project folder.
- Rename… with a Cyrillic name renamed the file on disk and in the tree; the
  open tab followed the rename after the file-tab fix below.
- Delete to Recycle Bin…: Windows wording in the confirmation; the file left the
  folder and was found in the Recycle Bin (then removed from it by hand).
- Ctrl+Shift+S opened Find; Text mode found Cyrillic lines in two files.
- Ctrl+Enter put `@C:\…\Заметки\план.md ` into the terminal and the previous
  clipboard text came back.
- Ctrl+Shift+T opened a terminal tab and Ctrl+Shift+O split it, both in the
  project root; Ctrl+S saved Cyrillic text in the editor.

Found and fixed during the check (both also apply to macOS):

- A new file tab started before Herdr listed its pane, kept no tab id and never
  registered its document, so a rename did not reach the open editor. The tab
  now looks for its pane again (every 200 ms, up to 5 s).
- Find closed its popup before awaiting the clipboard; closing ends the mod
  copy and cancelled the Windows helper, so nothing was pasted. It now closes
  once the clipboard is ready. Cmd/Ctrl+Enter also no longer opens the file in
  a tab as well (the input's submit event fires for it too).

With live agents (Claude Code 2.1.304 from npm on the person's own Max plan,
Codex CLI 0.169.0 from npm on their ChatGPT plan, both started from the
project's + menu or Herdr's own space/tab commands; the person typed every
prompt):

- The + menu lists installed agents (Claude Code, Codex, Hermes) and marks the
  rest "not installed"; the Open project dialog shows THIS PC and Windows
  labels (its native folder picker could not be driven blind here).
- Herdr reports both agents through OSC 7501 (`claude-code`, `codex`): agent
  card and count in PROJECTS, AGENTS in the status strip, done/idle states.
- Ctrl+Enter from Find put `@…\src\main.js ` into Codex's input.
- Commit subject from the real Codex: `chore: remove readme and add a…`.
- Ctrl+Shift+Y in Claude Code opened "Claude fork"
  (`claude --resume <id> --fork-session`) with the whole conversation.
- Ctrl+Shift+Y in Codex recognized Codex (`node.exe`) and, without a thread-id
  title, showed the `/title …` instruction with Ctrl+Shift+Y instead of
  guessing. The full Codex fork after `/title` was not run.

Lesson: Herdr had first been started from this agent's shell, so every Herdr
terminal inherited the agent's `CLAUDE_CODE_*` / `ANTHROPIC_*` variables and
Claude Code ran as its child session (no transcript, no session file). Herdr
was restarted from the Start menu for the checks above. Do not start Herdr from
an agent's shell when testing agents.

Not yet checked on Windows: the Codex fork after `/title`, "open in app"
(Alt+Enter) and "Open in" VS Code / Obsidian in the native window (the helper
behind them was tested directly), and the Open project folder picker.

## macOS releases

Date: 2026-11-15. Source package: 0.3.0. Host: macOS, Herdr App 0.1.15,
Python 3.15 and Node.js 22.14.0. Published at https://github.com/Dan4eck/herdr-prodsovet.

## Passed

- ProdAdvice layout name, custom thumbnail and selected state visually verified
  in native Settings > Look. Both profile renders and switching back to the
  original were checked in the installed app. An initial unsupported space in
  the second layout key scope was corrected by using ProdAdvice2. Final native
  status reports ProdAdvice selected and no errors.
- Renamed layout-scoped keys preserved; installer test checks both the new
  layout scope and existence of the referenced preview image.

- 62 automated cases: 10 real filesystem operations, 13 workspace/document-state
  cases, 15 dialog/editor integration cases, 13 installer/disabled-limits/profile-validation cases
  and 11 appearance isolation cases. Profile switching with different editor font
  sizes preserves unsaved text and the disk-conflict baseline in the host mock.
- Installer dry run, actual install and uninstall via its CLI into a temporary
  Herdr home seeded with the stock dependencies. Existing unrelated keys survived.
- Installer cases cover collisions, opt-in limits, user edits, symlinks,
  ownership of bindings and rollback after a write failure.
- Native `herdr-app check` passed for all five exported mod directories.
- JSON structure, local module boundaries, shared API copies and a targeted
  privacy scan passed. Package exported by a source/asset allowlist, not a copy
  of the entire personal app home. No user runtime state or credentials included.
- Browser-rendered illustrated preview inspected at 1280 x 800. All displayed
  projects/tasks are fictional; it is not evidence of native UI behavior.

The Trash test needs normal macOS filesystem permissions; it failed inside the
restricted execution sandbox, then passed with access to the system Trash. It
restores and cleans up only its own fixture. One historical menu assertion was
updated because the goto item was intentionally removed from the current menu.

## Boundaries

Native check validates the initial view, not every role, callback or interaction.
The public package has not been exercised end-to-end in a second interactive
Herdr instance or on a second computer. File/editor behavior was covered through
mocked host integration and the real Python filesystem backend. Live provider
usage requests and conversation forks were not triggered in this preparation.
Do the manual acceptance steps in RECIPE when evaluating a new Herdr version.

The personal installation was not replaced wholesale from this package. The
ProdAdvice brand subtitle was subsequently applied to both the installed and
public prodsovet mod, passed native check and was visually verified in Herdr.
Public-only differences: optional limits configuration, neutral code/notes badges,
portable test paths and corrected fork guidance. All 20 mascot sprite strips
were compared byte-for-byte with the installed personal mod and match.

## License/source review

- Herdr source license: https://github.com/herdrdev/herdr-app/blob/5216e6f9f8c0c281a65e09816c66e4319e671784/LICENSE
- Bundled icon notice: https://github.com/herdrdev/herdr-app/blob/5216e6f9f8c0c281a65e09816c66e4319e671784/defaults/icons/LICENSE-Lucide.txt
- Hermes reference license: https://github.com/NousResearch/hermes-agent/blob/372066215261fa53ea94d30cf112089155830819/LICENSE
- Hermes character reference: https://github.com/NousResearch/hermes-agent/blob/372066215261fa53ea94d30cf112089155830819/apps/desktop/public/nous-girl.png

Codex and Claude mascot strips are included following the project owner's
explicit confirmation that they may be redistributed. Their provenance is
recorded in NOTICE; the project's code license does not relicense third-party
mascots. External-editor raster logos were replaced by neutral badges.

## ProdAdvice light update

Reproduced dark-on-dark Codex prompt text with paper and minimum_contrast=1.
Verified the same live terminal becomes readable with minimum_contrast=4.5,
then checked the custom ProdAdvice-light palette. All five installed mods
passed native check; native status reported no errors. The contrast setting is
user-global, not an invented theme property. A regression case verifies light
mode removes the dark agent pane background and transparent terminal override.

## Agency-inspired ProdAdvice2

Claude Code inspected the current local /agency page and implemented its palette,
typography, square frames, brand chip and mono labels. It passed package tests
and native checks for all five mods with both the default profile and forced
ProdAdvice2. The primary agent then installed the changes and checked the live
render. The classic profile JSON, classic layout and both classic themes remain
identical to the preceding light-theme commit. Stock Herdr components retain
their own shapes; custom mods and the main pane use the new square styling.

## Unified Projects sidebar (2026-11-16)

ProdAdvice2 now renders one projects role instead of Spaces + Workshop. The
classic layout remains unchanged. Project tests use a real temporary Git
repository/worktrees and a mocked Herdr host to exercise new-checkout discovery,
stable roots with a HOME first terminal, cached identity after unavailability,
main-space closure, machine separation, duplicate-space grouping, checkout-local
pins, adopted and cross-checkout subagents, persistent folds, document/shell
navigation, targeted plus-menu launches and the narrow sidebar. Sixteen cases
pass; the full package suite also passes (the macOS Trash fixture needs normal
OS access rather than the restricted sandbox).

Native check passes for the installed prodsovet mod and a separate fixture that
forces the projects role with project/worktree/subagent data. The live personal
ProdAdvice2 sidebar was visually inspected from a native frame through a local
agent-browser session; runtime status reports no errors. Live click callbacks
were covered by the mocked-host tests, not by desktop input automation. Existing
user sessions/worktrees were not created, closed or moved during validation.
The installed layout received only the sidebar-lists replacement; current panel
geometry and the personal main.js differences were preserved with a backup.

## Project usability follow-up (2026-11-16)

The project suite now has 24 passing cases, including hidden plain-terminal
cards, a single explicit project opener, no duplicate machine-header plus,
shared checkout tabs across legacy native Spaces, correct active-tab state,
cross-Space clicks/keyboard navigation, existing-folder reuse, direct agent
launch, explicit terminal-only launch, invalid-path rejection and remote
agent discovery. The full package suite passes.

The installed layout was checked live: the affected checkout displayed its
Codex tab and two existing terminal tabs together. Native next/previous-tab
commands crossed duplicate Spaces and restored the starting tab. The new
project chooser was opened and visually inspected, then closed without
launching anything. The installed mod passed native check and runtime status
reported no errors. No existing sessions were closed, merged or restarted.

## Finder-first opening follow-up (2026-11-16)

Project opening now orders computer, first session, then folder. Terminal is
the default, including after machine changes and late agent discovery. Local
Finder confirmation launches immediately; cancellation leaves the dialog open.
Remote paths retain explicit submission. The project suite had 29 passing
cases, including immediate terminal/agent launch from the picker, cancellation,
duplicate-picker prevention, closing during selection, and terminal launch
while agent discovery is pending. Folder-picker results use a mocked host; no
real user project is created by these tests.

## Agent-only project children (2026-11-16)

Open files are omitted from the Projects tree alongside plain terminals.
Existing project tests verify that the sidebar contains neither a shell card
nor a document row, while the unified top tab bar retains both kinds of tabs.
No document or terminal is closed by this display change.

## ProdAdvice2 project UI polish (2026-11-16)

The open-project dialog, the checkout session popup and the Projects sidebar
were redrawn with the profile's own tokens, pixel icons and mono labels. The
dialog shows numbered steps (computer, first session, folder), computer tiles
with monitor/server icons, session tiles with each agent's Herdr icon and
accent, a dashed Finder target and a footer with the chosen agent's mascot.
Follow-up the same day: machine sections are back as mono headers (THIS MAC,
each remote machine, offline state), and project rows were decluttered: the
letter tile, name, agent count and +; branch only when not a trunk name, status
only on a folded project. A live frame of this sidebar was inspected. Behavior is unchanged: the 29 project cases and
`verify.py` pass, the native check passes, and live frames of the sidebar,
the local dialog and the session popup were inspected in the personal install
(dark, English). The remote-path state, light mode and Russian strings were
checked only through tests and code review, not in a live frame.

## Sessions tab and no pinning (2026-11-16)

ProdAdvice2 cards have no pin control and stored pins no longer reorder a
checkout (classic ProdAdvice keeps pinning). The Projects sidebar has PROJECTS
and SESSIONS tabs; SESSIONS lists all agents flat by urgency and recency with
a project/worktree caption and the same navigation order. The project suite now
has 31 cases (no pin control; the Sessions tab's content, order, click and tab
persistence). A live frame of the Sessions tab was taken by temporarily making
it the default in the installed copy only, then restoring the repository file;
the person's stored tab choice was not written.

## Drag reordering in ProdAdvice2 (2026-11-16)

Project headers (within a machine) and session cards (within a checkout on
PROJECTS, anywhere on SESSIONS) reorder by dragging; native spaces are not
moved. The project suite has 34 cases, including a hand order in SESSIONS,
a click that does not reorder, returning to urgency order, refusing a drag
into another checkout, and a persisted project order. Drag gestures were not
performed in the live window (no pointer automation was used); only a static
live frame after installation was checked.

## One neutral selection (2026-11-16)

Agency selection no longer uses agent colors: a neutral fill for the active
tab, the current session (plus a 2 px bar) and picker rows; hover applies
only to unselected rows. ProdAdvice2 marks as current only the session with
the window's focus (`focused()`), not every tab's focused pane, and project
rows have no fill. A new project case checks this (35 cases). A live frame
after installation showed one highlighted session and a bright active project.

## Sessions sort (2026-11-16)

SESSIONS has the Workshop's two sort buttons: by status, with foldable NEED YOU /
DONE / WORKING / RESTING sections, and your own order, a flat list that a drag
also switches to. A new pixel icon `art/px/order.svg` marks your own order. The
project suite has 36 cases (switching between both sorts, sections present only
by status, a folded section hiding its cards).

## Worktree belonging (2026-11-16)

On PROJECTS everything a project owns hangs on a 1 px rail under its fold arrow:
the main checkout's sessions first, then each git worktree, which branches off
that rail with a short tick and carries its own rail for its sessions; its header
shows the branch in mono and a `WORKTREE` tag. Fold arrows in ProdAdvice2 are
solid 16 px chevrons (`art/px/fold-down.svg`, `fold-right.svg`) instead of pixel
ones. Ids `project-content-<key>` and `checkout-box-<key>` are new;
existing ids are kept. Checked in a live frame of the installed copy (the
PROJECTS view was forced in that copy only for the frame, then restored).
On PROJECTS the current session lights its stretch of the project rail (a 2 px
bar drawn over the rail line, which is now a plain 1 px div painted first) instead of a bar on the card; SESSIONS, which has
no rail, keeps the card bar. The focused-session test checks both placements.

## 0.4.0: layout names, updater, preview (2026-11-16)

Layouts renamed (hyphens, not spaces: Herdr 0.1.16 rejects the whole keys.json when a
`layout:<name>` section contains a space, seen live and reverted at once): ProdAdvice → **PA-Light**, ProdAdvice2 → **ProdAdvice
Advanced** (recommended). Themes: `PA-Light-Night/Day`, `ProdAdvice
Advanced Night/Day`; each profile names its dark theme (`darkThemeName`). Code
asks `advanced()` instead of comparing layout names; former names still map to
their profiles. `install.py --update` replaces an earlier install (refuses on
edited package files, keeps `limits.local.json`, removes files the new version
no longer has, swaps renamed key sections); a home under a linked folder now
installs. Installer suite: 18 cases (update from a simulated 0.3 install, refusal
on an edited file, kept limits, missing install, linked home). Appearance suite:
13 (former names). Herdr 0.1.16 is the tested version. preview.png and the
Advanced thumbnail were redrawn from preview.html/the SVG with fictional data
and rendered with agent-browser; they are illustrations, not native frames.
Renamed again the same day to the short **PA-Advanced** / **PA-Light** (themes
`PA-*-Night`, `PA-*-Day`, previews `layouts/pa-*.png`); the brief
`ProdAdvice-Advanced` / `ProdAdvice-Light` names also map to their profiles and
are listed in `former_layouts` so `--update` removes them and prints the switch.

## Real app icons in "Open in" (2026-11-16)

file-tab shows VS Code's and Obsidian's own icons, converted at run time from
the apps installed on the Mac (`mdfind` by bundle id, else `/Applications`;
`CFBundleIconFile`; `sips -Z 64` to `mods/file-tab/app-icons/<id>.png`, redone
only when the app's icon is newer). No logo is shipped; without the app the
neutral badge stays. The conversion script was run on this Mac: both PNGs were
made, a missing app exits 3, a second run reuses the PNG. The installer neither
packages nor tracks `app-icons/`, and uninstall removes its PNGs. The UI suite
stubs the conversion (no files written into the repository) and checks the
requests and the fallback; the installed menu itself was not opened live.

## Updater and Herdr-written layouts (2026-11-16)

The first live `--update` refused because Herdr writes window state into
`layouts/PA-*.json` (pane header color for the focused agent, the open side
panel, column widths). Layout files no longer block update or uninstall: update
keeps the installed layout while the package's copy is unchanged (receipt digest
equals the package digest), else installs the new one and keeps the old as
`.before-update`; uninstall removes them. Installer suite: 22 cases. A dry run
against the real install now plans one file (file-tab/main.js) and keeps both
layouts.

## Release v0.4.0 (2026-11-16)

`verify.py` passes. In temporary homes with Herdr 0.1.16's stock mods: a clean
install of this tree and an update from the 0.3 commit `f6f2248` both pass
`herdr-app check` for all five mods and leave only the PA-* layouts and themes.
The author's own install was updated from the repository with `--update`
(layouts kept) and runs PA-Advanced without errors; the "Open in" app icons were
confirmed in the live window by the author.
