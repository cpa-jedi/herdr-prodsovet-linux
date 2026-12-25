# ProdAdvice Advanced (PA-Advanced)

English · [Русский](README.ru.md)

> **Linux edition.** This is [cpa-jedi/herdr-prodsovet-linux](https://github.com/cpa-jedi/herdr-prodsovet-linux),
> an independent edition of [ProdAdvice / herdr-prodsovet](https://github.com/Dan4eck/herdr-prodsovet) by Dan4eck.
> It adds Linux as a third platform, Claude limits through Claude Code's own status line (no token),
> commit subjects through Claude Code when Codex is absent, CloseRouter spending in the status bar for
> Hermes users, and personal sizes in `appearance.local.json` that survive updates. macOS and Windows code
> paths are kept. Not affiliated with or endorsed by the original author; report issues here, not upstream.

See [IMPROVEMENTS.md](IMPROVEMENTS.md) for what this edition adds over upstream v0.7.0.

**Every agent, under its project.**

A layout for the [Herdr](https://github.com/herdrdev/herdr-app) desktop app: projects,
worktrees and agent sessions in one sidebar tree, and your files, Git, GitHub and Issues
beside the terminal. The interface is in English, with Russian one click away.

![Illustration of PA-Advanced with fictional data, not a screenshot](preview.png)

## Install

You need macOS, Windows or Linux, Herdr (opened at least once), Git, `python3` and `rg`
(`brew install ripgrep`). The GitHub and Issues panels also use `gh`. On Linux also
`gio` and `xdg-open` (clipboard and `https://` links use Herdr's built-in API). Give this to your agent:

```text
Install the Herdr layout PA-Advanced from https://github.com/cpa-jedi/herdr-prodsovet-linux
at tag v0.7.0-linux.9. Clone that tag, read ACCESS.md and tell me what the mods run and read.
Run `python3 install.py` on macOS and Linux or `py install.py` on Windows (a dry run,
it writes nothing) and show me the plan. After I agree, run it again with --apply, without
--with-limits. If a name or a key is already taken, stop and ask me. Then run
`herdr-app check` on each of the five installed mods and switch with:
herdr-app do layout.switch --name PA-Advanced
```

Please use this prompt rather than the **Copy** line in the Gallery: that line points at
the moving `main` branch, and copying the layouts and mods by hand leaves out the themes,
the thumbnails, the keys and the update receipt.

<details>
<summary>By hand, Windows and Linux</summary>

macOS:

```sh
git clone https://github.com/cpa-jedi/herdr-prodsovet-linux
cd herdr-prodsovet-linux
git checkout v0.7.0-linux.9
python3 install.py           # the plan; writes nothing
python3 install.py --apply
herdr-app do layout.switch --name PA-Advanced
```

Windows 10/11 x64, in PowerShell, with [Python 3](https://www.python.org/downloads/):

```powershell
winget install BurntSushi.ripgrep.MSVC   # if rg is missing; then restart Herdr
git clone https://github.com/cpa-jedi/herdr-prodsovet-linux
cd herdr-prodsovet-linux
git checkout v0.7.0-linux.9
py install.py --apply
herdr-app do layout.switch --name PA-Advanced
```

The Windows port has been there since v0.5.0, but v0.7.0 itself was not run natively on
Windows. Reports are welcome in [Issues](https://github.com/cpa-jedi/herdr-prodsovet-linux/issues).

Linux (on Debian, Ubuntu and Mint; other systems
need the same programs from their own packages):

```sh
sudo apt install git ripgrep
git clone https://github.com/cpa-jedi/herdr-prodsovet-linux
cd herdr-prodsovet-linux
git checkout v0.7.0-linux.9                  # the release tag
python3 install.py --apply
herdr-app do layout.switch --name PA-Advanced
```

`gio` (package `libglib2.0-bin`) and `xdg-open` (`xdg-utils`) come with most desktops;
the installer names anything missing. Clipboard and `https://` links use Herdr's built-in
API (no `xclip`/`xsel`/`wl-clipboard` required; without them, in a custom layout with neither
`prodsovet` status nor `my-files`, restoring the prior clipboard after popup paste is skipped).
The Linux port was tested on Linux Mint 22.3 with Cinnamon on X11, Herdr App 0.1.20 and Core 0.1.23; GNOME and KDE were not run.

</details>

v0.7.0 was tested on macOS with Herdr App 0.1.18 and Core 0.1.22. The installer stops when a name or key is taken
(`--skip-conflicting-keys` keeps your keys) and never switches your layout by itself.

## What you get

**One tree.** Sessions are grouped by project, worktrees sit on the line of their
project, and the current session is highlighted in place. The SESSIONS tab is the same
agents as one flat list, by status or in your own order. `Cmd+N` opens a project on this
or another machine; `+` starts a session, terminal or worktree.

**Agents you can read at a glance.** Every agent has an animated pixel mascot: it works,
asks for attention, finishes and sleeps. Claude Code, Codex, Gemini, Hermes and
Antigravity each have their own; Antigravity is a bubbling flask. Sub-agents appear
beneath their parent, and a detached one can go back to it from its card or tab menu.
On macOS, Antigravity sessions are named after their conversation.

**Files beside the terminal.** A file tree, file tabs with an editor, Markdown preview,
and local image preview on macOS and Linux (`png`, `jpg`/`jpeg`, `gif`, `webp`, `svg`, `ico`,
fitted without upscaling, showing name, size and resolution when known; files over 20 MB skip
the preview and keep the open buttons),
and project search with `Cmd+Shift+O`: file names, text in files and open terminals.
Drag a file or folder from the tree, or an open file by its name in the editor, onto a
terminal to paste its path. Dropped onto a terminal on another machine, a local file is
copied there by Herdr. A file another program changes reloads in its tab unless you have
unsaved edits.

**Changes, GitHub, Issues and Tasks.** Review and commit, see the branch, its pull request and
workflows, read, create and edit issues through your `gh`, and track project tasks in
`BACKLOG.local.md` (or another `BACKLOG.<name>.local.md` in the same folder) at the project
root (Git or a plain folder; worktrees use the main checkout) right beside the terminal (quick
capture into `## Новые`, status cycling, move to `## Сделано`, and release tags, keeping
untouched lines byte-for-byte intact). The chosen list is remembered per project tab; the open list's
name under the panel header opens a menu of lists with, on the local machine, an item that
creates a new one, and `team/backlog.py list|current|use` lets an agent pick the list for its
tab. While Changes is on screen
it suggests a commit subject by itself: this runs your own Codex CLI, if it is
installed, and sends excerpts of the diff through your Codex account. Without Codex it
runs your Claude Code once (`claude -p` with Haiku, no tools) and sends them through your
Claude account. Nothing is committed until you press Enter or Commit.

**Nothing closed is lost.** The ARCHIVE tab keeps closed sessions and terminals for 90 days,
including agents that left with `/exit`. "Resume" continues the same Claude Code, Antigravity or
Hermes conversation in its last folder with its original flags, or opens a shell there; "Hide"
puts a card away. Session ids are read from the agents' own local metadata: see [ACCESS.md](ACCESS.md).

**Fork a conversation.** `Cmd+Shift+F` opens a fork of the focused Claude Code or Codex
conversation in a new tab; the original stays where it is. Codex needs
`/title thread-id thread-name project-name` once: see [RECIPE.md](RECIPE.md). On Linux
the fork was checked with Claude Code; Codex was not run there.

## Keys

| macOS | Windows, Linux | Does |
|---|---|---|
| `Cmd+N` | `Ctrl+Shift+N` | open a project |
| `Cmd+P` | `Ctrl+Shift+K` | pick a session |
| `Cmd+T`, `Cmd+D` / `Cmd+Shift+D` | `Ctrl+Shift+T`, `Ctrl+Shift+O` / `Ctrl+Shift+E` | terminal, split right / down in the project root |
| `Cmd+Shift+O` | `Ctrl+Shift+S` | search the project |
| `Cmd+Shift+F` | `Ctrl+Shift+Y` | fork the conversation |
| `Cmd+S` | `Ctrl+S` | save in the editor |

Linux has no `Ctrl+T`, which shells and fzf use in the terminal: a new terminal is
`Ctrl+Shift+T` there. The file tree and search keys are in `keys.json`,
`keys.windows.json` and `keys.linux.json`.

## Privacy

Mods run programs and work with your files. [ACCESS.md](ACCESS.md) lists what each one
reads, runs and sends. There is no telemetry. Agent usage limits (`claude`, `codex`,
`antigravity`) are off by default in `limits.local.json` and appear in the collapsible
right-side Limits block (`#limits`, visible even when `Files` is hidden). Claude's numbers
can come from Claude Code's own status line, with no token, on every system; without it,
on macOS only, the Claude source reads Claude Code's token from your Keychain. The
Antigravity source runs your `agy`. Read ACCESS.md before turning them on.

## Limits block configuration

The Limits block reads `~/.config/herdr-app/data/prodsovet/limits-panel.json` (honoring
`$HERDR_APP_HOME`) and auto-creates it with defaults if missing:

```json
{
  "version": 1,
  "agents": ["claude", "codex", "antigravity"],
  "providers": [
    { "id": "cr", "type": "closerouter", "name": "CloseRouter", "enabled": true },
    { "id": "hermes", "type": "hermes-local", "name": "Hermes", "enabled": true }
  ]
}
```

- `agents`: ordered list of agent limit rows (`claude`, `codex`, `antigravity`), still gated by enabled sources in `limits.local.json`.
- `codexSessionWarnTokens`: input-token threshold for the Codex session guard (default `5000000`; set `0` to disable). Active sessions (event within the last 15 minutes) at or above the threshold show a small `⚠` icon right after `Codex` in `LIMITS` (no extra row, no width or bar shift; tooltip lists project, path, terminal, start time, tokens, and whether the lead was notified), are marked with `⚠` in `agent-limits.py`, and trigger one soft `hc send` notice per doubling (`5M`, `10M`, `20M`, …) to the parent/lead terminal (finish the current step, write a handoff, then close and continue in a new session; state kept in `codex-guard.json` as session IDs and thresholds only).
- `providers`: ordered list of token/spending providers (`closerouter`, `hermes-local`). Set `"enabled": false` to hide one, rename via `"name"`, or pass `"path"` for `hermes-local` (defaults to `~/.hermes/state.db`). Unknown provider `type` values are safely skipped.

## Agent team

The PA-Advanced roles (OPEN PROJECT window, block 03 ROLES) are written to
`roles.json`, and the mod keeps `roles-rules.md` next to it. Claude Code, Codex,
Antigravity and Hermes read that file from their own global instructions, so the
rules follow the role, not the agent: change who is orchestrator, helper or reviewer
and the next task uses the new role. The file covers the task protocol
(`ACK` / `DONE` / `BLOCKED`, task and report files), a worktree for every agent that
writes code, short reviews (diff only, checks once per round, up to 4 rounds, a fresh
reviewer session per task), usage limits and cleanup.

Right-click a project row in `PROJECTS` and choose "Agent roles…" to edit that project's roles, models and effort in the same editor without opening a project or tab.

`roles.json` format version 2 lets one agent hold several roles in the same project
and attach a model and effort level to each role: an entry is a role string, `null`
(no role in this project) or an object `{ "roles": ["orchestrator", "helper"],
"models": { "orchestrator": { "model": "claude-opus-5-6", "effort": "high" },
"helper": { "model": "claude-sonnet-5-6" } } }` (version 1 files still load and are
rewritten as version 2). In `OPEN PROJECT` (block `03 ROLES`), the role buttons toggle
multiple roles, `Unassigned` clears all roles (`null`), `Default` applies to the whole
agent entry, and each selected role expands a compact row with a model field, effort
buttons (click again to clear) and up to 5 suggestion chips; the first local session
launches with the primary role's flags (`launchSpec`) and previews the model and effort
in the caption under the folder. Right below roles for local non-home projects (hidden
on remote machines), the `CLAUDE SKILLS` block lists `~/.claude/skills/*/SKILL.md`
and `<project>/.claude/skills/*/SKILL.md` with an `On` / `/name` (`user-invocable-only`)
/ `Off` switch saved atomically to `<project>/.claude/settings.local.json`
(`skillOverrides`) on `Start project`, preserving other keys and leaving corrupt JSON untouched. In the `SESSIONS` sidebar, multi-role agents show
`+<N>` beside the primary role (all roles and models in the tooltip), terminals launched
by a parent show the sole non-orchestrator role when there is exactly one, and clicking
a multi-role project badge makes no change (edit in `OPEN PROJECT`). When an agent has several roles, a user-opened session takes
`orchestrator` if present (otherwise the first role in `orchestrator, helper,
reviewer` order), while a session launched by the lead takes the role named in the
task file (it must be in the list, otherwise `BLOCKED`; unnamed tasks fall back to
`helper` if present, else `reviewer`). The orchestrator passes `models[<role>]` to
the launched agent as flags before the agent command (`hc run` parameters): `claude`
`--model M --effort E`, `codex` `-m M -c model_reasoning_effort="E"`, `agy` `--model
M --effort E`, `pi` `--model M --thinking E`, `hermes` `-m M` (no effort); without a
model the agent starts with its default flags. Codex with a model is started by the
program's full path, `"$(command -v codex)" --no-daemon`: the bare name `codex` is
taken by an `hc` template, which turns everything after it into task text.

Three helper programs ship in `mods/prodsovet/team/`:

- `agent-limits.py [agent]` shows Claude, Codex, Antigravity and Hermes limits (Claude
  only from `claude-statusline.py`'s local file — never macOS Keychain or an OAuth
  token; never CloseRouter or any API key; returns `NO DATA` when the file is absent;
  Hermes prints the shared Codex/OpenAI windows alongside its verdict), lists which
  Codex sessions used the shared OpenAI window and from which folders, and exits `0`
  (give the agent work), `1` (do not) or `2` (no data).
- `hc-approve.py <terminal>...` approves a helper's routine permission prompts once
  (reads without secret patterns, `Write`/`Edit`/`trust` prompts inside safe roots, and
  commands without risky patterns whose recognised absolute, `~/`, and relative
  write/delete paths stay inside safe roots) and stops with exit code `3` on anything
  risky (`sudo`, push, secrets, system paths, writes/deletes outside safe roots, or
  unrecognised prompts) so you decide. Safe roots come from the watched terminals' Git
  project and worktrees, `~/agent-handoff`, `/tmp`, `TMPDIR`, and `--root`, with
  `HOME`, `/` (and their symlinks) excluded from every source; relative write/delete
  paths are resolved against the terminal's `cwd` (and paths with `..` are rejected
  when `cwd` is unknown).
- `backlog.py list|current|use <name>` shows the project backlog lists, prints the selected
  file's absolute path (falling back to the main list with a warning on stderr), or selects
  `BACKLOG.<name>.local.md` (`<name>` is `[a-z0-9-]{1,32}`, not `local`/`main`; the main list
  is `main`/`local`) for the current terminal's project tab. It reads `$HC_TERMINAL_ID`
  through `hc get` (`cwd` and the `herdr.space` label) and stores the choice in
  `data/prodsovet/backlogs.json` atomically under a lock.

### AFK Mode

The coffee cup button on a project's row in PROJECTS (projects on this computer) opens AFK Mode: pick
2, 5, 10 or any number of hours from 1 to 24 and press Start. A new Claude Code lead opens in that
project (in your tab's folder, if that tab is in a subfolder of it), takes the `-[ ]` tasks from «Новые» of its backlog list, never waits for you, merges and
installs finished work into the local main branch and ends with a summary; the row shows until
when, and Turn off ends it early. Pressing Start again continues the open AFK session of that project tab; close the AFK tab to start fresh. Separately, a 30, 60 or 90 minute button lets agents push, with
or without the mode: `team/afk.py push` sends the main copy's branch only to its Git upstream,
shown on the panel before you confirm, without force or tags (no upstream, no button). Installing
outside the project may still be stopped by a personal prohibition in your Claude settings.

## PA-Light

The package also installs PA-Light, with the original look: separate Spaces and Workshop
panels, rounded panes, Files and Changes at the right. New things come to PA-Advanced.

## Themes

`install.py` installs all 38 themes into Herdr's `themes/` directory (selectable in **Settings → Look** without overwriting your current theme choice):

With this many themes, the Settings window of Herdr 0.1.21 may show an `interrupted` error; opening the window
again helps. Terminals and your selected theme are not affected, and the cause is in Herdr itself.

- **PA layouts:** `PA-Advanced-Night`, `PA-Advanced-Day`, `PA-Light-Night`, `PA-Light-Day`
- **Catppuccin** (MIT, `licenses/Catppuccin-MIT.txt`): `Catppuccin Latte` (light), `Catppuccin Frappe`, `Catppuccin Macchiato`, `Catppuccin Mocha` (dark)
- **Tokyo Night** (Apache-2.0, `licenses/TokyoNight-Apache-2.0.txt`): `Tokyo Night`, `Tokyo Night Storm`, `Tokyo Night Moon` (dark), `Tokyo Night Day` (light)
- **Everforest** (MIT, `licenses/Everforest-MIT.txt`): `Everforest Dark` (medium), `Everforest Light` (medium)
- **Rosé Pine** (MIT, `licenses/RosePine-MIT.txt`): `Rose Pine Moon` (dark), `Rose Pine Dawn` (light)
- **Gruvbox Material** (MIT, `licenses/GruvboxMaterial-MIT.txt`): `Gruvbox Material Dark` (medium), `Gruvbox Material Light` (medium)
- **Nord** (MIT, `licenses/Nord-MIT.txt`): `Nord` (dark)
- **Dracula** (MIT, `licenses/Dracula-MIT.txt`): `Dracula` (dark)
- **Kanagawa** (MIT, `licenses/Kanagawa-MIT.txt`): `Kanagawa Wave` (dark), `Kanagawa Lotus` (light)
- **Atom One** (MIT, `licenses/AtomOne-MIT.txt`): `One Dark` (dark), `One Light` (light)
- **Solarized** (MIT, `licenses/Solarized-MIT.txt`): `Solarized Dark` (dark), `Solarized Light` (light)
- **Ayu** (MIT, `licenses/Ayu-MIT.txt`): `Ayu Mirage` (dark), `Ayu Light` (light)
- **Night Owl** (MIT, `licenses/NightOwl-MIT.txt`): `Night Owl` (dark), `Light Owl` (light)
- **Nightfox** (MIT, `licenses/Nightfox-MIT.txt`): `Nightfox` (dark), `Dayfox` (light)
- **GitHub** (MIT, `licenses/GitHubVSCodeTheme-MIT.txt`, `licenses/PrimerPrimitives-MIT.txt`): `GitHub Dark Dimmed` (dark), `GitHub Light` (light)
- **Flexoki** (MIT, `licenses/Flexoki-MIT.txt`): `Flexoki Dark` (dark), `Flexoki Light` (light)
- **Alabaster** (MIT, `licenses/Alabaster-MIT.txt`): `Alabaster` (light)
- **PaperColor** (MIT, `licenses/PaperColor-MIT.txt`): `PaperColor Light` (light)

## Update and remove

Update, from the clone (`py` instead of `python3` on Windows). `v0.7.0-linux.9` is an example,
use the tag of the release you want:

```sh
git fetch --tags
git checkout v0.7.0-linux.9
python3 install.py --update          # the plan
python3 install.py --update --apply
```

Package files you edited are not overwritten: the update stops before writing and names
them. Layout files are the exception, because Herdr stores panel sizes in them: if a
release changes a layout, the new one is installed and yours stays beside it as
`….json.before-update`.

Remove, after switching to another layout:

```sh
python3 install.py --uninstall --apply
```

`herdr-app check` can leave two generated files in each mod folder, and a later install
then stops there. What to do: [Uninstall](RECIPE.md#uninstall).

## More

[RECIPE.md](RECIPE.md) how it works · [APPEARANCE.md](APPEARANCE.md) fonts, colors, sizes ·
[VALIDATION.md](VALIDATION.md) what was checked · [CHANGELOG.md](CHANGELOG.md) ·
[PUBLISHING.md](PUBLISHING.md) development

If it saves you time, a star on GitHub helps others find it in the Herdr Gallery.

Code under Apache-2.0; third-party material and mascots are in [NOTICE](NOTICE) and
`licenses/`. An unofficial community project, not affiliated with Herdr, Anthropic or
OpenAI.
