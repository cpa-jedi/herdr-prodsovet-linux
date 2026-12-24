# Improvements in the Linux edition

This is [cpa-jedi/herdr-prodsovet-linux](https://github.com/cpa-jedi/herdr-prodsovet-linux), an independent Linux edition of [Dan4eck/herdr-prodsovet](https://github.com/Dan4eck/herdr-prodsovet) based on v0.7.0. Existing macOS and Windows code paths are kept. Code is licensed under Apache-2.0; third-party materials and mascots are listed in [NOTICE](NOTICE) and `licenses/`.

## Linux port

**What it does**

- Adds Linux support in `install.py` and across all five mods (`prodsovet`, `my-files`, `file-tab`, `find`, `session_fork`), with Linux key bindings in `keys.linux.json` (Windows bindings without `Ctrl+T`, which shells and `fzf` use; a new terminal is `Ctrl+Shift+T`).
- Implements Linux file and desktop actions using Herdr's built-in clipboard (`write_to_clipboard`/`read_from_clipboard`) and `open_url` (`https://`), plus `mods/my-files/system.py` and `mods/my-files/file-ops.py`: exclusive rename via `renameat2` (`RENAME_NOREPLACE`); Trash via `gio trash` (fallback `trash-put` or `kioclient`); opening local files and app links (`vscode://`, `obsidian://`) with `xdg-open` (fallback `gio open`) while refusing programs, scripts, and launchers; revealing items in the file manager via D-Bus `org.freedesktop.FileManager1.ShowItems` (fallback to opening the folder with `xdg-open` / `gio open`).
- Adds Linux app icon lookup (`mods/file-tab/app-icon.py`) from `.desktop` entries (including Flatpak and Snap exports) for VS Code and Obsidian, plus image dimension reading (`mods/file-tab/image-size.py`) so Markdown preview draws pictures.
- Supports Claude Code session fork on Linux (including npm `node` and `~/.local/share/claude/versions/<x.y.z>`), Antigravity conversation titles via `/proc/<pid>/fd` (`mods/prodsovet/antigravity-titles.py`), `"Choose…"` instead of `"Finder…"` in Open project outside macOS, and commit subject suggestions via `claude -p` (Haiku, no tools, MCP servers, or user settings) when Codex is absent.

**How to enable / configure**

- Install `git`, `python3`, `ripgrep`, `xdg-utils` (`xdg-open`), and `libglib2.0-bin` (`gio`); `install.py` names any missing dependencies (no `xclip`/`xsel`/`wl-clipboard` needed).
- Run `python3 install.py --apply` and switch the layout with `herdr-app do layout.switch --name PA-Advanced`.

**Limitations**

- Tested on Linux Mint 22.3 (Cinnamon, X11, Nemo) with Herdr App 0.1.20 and Core 0.1.23.
- Wayland, GNOME, KDE, and Codex on Linux (including Codex session fork on Linux) have not been tested.

## Claude limits via Claude Code statusLine

**What it does**

- Shows Claude Code's 5-hour (`5h`) and 7-day (`7d`) usage windows in the status bar on any OS without reading an OAuth token or contacting Anthropic's API from this package.
- `mods/prodsovet/claude-statusline.py` receives `rate_limits` from Claude Code on stdin, writes them to `~/.cache/herdr-prodsovet/claude-limits.json` (`$XDG_CACHE_HOME` if set), and prints a short status line (`Model · 5h N% · 7d N%`) for Claude Code.
- `mods/prodsovet/limits.py` reads that cache file first on every system and resets expired windows to `0%`. On macOS only, it falls back to the Keychain OAuth token if the file is missing; on Linux and Windows, no token is read.

**How to enable / configure**

- Enable limits during installation (`--with-limits`, or set `"claude": true` in `~/.config/herdr-app/mods/prodsovet/limits.local.json`).
- Add to `~/.claude/settings.json` (the installer does not modify Claude Code's settings):
  ```json
  "statusLine": {"type": "command", "command": "python3 ~/.config/herdr-app/mods/prodsovet/claude-statusline.py"}
  ```

**Limitations**

- Numbers update only while a Claude Code session is running and reports `rate_limits`.
- Without this `statusLine` entry, Claude limits do not appear on Linux or Windows.

## CloseRouter spending & standalone Limits block (Hermes, `hermes-local`)

**What it does**

- Separates agent limits (`Claude`, `Codex`, `Antigravity` in an `Agent | 5H | 7D` table with plan/fact mini-bars and reset times in tooltips) and provider token/spending blocks into a dedicated collapsible right-side block (`#limits`) in `PA-Advanced` and `PA-Light` (`12–13 px` typography), unloading the bottom status bar and staying visible even when `#panel` (`Files`/`Changes`) is hidden.
- Uses a single shared 180 s poller (`mods/prodsovet/limits-service.js` + `shared("prodsovet.limits.v1")`) so `agy -p /usage` and provider queries never run twice per cycle.
- Supports pluggable provider adapters (`closerouter` billing + `hermes-local` read-only SQLite numeric aggregation over `~/.hermes/state.db` `sessions` for `D`/`7D`/`30D` without keys, network, or message text), configured via `~/.config/herdr-app/data/prodsovet/limits-panel.json` (`$HERDR_APP_HOME`, auto-created on first run with sensible defaults).

**How to enable / configure**

- Agent limits still respect `~/.config/herdr-app/mods/prodsovet/limits.local.json` (`--with-limits`).
- Customize agent order/visibility, provider order, names, `enabled` flags, or `hermes-local` DB `path` in `~/.config/herdr-app/data/prodsovet/limits-panel.json`. Unknown provider `type` entries are skipped safely.

**Limitations**

- `closerouter` shows spending across the entire CloseRouter account (all keys) and requires a Hermes CloseRouter provider and key.
- `hermes-local` shows local SQLite token counts and Hermes's recorded `estimated_cost_usd` (`actual_cost_usd` fallback), not live provider wallet balance.

## Per-element sizing via `appearance.local.json`

**What it does**

- Lets you override profile settings (text sizes, metrics, fonts, colors) and layout block sizes (`blocks`, mapping a block `id` to `px` from 8 to 2000, such as the `status` strip or `sidebar`) in `~/.config/herdr-app/appearance.local.json` without editing package files.
- `sync_appearance.py` applies those overrides over `appearance_profiles.json` and records the updated file checksums in `.herdr-prodsovet-install.json`. `install.py` re-applies `appearance.local.json` after every install and `--update`, so updates do not treat regenerated files as manual edits.

**How to enable / configure**

- Create `~/.config/herdr-app/appearance.local.json`, for example:
  ```json
  {"PA-Advanced": {"text": {"status": {"body": 13}}, "blocks": {"status": 26}}}
  ```
- Run `python3 ~/.config/herdr-app/sync_appearance.py`. To restore package defaults, delete the file and run the script again.

**Limitations**

- Profile overrides may only set fields that already exist in `appearance_profiles.json` with matching types; unknown keys, wrong types, or missing block IDs fail validation.
- `blocks` accepts `8` to `2000` px and only affects layout blocks that already have a `size` field; stock Herdr UI components keep their own sizing rules.

## ARCHIVE tab

**What it does**

- Adds an `ARCHIVE` tab next to `PROJECTS` and `SESSIONS` in `PA-Advanced` to keep closed sessions and terminals for 90 days in `~/.config/herdr-app/data/prodsovet/archive.json` (under 1 MiB).
- Records closed tabs and panes, closed spaces, agent `/exit` (seen while the Herdr window is open), crashes or restarts, and finished terminals imported from `herdr-core` (`hc ls --all`, `hc get`). Sub-agents fold under their parent card.
- Card actions: **Resume** continues a Claude Code, Antigravity, or Hermes conversation (`--resume <id>`) with recognized long-lived flags in its last folder; **Start afresh** launches the agent there when no session ID was found; **Open terminal** opens a new shell there for plain terminals or other programs; **Hide** moves a card to the hidden/resumed list (**Return** restores it) without removing anything from `herdr-core`.
- `mods/prodsovet/sessions.py` looks up session IDs read-only in local agent metadata within fixed folders (live/closed Claude Code files under `~/.claude`, live Antigravity locks via `/proc/<pid>/fd` or `lsof` and `~/.gemini/antigravity-cli/history.jsonl`, and Hermes `sessions` in `state.db`). An ID matched only by folder and time is marked with `?` (`continues the conversation?`).

**How to enable / configure**

- Built into `PA-Advanced` (`prodsovet` mod); no separate setup is needed. Requires a Herdr version providing `hc`, `readTextFile`, and `writeTextFile`.

**Limitations**

- `/exit` while the Herdr window is closed is recorded as a plain close when the tab closes; on Windows, `/exit` appears only when the terminal closes.
- Helpers whose parent could not be read from `herdr-core` at import time may be missed.
- Remote machines have no session ID lookup, so **Resume** starts the agent afresh there.
- Verified with automated tests and live core/resolver probes on Linux Mint 22.3; live clicks on the ARCHIVE tab in the Herdr window, live core-crash recovery, remote machines, macOS, and Windows were not tested live yet (see [VALIDATION.md](VALIDATION.md)).

## Agent roles (`roles.json`)

**What it does**

- Lets you assign each agent type (`claude`, `agy`, `hermes`, `codex`, and other specific keys or generic keys with OSC 7501 `app`) a role — **Orchestrator** (`orchestrator`), **Helper** (`helper`), **Reviewer** (`reviewer`), or unassigned — globally in `defaults` and per project in `projects`.
- Stores roles in `~/.config/herdr-app/data/prodsovet/roles.json` and maintains `~/.config/herdr-app/data/prodsovet/roles-rules.md` beside it (under `$HERDR_APP_HOME`), both written atomically with compare-and-swap and a key-level operation queue (re-reading on dialog open, window focus throttled to 2 s, and before writes; corrupt or newer-version files are left untouched and surfaced as an error). The generated rules cover orchestrator delegation of safe routine approvals vs asking the user, helper execution rules, reviewer `PASS`/`FAIL` arbitration, and post-task cleanup.
- Adds section `03 ROLES` before `04 FOLDER` in the **OPEN PROJECT** dialog (with `Orchestrator`, `Helper`, `Reviewer`, and `Unassigned` choices; hidden for remote machines while keeping `04` for folder; saves via CAS before `space.new` / `space.select` and rejects project-scoped overrides for `HOME`), and adds a compact role badge on local **SESSIONS** cards (`ORC`/`HLP`/`REV`/`—`) that cycles `inherit default -> orchestrator -> helper -> reviewer -> disabled in project (null) -> inherit default` from fresh queue state without focusing or dragging the row.

**How to enable / configure**

- Built into `PA-Advanced` (`prodsovet` mod); requires Herdr `readTextFile` and `writeTextFile`.
- Global agent instructions (`~/.claude/CLAUDE.md`, `~/.gemini/GEMINI.md` / `~/.gemini/config/GEMINI.md`, `~/.hermes/SOUL.md`, `~/.codex/AGENTS.md` or `$CODEX_HOME/AGENTS.md`) are not modified by the package or installer; reference `roles-rules.md` and `roles.json` separately if desired.

**Limitations**

- Project overrides apply to local folders only; `HOME` (`~`) and remote machines use defaults only (remote cards show a neutral non-editable badge).
- Verified with unit and mocked-host UI tests (`test_roles.mjs`, `test_projects.mjs`, `verify.py`); live Herdr window clicks, live agent re-reads, remote machines, macOS, and Windows were not tested live here.

## Clickable waiting indicator in the status bar

**What it does**

- Turns the `! WAITING N` / `! ЖДУТ N` badge in the `prodsovet` status bar into a clickable button with a localized tooltip (`Go to waiting session` / `Перейти к ждущей сессии`).
- Counts and cycles over all blocked sessions seen by `SESSIONS`: pane-owning agents (`status === "blocked"`) and live pane-less descendant sub-agents (`status === "blocked"` or `"error"`), without duplicating kept sub-agents.
- Orders sessions oldest-waiting first (`since` ascending, falling back to `status_ms`, with `null` at the end, then by name and address) and jumps using `agent.focus` (across spaces, settled tabs, sub-agents, and remote machines). Each click re-reads live state and advances round-robin after the currently focused waiting session (or after the last visited one, or to the first item).

**How to enable / configure**

- Enabled by default whenever the `prodsovet` status bar (`role: "status"`) is shown (including `PA-Advanced` and `PA-Light`); no extra settings are needed.

**Limitations**

- Remote agents on older cores that omit `since` sort after timed sessions by name and address; offline/unavailable remote machines cannot be focused while disconnected.
- Verified with unit and mocked-host UI tests (`test_waiting.mjs`, `verify.py`) and `herdr-app check`; interactive clicks in a live Herdr GUI window were not tested in this run.

## Prompt preview tooltip on "Needs you" badges

**What it does**

- Hovering over the `NEEDS YOU` / `ЖДЁТ ТЕБЯ` label on expanded session cards (`PROJECTS` / `SESSIONS`) or the `Needs you` / `Ждёт тебя` pill on sub-agent rows opens a narrow wrapped popup (`max_w(260)`) after a configurable delay (default `200` ms) showing what the agent is asking for (`Allow: <command>`, `Question: …`, or the last meaningful lines).
- Reads the terminal screen strictly on hover after the delay (never during `render()` or background timers), trying Herdr's synchronous `terminalRows` first and falling back to `hc read <address> --json` (1.5 s timeout) for inactive tabs, pane-less sub-agents, and remote machines; shows `Ждёт ответа…` / `Needs your input…` while loading and falls back to `report.msg` or a neutral label on error/empty screen.
- Masks secret-shaped values (`Bearer …`, `*TOKEN*=`, `*KEY*=`, `*SECRET*=`, `*PASSWORD*=`, JWTs, long base64/hex) as `***`, keeps previews strictly in RAM (cached by `(address, status, since)`), cancels timers on pointer exit, and stays suppressed during card drag-and-drop.

**How to enable / configure**

- Enabled by default; compact `!` markers in the collapsed rail and folded headers stay plain without a popup.
- Optionally customize delay and length in `~/.config/herdr-app/data/prodsovet/config.json` (read-only, reloaded on focus at most once every 2 s; missing or invalid fields fall back to defaults):
  ```json
  {
    "needsYouTooltipDelayMs": 200,
    "needsYouTooltipMaxChars": 160
  }
  ```
- Valid bounds: `needsYouTooltipDelayMs` in `0..5000` ms, `needsYouTooltipMaxChars` in `20..2000` characters.

**Limitations**

- Prompt extraction relies on common TUI layouts for Claude Code, Antigravity (`agy`), and Hermes, with a generic tail fallback for custom prompts.
- Remote machines over SSH can show the loading label briefly while `hc read` runs, or fall back to `report.msg` if the 1.5 s timeout expires.
- Verified with unit and mocked-host UI tests (`test_prompt_preview.mjs`, `verify.py`) and `herdr-app check`; interactive hover timing in a live Herdr GUI window was not tested in this run.

## Inline "Yes / No" permission buttons on blocked cards

**What it does**

- Adds compact inline `Yes` / `No` (`Да` / `Нет` in Russian, with `Allow once` / `Разрешить один раз` and `Deny` / `Отклонить` tooltips) buttons next to `NEEDS YOU` / `ЖДЁТ ТЕБЯ` on expanded main session cards (`AGENTS`, `PROJECTS`, `SESSIONS`) when the blocked prompt is strictly recognized as a permission request with explicit one-time approval and explicit deny actions.
- Keeps classification (`(address, since)` keyed, concurrency-capped at 4) strictly in background tasks and RAM — never reading terminal screens synchronously during `render()` and never persisting prompts or classifications to `localStorage`, files, or logs.
- Never triggers or auto-selects session/always approvals (`always`, `for this session`, `don't ask again`, `allow all`) and hides buttons on free-form questions (`AskUserQuestion`, `Type something`, ambiguous multi-choice menus), sub-agent rows (`subRow`), and collapsed `!` markers.
- On click, guards against double-clicks in flight, isolates mouse events from card focus and drag-and-drop, verifies the terminal is still `live` and `blocked`, re-reads the screen via `terminalRows` / `hc read` to confirm the prompt signature is unchanged, and only then dispatches the one-time keys with `hc keys` (supporting both local and `<machine>/` remote addresses); aborts with a warning notification if the prompt changed.

**How to enable / configure**

- Enabled automatically for blocked main session cards; no extra settings or hooks are required.

**Limitations**

- Only standard permission prompts with clear one-time digits or `[y/N]` confirmation (Claude Code, Antigravity `agy`, Hermes) show inline buttons; unkeyed button bars or custom prompts remain reachable by focusing the terminal.
- Verified with unit and mocked-host UI tests (`test_permission_actions.mjs`, `verify.py`) and `herdr-app check`; clicking buttons in a live Herdr GUI window against running agent terminals was not tested in this run.

## Pixel-art mascots for Agy and Hermes

**What it does**

- Replaces the smooth SVG rigs for **Agy** (`antigravity-*.png`) and **Hermes** (`hermes-*.png`) with crisp pixel-art `2048×128` (`16`-frame) sprite strips matching the workspace pixel-art aesthetic and the exact 16-frame animation rhythm of **Claude** (`Clawd`):
  - **Agy (Antigravity):** Classic Official rainbow arch based on AgyPet (`github.com/yvs1n/agypet`, MIT, `licenses/AgyPet-MIT.txt`) — alternating dance steps with a `4 px` hop and green sparks in `working`, startled eyes + blinking `!` in `blocked`, continuous looping double-bounce with cyan checkmark (`#00ffc3`) in `done`, and `3 px` breathing + `Zzz` in `idle`. Removes the one-shot drain clamp from `artFrame` / `Agents.track`.
  - **Hermes:** original `32×32` pixel Nous Girl bust (black bob with `1 px` `#8a8a99` silhouette outline, `#f2dcc0` face, white/status headband) inspired by `NousResearch/hermes-agent` (MIT, `licenses/NousResearch-MIT.txt`) — subtle nod/sway, blink, running green pulse and tiny flying envelopes in `working`, red pulsing headband + `!` in `blocked`, looping double-bounce + cyan checkmark in `done`, and dimmed sleeping breathing + `Zzz` in `idle`.

**How to enable / configure**

- Active automatically whenever creature artwork is installed in `mods/prodsovet/art/creatures/`; preview all creatures together in the `zoo` view.

**Limitations**

- Verified with `verify.py` (including the updated looping `antigravity-done` test in `tests/test_projects.mjs`) and `herdr-app check`; live sidebar rendering in an open Herdr window is visual after update.

## Smooth project tab dragging

**What it does**

- Adds smooth horizontal drag-and-drop reordering to the `prodsovet` project tab bar (`mods/prodsovet/file-tabs.js` and pure geometry helper `mods/prodsovet/tab-drag.js`) whenever a space has more than one tab.
- Requires a `5 px` horizontal pointer threshold before starting drag so normal tab clicks, active close buttons, right-click menus, and double-click `tab.rename` stay unaffected.
- Renders the dragged tab as a floating `#tab-drag-ghost` overlay above the tab strip (sidestepping GPUI lack of `z_index` while hiding the underlying flex slot with `opacity(0)`) and slides same-space neighbors smoothly aside using native GPUI `.spring("left", { response: 180, damping: 1, epsilon: 0.5 })` calculated across measured tab widths (`on_size_change`, zoom-adjusted via `settings().zoom`).
- On release, runs a `150 ms ease-out` `.transition("left")` settling animation (`SETTLE_MS = 160` ms) to the target slot before issuing `tab.move` and clearing motion properties so there is no post-move double-bounce; smoothly returns the ghost and neighbors to the original slot if cancelled back onto its own slot or dropped outside the tab strip.
- Enforces single-space (`owner`) boundaries in multi-space unified checkouts (`PA-Advanced`), keeping tabs belonging to other spaces unmoved and un-targetable.

**How to enable / configure**

- Active by default in `PA-Advanced` and `PA-Light` whenever a space contains at least two tabs; no configuration required.

**Limitations**

- Auto-scrolling the tab strip near horizontal edges during a drag is intentionally omitted in this step.
- Verified with unit tests (`tests/test_tab_drag.mjs`), mocked-host UI tests (`tests/test_projects.mjs`), full `verify.py`, and `herdr-app check`; live pointer smoothness inside an open Herdr GUI window is checked after installation.

## Unified session renaming

**What it does**

- Adds a single shared custom name per live terminal (`address`) persisted in `shared("prodsovet.sessionNames.v1")` via `mods/prodsovet/session-names.js` and `mods/prodsovet/session-rename.js` (normalized whitespace, trimmed, up to `60` characters; empty value resets to automatic titles and clears any stale manual `tab.name`).
- Right-clicking session cards in `SESSIONS` / `PROJECTS` opens `SessionMenu` (`Rename` / `Переименовать`, plus `Reset name` / `Сбросить имя` when named); helper sub-agent rows (`sub-menu.js`) include the same `Rename` and `Reset name` items in their existing context menu. Both open a centered `RenameSession` dialog backed by `gpui-base` `InputState`/`Input` (`Enter` saves, `Esc` cancels, auto-focused with selection).
- Shows the unified name identically across sidebar cards, card tooltips, project tabs (`file-tabs.js`), pane headers (`PaneHead` in `main.js`), waiting indicator (`waitingAgents`), quick switcher (`picker.js`), and closed-session `ARCHIVE` (`archive-model.js` / `archive.js`), using priority `custom > legacy manual tab.name > auto`.
- Double-clicking a tab or picking `Rename` in `file-tab-menu.js` edits the tab's lead session (first agent/terminal pane) so cards and tabs never diverge; on split tabs, tabs display and rename their lead session while individual cards show each session's own name.

**How to enable / configure**

- Enabled automatically in `prodsovet`; right-click any session card/helper row or double-click a tab.

**Limitations**

- Stale entries for exited terminals are pruned conservatively when saving/resetting (sparing offline remote hosts and archived sessions).
- Verified with unit and mocked-host UI tests (`test_session_names.mjs`, `test_projects.mjs`, `test_archive.mjs`, `verify.py`) and `herdr-app check`; live keyboard input in an open Herdr GUI window is visual after installation.

## Themes

**What it does**

- Makes all five mods (`prodsovet`, `my-files`, `file-tab`, `find`, `session_fork`) cross-theme compatible with Herdr's built-in presets (`Graphite`, `Ink`, `Moss`, `Paper`, `Herdr 98`/`win98`), repo themes (`themes/*.json`, `extras/themes/*.json`), and user themes (`~/.config/herdr-app/themes/*.json`, including `atom-one-dark` with 8-digit translucent tokens).
- Replaces hardcoded UI color literals (`KIND_COLORS`, `MARK`, `#000000` tile letters, `#000000a0`/`#ffffff` video overlay badge, and non-theme brand/agent/pane accents when another theme is selected in `settings().theme_dark`/`theme_light`) with `theme()` fields, `alpha()`, `safeTheme()` fallbacks for partial themes, and WCAG-luminance `contrastText()` ink selection on colored tiles.
- Enforces the ban on new hardcoded color literals in `verify.py` (with an explicit allowlist limited to generated `appearance.js` theme palettes and legacy layout-cleanup constants in `palette.js`) and verifies all views across every theme in `tests/test_theme_matrix.mjs`.

**How to enable / configure**

- Works automatically with any theme picked in Herdr (`Settings -> Look -> Theme`); packaged `PA-*` terminal pane tints remain active only while the matching packaged theme is selected.

**Limitations**

- Verified on mocked host renders across built-in presets, repo `themes/*.json` and `extras/themes/*.json`, and readable user themes (`tests/test_theme_matrix.mjs`), plus `verify.py` and `herdr-app check`; live visual inspection in an open Herdr window is done after merge and install.

## Planned

Future improvements will be added here.
