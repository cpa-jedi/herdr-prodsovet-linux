#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
"""List and choose the project backlog list for the current Herdr tab.

Usage:
  python3 -I mods/prodsovet/team/backlog.py list
  python3 -I mods/prodsovet/team/backlog.py current
  python3 -I mods/prodsovet/team/backlog.py use <name>

Lists live in the project root: BACKLOG.local.md (main) and
BACKLOG.<name>.local.md (<name>: [a-z0-9-]{1,32}, not local). The choice is
stored per project tab (space id from the terminal's herdr.space label) in
$HERDR_APP_HOME/data/prodsovet/backlogs.json (default ~/.config/herdr-app),
written atomically through a temporary file and rename. Requires
HC_TERMINAL_ID; cwd and the space label come from `hc get <id> --json`.
Worktrees use the main checkout's root, like the TASKS panel.
"""
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

MAIN = "local"
MAIN_FILE = "BACKLOG.local.md"
LIST_FILE_RE = re.compile(r"^BACKLOG(?:\.([a-z0-9-]{1,32}))?\.local\.md$")
LIST_NAME_RE = re.compile(r"^[a-z0-9-]{1,32}$")
NOT_GIT_RE = re.compile(
    r"not a git repository|не найден git репозиторий|не является репозиторием git",
    re.IGNORECASE,
)


class BacklogError(Exception):
    pass


def is_custom_name(name):
    return isinstance(name, str) and name != MAIN and bool(LIST_NAME_RE.fullmatch(name))


def list_name_from_file(name):
    match = LIST_FILE_RE.fullmatch(str(name))
    if not match:
        return None
    if match.group(1) is None:
        return MAIN
    return match.group(1) if is_custom_name(match.group(1)) else None


def file_name_for(name):
    return MAIN_FILE if name == MAIN else f"BACKLOG.{name}.local.md"


def backlogs_path(env=None):
    env = os.environ if env is None else env
    base = env.get("HERDR_APP_HOME") or str(Path.home() / ".config" / "herdr-app")
    return Path(os.path.expanduser(base)) / "data" / "prodsovet" / "backlogs.json"


def parse_backlogs(text):
    spaces = {}
    if not isinstance(text, str) or not text.strip():
        return spaces
    try:
        raw = json.loads(text)
    except ValueError:
        return spaces
    if not isinstance(raw, dict) or raw.get("version") != 1 or not isinstance(raw.get("spaces"), dict):
        return spaces
    for space_id, name in raw["spaces"].items():
        if isinstance(space_id, str) and space_id and is_custom_name(name):
            spaces[space_id] = name
    return spaces


def serialize_backlogs(spaces):
    clean = {key: spaces[key] for key in sorted(spaces) if is_custom_name(spaces[key])}
    return json.dumps({"version": 1, "spaces": clean}, ensure_ascii=False, indent=2) + "\n"


def selected_name(spaces, space_id):
    name = spaces.get(space_id)
    return name if is_custom_name(name) else MAIN


def read_spaces(env=None):
    try:
        return parse_backlogs(backlogs_path(env).read_text(encoding="utf-8"))
    except OSError:
        return {}


def write_selection(space_id, name, env=None):
    path = backlogs_path(env)
    path.parent.mkdir(parents=True, exist_ok=True)
    spaces = read_spaces(env)
    if name == MAIN:
        spaces.pop(space_id, None)
    else:
        spaces[space_id] = name
    data = serialize_backlogs(spaces)
    fd, tmp = tempfile.mkstemp(prefix=path.name + ".", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def run_hc_get(terminal_id, run=subprocess.run):
    try:
        result = run(["hc", "get", terminal_id, "--json"], capture_output=True, text=True, timeout=15)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise BacklogError(f"Не удалось вызвать hc get: {error}")
    if result.returncode != 0:
        raise BacklogError(f"hc get {terminal_id} завершился с кодом {result.returncode}")
    try:
        data = json.loads(result.stdout)
    except ValueError:
        raise BacklogError("hc get вернул не JSON")
    if not isinstance(data, dict):
        raise BacklogError("hc get вернул не объект")
    return data


def terminal_context(env=None, run=subprocess.run):
    env = os.environ if env is None else env
    terminal_id = (env.get("HC_TERMINAL_ID") or "").strip()
    if not terminal_id:
        raise BacklogError("Не задан HC_TERMINAL_ID: запустите команду из терминала Herdr.")
    data = run_hc_get(terminal_id, run=run)
    cwd = data.get("cwd")
    if not isinstance(cwd, str) or not cwd.strip():
        raise BacklogError("У терминала нет папки (cwd) в hc get.")
    labels = data.get("labels")
    space_id = labels.get("herdr.space") if isinstance(labels, dict) else None
    if not isinstance(space_id, str) or not space_id.strip():
        raise BacklogError("У терминала нет метки herdr.space в hc get.")
    return os.path.normpath(cwd.strip()), space_id.strip()


def ends_dot_git(path_str):
    return path_str.replace("\\", "/").rstrip("/").endswith("/.git")


def strip_dot_git(path_str):
    if not ends_dot_git(path_str):
        return path_str
    parent = path_str.rstrip("/\\")[:-5]
    if not parent:
        return os.sep
    if re.fullmatch(r"[A-Za-z]:", parent):
        return parent + os.sep
    return parent


def project_root(cwd, run=subprocess.run):
    try:
        common = run(
            ["git", "-C", cwd, "rev-parse", "--path-format=absolute", "--git-common-dir"],
            capture_output=True,
            text=True,
            timeout=15,
        )
    except (OSError, subprocess.TimeoutExpired) as error:
        raise BacklogError(f"Не удалось запустить git: {error}")
    common_out = (common.stdout or "").strip()
    if common.returncode == 0 and common_out:
        if ends_dot_git(common_out):
            return os.path.normpath(strip_dot_git(common_out))
        try:
            top = run(
                ["git", "-C", cwd, "rev-parse", "--show-toplevel"],
                capture_output=True,
                text=True,
                timeout=15,
            )
        except (OSError, subprocess.TimeoutExpired) as error:
            raise BacklogError(f"Не удалось запустить git: {error}")
        top_out = (top.stdout or "").strip()
        if top.returncode == 0 and top_out:
            return os.path.normpath(top_out)
        raise BacklogError(
            f"Не удалось определить корень проекта: {(top.stderr or '').strip() or 'git rev-parse --show-toplevel'}"
        )
    if NOT_GIT_RE.search(common.stderr or ""):
        return os.path.normpath(cwd)
    raise BacklogError(
        f"Не удалось определить корень проекта: {(common.stderr or '').strip() or 'git rev-parse --git-common-dir'}"
    )


def list_lists(root):
    try:
        entries = os.listdir(root)
    except OSError as error:
        raise BacklogError(f"Не удалось прочитать папку проекта {root}: {error}")
    has_main = False
    custom = set()
    for entry in entries:
        name = list_name_from_file(entry)
        if name == MAIN:
            has_main = True
        elif name:
            custom.add(name)
    lists = []
    if has_main:
        lists.append(MAIN)
    lists.extend(sorted(custom))
    return lists


def cmd_list(root, space_id, env):
    spaces = read_spaces(env)
    selected = selected_name(spaces, space_id)
    for name in list_lists(root):
        mark = "*" if name == selected else " "
        print(f"{mark} {name}  {file_name_for(name)}")
    return 0


def cmd_current(root, space_id, env):
    spaces = read_spaces(env)
    selected = selected_name(spaces, space_id)
    path = os.path.join(root, file_name_for(selected))
    if selected != MAIN and not os.path.isfile(path):
        print(f"Список {selected} не найден, показан основной.", file=sys.stderr)
        print(os.path.join(root, MAIN_FILE))
        return 0
    if selected == MAIN and not os.path.isfile(path):
        print(f"Файл {MAIN_FILE} не найден.", file=sys.stderr)
    print(path)
    return 0


def cmd_use(root, space_id, name, env):
    if name in ("main", "local"):
        target = MAIN
    elif is_custom_name(name):
        target = name
    else:
        raise BacklogError(f"Неверное имя списка: {name}")
    if not os.path.isfile(os.path.join(root, file_name_for(target))):
        raise BacklogError(f"Файл не найден: {file_name_for(target)}")
    write_selection(space_id, target, env)
    label = "основной" if target == MAIN else target
    print(f"Выбран список: {label} ({file_name_for(target)})")
    return 0


def main(argv=None, env=None, run=subprocess.run):
    args = list(sys.argv[1:] if argv is None else argv)
    try:
        cwd, space_id = terminal_context(env=env, run=run)
        root = project_root(cwd, run=run)
        if args == ["list"]:
            return cmd_list(root, space_id, env)
        if args == ["current"]:
            return cmd_current(root, space_id, env)
        if len(args) == 2 and args[0] == "use":
            return cmd_use(root, space_id, args[1], env)
        raise BacklogError("Использование: backlog.py list | current | use <имя>")
    except BacklogError as error:
        print(f"backlog: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
