# Access and data flow

The installer copies files locally and merges selected key bindings. It does not
contact GitHub, change your active layout, install agent hooks or upload data.

| Component | Access / side effects |
|---|---|
| File manager | Lists chosen workspace folders, reads Git metadata, executes Python filesystem operations on selected local paths. Can create, rename, copy, move and send items to macOS Trash after user actions. Dragging a local file from the tree or editor onto a remote terminal transfers it to that machine through Herdr. |
| File editor | Reads/saves selected files through Herdr. Unsaved drafts persist in local mod storage. External editor actions run `open`. To show the real VS Code/Obsidian icons it finds the installed apps (`mdfind`, else `/Applications`), reads their icon name (`PlistBuddy`) and converts the icon once with `sips` into `mods/file-tab/app-icons/` (removed on uninstall). Nothing is downloaded. |
| Search | Runs `rg` and shell utilities in the workspace. Can open results or send selected text/path to the focused agent via terminal input and clipboard. |
| Clipboard actions | Use `pbcopy`/`pbpaste`; temporary clipboard replacement/restoration is possible when sending text to an agent. |
| Tabs / agents | Read Herdr space/terminal/agent metadata (including live branches) and Git repository identity. Project identity is checked once for a new folder in the background, with a new check when Herdr reports a branch for a cached plain folder or a previous check failed (retry after 1, 5 and 15 minutes, then every 15 minutes); persist project associations and fold state locally; user actions can launch terminals/agents or close tabs. Focused agent may change pane styling in this layout. A sub-agent's menu can give it a pane, send it back or stop it (`terminal.keep`/`park`/`kill`) after explicit user actions. A Claude Code turn that ends with background shells plays Herdr's done sound and posts a local notification. |
| Antigravity session titles (macOS, Linux) | For live local Antigravity processes, matches the foreground PID to its open conversation lock with `lsof`, reads that conversation’s title from the local SQLite summary store, and shares the display name between Herdr panels. |
| Session fork | Reads the focused terminal via `hc`, local Codex SQLite thread IDs or Claude per-process session metadata; launches a new agent process with an explicit conversation ID. On remote spaces these commands execute there. |
| GitHub / Issues panels | Run the user's `gh` CLI in the focused repository (on its machine for remote spaces). The GitHub panel only reads. The Issues panel reads issues, labels and the login, and after explicit user actions creates, edits, comments on, closes or reopens issues, changes labels and assigns or unassigns the user. Nothing runs in the background except list refreshes. |
| Tasks panel (PA-Advanced) | Reads the open `BACKLOG.local.md` or `BACKLOG.<name>.local.md` at the focused project root — the main checkout root for linked worktrees (`git rev-parse --git-common-dir` without `/.git`), otherwise `--show-toplevel` or the plain folder — (on its machine for remote spaces, read-only there) and watches the root folder for changes on the local machine. Remembers the chosen list per project tab (space id) in `~/.config/herdr-app/data/prodsovet/backlogs.json` (under `$HERDR_APP_HOME`, via Herdr's `readTextFile`/`writeTextFile` compare-and-swap with atomic replace; missing or corrupt file means the main list; names are limited to `[a-z0-9-]{1,32}`, not `local`). After explicit user actions on the local machine, creates the open list from a template or updates it atomically via Herdr's `writeTextFile` compare-and-swap (adding a task to `## Новые`, changing a task's status or moving it to `## Сделано`, or editing its `(выпуск …)` suffix), leaving all untouched lines and line endings intact; a missing selected list falls back to `BACKLOG.local.md` with a note and never writes another file. |
| Commit suggestions | Reads local Git status and diffs, including untracked text files. Sends bounded excerpts through the user's Codex CLI/account for an automatic suggested subject, only while the Changes panel is on screen and the window is in front. Uses an ephemeral read-only session without user configuration or hooks. Without Codex, the same excerpts go to Anthropic through the user's Claude Code sign-in: one `claude -p` run with Haiku, its own short system prompt, no tools (`--tools ""`), no MCP servers (`--strict-mcp-config`), no user or project settings and so no hooks (`--setting-sources ""`), no slash commands or skills, no saved session, in an empty temporary folder. The result fills the message input automatically; only Enter/Commit stages all changes and commits. Remote repositories use manual messages. |
| Claude limits (opt-in) | First reads `~/.cache/herdr-prodsovet/claude-limits.json`, written by `claude-statusline.py` from the numbers Claude Code gives its own status line (below); no token, no network. Without that file, on macOS only: runs macOS `security` to read Claude Code's OAuth token from Keychain. Sends that token as an Authorization header only to Anthropic's HTTPS usage endpoint. Prints only limit values or error class names, not tokens. |
| Codex limits (opt-in) | Reads up to 15 recent local session JSONL files for `rate_limits`. No network request. Supports `CODEX_HOME`. |
| Antigravity limits (opt-in) | Runs the installed Antigravity CLI (`agy -p /usage --output-format json`) in an empty temporary folder to read Gemini 5-hour and weekly quota windows. Does not read Antigravity credentials directly. |
| Archive (PA-Advanced) | Keeps its journal in `~/.config/herdr-app/data/prodsovet/archive.json` (written through Herdr with a compare-and-swap; under 1 MiB; records older than 90 days drop out). Reads Herdr's terminal list (`hc ls --all`, `hc get`) and never removes anything from it. "Resume" runs `herdr-app do tab.new` or `space.new` with the agent, its recognised long-lived flags and `--resume <id>`; prompts, one-off options and unrecognised arguments are never repeated. To find session ids, `sessions.py` reads only local metadata, read-only and within fixed folders (symlinks leading out are refused): live Claude Code: `~/.claude/sessions/<pid>.json`; closed Claude Code: the `sessionId`, `cwd` and `timestamp` fields from the first 30 lines (64 KiB) of up to 200 files in `~/.claude/projects/<folder>/`; live Antigravity: which `presence/<uuid>.lock` its process holds open (`/proc/<pid>/fd` links on Linux, `lsof` on macOS); closed Antigravity: `conversationId`, `workspace` and `timestamp` from the last 2 MiB of `~/.gemini/antigravity-cli/history.jsonl`; Hermes: the columns `id, source, cwd, started_at, ended_at` of the `sessions` table in `state.db` (SQLite, read-only). Each batch is limited to 2 s, 8 MiB and 400 files. It never opens message tables, conversation text, `~/.claude/.credentials.json`, `~/.hermes/auth.json`, `~/.hermes/.env`, `~/.hermes/config.yaml`, `/proc/*/environ` or `/proc/*/cmdline`, and prints only ids and status codes. Remote machines: no id lookup; "Resume" starts the agent afresh there. |
| CloseRouter spending (opt-in) | For Hermes Agent users on CloseRouter (pay per token). Reads `~/.hermes/config.yaml` (or `$HERMES_HOME`) for custom providers whose `base_url` is `api.closerouter.dev`, and the first one's API key the way Hermes does: from the environment, else `~/.hermes/.env`. Sends that key only to `https://api.closerouter.dev/v1` (`GET /usage` for the last 30 days by day, `GET /usage` with `group_by=api_key` for D / 7D / 30D, `GET /v1/keys` for key names, `GET /credits`), polled about every three minutes by the shared limits panel service while the limits block is shown. Outputs only safe key names (replacing key-like labels, known full ids, and short `<=4`-char unnamed ids with `key N`, or using a 4-character id tail for longer unnamed ids) and finite spending/token sums plus balance; if `/keys` or grouped `/usage` fails or returns an unrecognized shape, omits the per-key breakdown and keeps account totals. Never prints or stores API keys or full key ids. |
| Hermes local spending (`hermes-local`) | Reads local token (`input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_write_tokens`), call counts, and cost (`estimated_cost_usd` / `actual_cost_usd`) columns strictly read-only (`?mode=ro`) from `sessions` (`started_at`) in `~/.hermes/state.db` (or configured `path`) for `D` / `7D` / `30D`. Refuses symlinked DB paths, uses no keys or network, and never queries `messages`, titles, prompts, or secrets. |
| Limits panel config (`limits-panel.json`) | Auto-creates `~/.config/herdr-app/data/prodsovet/limits-panel.json` (under `$HERDR_APP_HOME`, via Herdr `readTextFile`/`writeTextFile`) with sensible defaults (`codexSessionWarnTokens`: `5000000`; `0` disables the Codex session guard) when absent; never overwrites user edits or corrupt files. Shares one 180 s poll cache via `shared("prodsovet.limits.v1")`. |
| Codex session guard (`limits.py`, `limits-service.js`, `limits-ui.js`) | Opt-in alongside Codex limits: when Codex is enabled in `limits.local.json` and `codexSessionWarnTokens > 0`, `limits.py --panel-config` scans local Codex session JSONL logs active within the last 15 minutes reading only `session_meta` (`cwd`, `id`), timestamps and numeric `token_count` input token fields (never conversation text) and returns `codexHeavy: [{cwd, tokens, since, session}]` (with `~` replacing `HOME`) plus `codexHeavyStartedMs` (epoch ms per session for matching). On its background timer (never in `render()`), `limits-service.js` matches heavy sessions unambiguously by physical `cwd` and launch-window creation time (`hc ls --json` + `hc get <addr> --json` for `created_ms`, 5 s timeout; `created_ms - 5 s <= start <= created_ms + 120 s`), requires the parent to be listed as `live` and distinct from the Codex terminal itself, persists the threshold in memory and in `~/.config/herdr-app/data/prodsovet/codex-guard.json` **before** sending (only session IDs and thresholds; unreadable/corrupt or unwritable state files suppress sending without overwriting), and sends one soft `hc send <parent> ...` warning per session and per doubling (`5M`, `10M`, `20M`, …) with a 75 s timeout (> 60 s draft wait) asking the lead not to interrupt the current step, write a handoff, close the session, and continue in a new one. Tooltip metadata (`terminal`, workspace name from `hc ls` `where`, and whether the warning was sent / already attempted / unconfirmed / missing lead) stays in RAM only for the `9 px` `⚠` icon beside `Codex` (no extra row or layout shift; after a restart, already-notified active sessions resolve terminal and project once without re-sending). If no unambiguous live Codex terminal and live non-self parent exist, or if `hc` is unavailable, only the `⚠` icon is shown. |
| Agent roles (PA-Advanced) | Reads and writes `~/.config/herdr-app/data/prodsovet/roles.json` and keeps `~/.config/herdr-app/data/prodsovet/roles-rules.md` in sync (under `$HERDR_APP_HOME`, via Herdr's `readTextFile`/`writeTextFile` compare-and-swap, under 1 MiB). Resolves local project keys from the terminal's initial `cwd` (`terminals()` / `hc get <address> --json`), physical path (`pwd -P` or `file-ops.py resolve`), and local `git rev-parse` metadata (`HOME` and remote machines never receive project entries). Does not edit `~/.claude`, `~/.gemini`, `~/.hermes`, `~/.codex`, or `~/.pi` files. |
| Team tools (`mods/prodsovet/team/`) | Run only when an agent or the user starts them; nothing runs in the background. `agent-limits.py` imports `limits.py` and calls `claude_status_line()` (local numeric file only — `claude()` and its macOS Keychain / OAuth branch are never called; missing file yields `NO DATA`), `codex()`, `antigravity()` and `hermes_local()` (`closerouter()` is never called, so no API key or token is read), and reuses `limits.py`'s Codex session reader (`session_meta.cwd`/`id`, timestamps and `token_count` numbers from local session JSONL files of the last 5 hours), marking heavy active sessions with `⚠` based on `codexSessionWarnTokens` from `limits-panel.json` without changing the exit code; it prints only percentages, reset times (including the shared Codex/OpenAI windows on the Hermes row), folders and token counts, never conversation text. `backlog.py list|current|use` reads the current terminal via `hc get` (`cwd` and the `herdr.space` label), resolves the project root like the TASKS panel (linked worktrees use the main checkout), lists `BACKLOG*.local.md`, reads `backlogs.json` and writes the space's choice atomically (temporary file in the same folder + rename), refusing names outside `[a-z0-9-]{1,32}` (not `local`) and files that do not exist. `hc-approve.py` reads watched terminals via `hc get` / `hc read`, collects safe roots from their `git rev-parse --git-common-dir`, `git worktree list`, `~/agent-handoff`, `/tmp`, `TMPDIR` and `--root` (filtering out `HOME`, `/` and their symlinks across all sources), checks prompts against risky patterns plus `Write`/`Edit`/`trust` targets and recognised absolute, `~/` and relative paths in write/delete commands (resolving relative paths against the terminal's `cwd`, and rejecting relative paths with `..` when `cwd` is unknown), and answers only with `hc keys <terminal> Enter` (the one-time option) when the prompt is routine; risky or unrecognised prompts stop it with exit code 3. |
| Needs-you prompt tooltip | Reads optional preferences read-only from `~/.config/herdr-app/data/prodsovet/config.json` (under `$HERDR_APP_HOME`, via `readTextFile`, throttled on focus to 2 s; never creates or writes the file). Strictly on pointer hover over a card's `NEEDS YOU` / `ЖДЁТ ТЕБЯ` label or sub-agent `Needs you` / `Ждёт тебя` pill after the configured delay, reads the tail of that terminal's visible screen via Herdr's `terminalRows`, falling back to `hc read <address> --json` (1.5 s timeout, including remote machines and pane-less sub-agents). Masks secret-shaped substrings (`***`), keeps extracted previews in memory only (never written to `localStorage`, files, or logs), and performs no network requests or background polling. |
| Permission Yes/No quick actions | For visible `blocked` main session cards (never collapsed `!` badges or sub-agent rows), spawns asynchronous background classification using `terminalRows` with an `hc read <address> --json` fallback (1.5 s timeout, max 4 concurrent checks, cached strictly in RAM by `(address, since)` and never written to disk/`localStorage`/logs). Only after explicit user click on `Yes`/`Да` or `No`/`Нет`, re-checks live+blocked state, re-reads the screen to verify an unchanged prompt signature (aborting with a warning notification on mismatch), and sends only the one-time approval or explicit deny key sequence via `hc keys <address> ...` (including remote `<machine>/` terminals). |

### On Windows

| Component | Access / side effects |
|---|---|
| Python | Found as `py -3` (else `python`), run in UTF-8 mode. `python3` is not used locally: on Windows it is often the Microsoft Store stub. |
| File manager | `file-ops.py` renames with `os.rename` (refuses an existing name, like `RENAME_EXCL`) and moves items to the Recycle Bin with the Shell's `SHFileOperationW` (undoable). If Windows cannot recycle an item, it asks before deleting it for good. Windows-invalid and reserved names (`CON`, `NUL`, …) are refused. |
| Clipboard, open, reveal | `system.py` reads and writes clipboard text with the Windows API, opens files and links with the default app (`os.startfile`) and shows items in Explorer (`SHOpenFolderAndSelectItems`). It never runs a shell string. Programs and scripts (`.exe`, `.bat`, `.cmd`, `.ps1`, `.js`, `.lnk`, …) are refused instead of opened; links are limited to `http(s)://`, `vscode://` and `obsidian://`. |
| File editor | "Open in" opens `vscode://file/…` and `obsidian://open?path=…` links. App icons are not converted (neutral badges). |
| Search | Runs `rg` directly (no `sh`/`head`); the first 400 result lines are kept. |
| Session fork | Finds Herdr's core as `hc` or `herdr-core` (PATH, then `%LOCALAPPDATA%\Programs\herdr-core`). npm installs of Claude Code and Codex are accepted when they run as `node.exe`, with Herdr's agent status as the deciding check. |
| Commit suggestions | Same as macOS; the helper reads the diff itself instead of receiving it in argv (Windows limits a command line to 32,767 characters). `codex` is found through PATH (`codex.cmd` for npm installs). |
| Limits | `--with-limits` turns on Codex and Antigravity. The Keychain Claude source is not ported to Windows (below); the status line source works when `claude` is set to `true` in `limits.local.json`. `hermes-local` queries only numeric session columns in `state.db` read-only. |

### On Linux

| Component | Access / side effects |
|---|---|
| Python | `python3`. |
| File manager | `file-ops.py` renames with `renameat2` and `RENAME_NOREPLACE` (an existing name fails in the kernel, like `RENAME_EXCL`; a file system without it gets a checked rename). Moves items to the desktop Trash with `gio trash`, else `trash-put` (trash-cli), else `kioclient move … trash:/`; the item can be restored from the Trash. |
| Clipboard, open, reveal | Uses Herdr's built-in clipboard (`write_to_clipboard`/`read_from_clipboard`, including 700 ms conditional restore in persistent views on paste-into-agent, with `system.py` `wl-copy`/`xclip`/`xsel` only as fallback if a popup opens without a persistent mod view; without those tools in a layout lacking `prodsovet` status and `my-files`, restoring the prior clipboard is skipped) and `open_url` for `https://` links. `system.py` opens local files and `vscode://`/`obsidian://` links with `xdg-open` (falling back to `gio open` if `xdg-open` is missing or errors), started detached. Shows an item in the file manager through the freedesktop D-Bus call `org.freedesktop.FileManager1.ShowItems` (`dbus-send`; Nautilus, Nemo, Dolphin, Caja, Thunar), else opens its folder with `xdg-open` / `gio open`. It never runs a shell string. Programs, scripts, executable files and launchers (`.desktop`, `.AppImage`, `.sh`, `.py`, `.jar`, `.deb`, …) are refused instead of opened; links are limited to `http(s)://`, `vscode://` and `obsidian://`. |
| File editor | "Open in" opens `vscode://file/…` and `obsidian://open?path=…` links. For the real icons `app-icon.py` finds the app's `.desktop` entry in the XDG application folders (Flatpak and Snap exports included), reads its `Icon=` and copies that PNG from the hicolor theme or `pixmaps` into `mods/file-tab/app-icons/` (removed on uninstall); no conversion. Picture sizes in the Markdown preview are read from file headers by `image-size.py`. |
| Search | Same as macOS: `rg` and shell utilities in the workspace. |
| Session fork | Same as macOS: `hc` and Claude Code's `~/.claude/sessions/<pid>.json`. npm installs of Claude Code and Codex are accepted when they run as `node`, and a native Claude Code started by its versioned path (`~/.local/share/claude/versions/<x.y.z>`), with Herdr's agent status as the deciding check. |
| Antigravity session titles | For the user's own live `agy` processes, reads their open conversation locks from `/proc/<pid>/fd` instead of `lsof`, then the title from the local SQLite summary store, as on macOS. |
| Commit suggestions | Same as macOS: Codex when installed, else Claude Code (above). |
| Limits | `--with-limits` turns on Claude (status line file only, below), Codex and Antigravity in the standalone limits block (and shared `hermes-local` read-only stats via `limits-panel.json`). No token is read on Linux. |

### Claude limits through the status line

Claude Code itself hands its status line command the subscriber's usage limits
(`rate_limits`: `five_hour` and `seven_day`, the numbers `/usage` shows). To show
them in Herdr, add to `~/.claude/settings.json`:

```json
"statusLine": {"type": "command", "command": "python3 ~/.config/herdr-app/mods/prodsovet/claude-statusline.py"}
```

`claude-statusline.py` keeps the latest numbers in
`~/.cache/herdr-prodsovet/claude-limits.json` (`$XDG_CACHE_HOME` if set) and prints
`Model · 5h N% · 7d N%` as Claude Code's status line. Each window (`five_hour`,
`seven_day`) is merged monotonically on write (keeping the higher percentage within
the same reset window, ignoring older windows, and preserving windows missing from
the current update) under a short file lock when `fcntl` is available. `limits.py` reads that file
first on every system; a window whose reset time has passed shows zero. No token is
read and nothing is sent anywhere. The numbers update only while a Claude Code
session runs. Removing the `statusLine` entry stops it; the installer does not
change Claude Code's settings.

### Why the Claude token source is macOS-only

The Keychain Claude limit source reads Claude Code's OAuth token from the macOS Keychain
and calls Anthropic's usage endpoint with it from this package's script.
Anthropic's [Claude Code legal and compliance page](https://code.claude.com/docs/en/legal-and-compliance)
describes subscription OAuth as meant for Claude Code and Anthropic's own apps,
and says other developers may not collect or intermediate Claude.ai credentials
or session tokens. Running the unmodified Claude Code inside Herdr is ordinary
use; reading its token from another program is not. The Windows and Linux ports
therefore leave this source out. On macOS it stays opt-in, as before, and is used
only when the status line file is absent. The status line source above needs no
token and works on every system.

There is no project telemetry, external upload endpoint or bundled credential.
Agents launched by the user retain their own normal network behavior. Herdr
itself and other installed mods have their own policies.

Never publish a copy of the complete Herdr home. `data/`, `shared.json`, `view.json`,
receipts, agent settings, session databases, credentials and local limit settings
belong to the installing user. `.gitignore` is a convenience, not a substitute
for reviewing files before publication.


## Limits (opt-in)

Limits are **off by default**. To enable them at install time, add `--with-limits`
to the planned and applied install commands. After installation, alternatively
copy `mods/prodsovet/limits.example.json` to `limits.local.json` in the **installed**
mod folder and set `claude`, `codex`, and/or `antigravity` to `true`.

Claude first reads the status line file above. Without it, on macOS only, it reads
your own `Claude Code-credentials` Keychain item and uses its OAuth token only against
`https://api.anthropic.com/api/oauth/usage`. With `--with-limits`, Linux enables
`claude` (status line file only), `codex` and `antigravity`; Windows enables `codex`
and `antigravity`. Codex reads recent
local session logs under `CODEX_HOME` (default `~/.codex`). Antigravity runs
`agy -p /usage --output-format json` using your installed, signed-in Antigravity CLI.
This is best-effort,
not a billing source: log values may be stale and provider endpoints/formats may
change. Refresh runs about every three minutes. No account data is shipped.
Remove or disable the local config to stop collection on the next refresh.
