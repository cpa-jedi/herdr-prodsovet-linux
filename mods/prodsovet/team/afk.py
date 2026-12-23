#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
"""AFK Mode state of the current project and the only push an agent may make.

  python3 -I afk.py status   is AFK Mode on, is the push window open
  python3 -I afk.py target   where the button would allow a push (read only)
  python3 -I afk.py push     push exactly there, while the window is open

Only the buttons in Herdr write data/prodsovet/afk.json; this script never does.
No other arguments: the address cannot be chosen from the command line.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time

# Found from where the script is installed, so the environment cannot point it elsewhere.
STATE = Path(os.path.abspath(__file__)).parents[3] / "data" / "prodsovet" / "afk.json"
HOUR = 3_600_000


def git(*args, cwd=None):
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_") or k.startswith("GIT_SSH")}
    return subprocess.run(["git", *args], cwd=cwd, env=env, capture_output=True, encoding="utf-8", errors="replace")


def out(*args, cwd=None):
    r = git(*args, cwd=cwd)
    return r.stdout.strip() if r.returncode == 0 else ""


def clean(text):
    """Drop `user:password@` from addresses."""
    return re.sub(r"(\b[a-z][a-z0-9+.-]*://)[^/\s'\"]*@", r"\1", text, flags=re.I)


def project_key():
    return re.sub(r"[/\\]\.git$", "", out("rev-parse", "--path-format=absolute", "--git-common-dir"))


def entry():
    """The stored record of this project; {} when there is none or the file is broken."""
    cwd = Path(os.path.realpath(os.getcwd()))
    key = project_key()
    try:
        projects = {os.path.normcase(k): v for k, v in json.loads(STATE.read_text(encoding="utf-8"))["projects"].items()}
        for candidate in [key] if key else [str(p) for p in (cwd, *cwd.parents)]:
            found = projects.get(os.path.normcase(candidate))
            if isinstance(found, dict):
                return found
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        pass
    return {}


def open_until(record, hours):
    """`until` in ms while it lies in the future and within the longest button."""
    until = record.get("until") if isinstance(record, dict) else None
    now = time.time() * 1000
    return until if type(until) in (int, float) and now < until <= now + hours * HOUR else None


def target():
    """The upstream of the branch checked out in the main copy."""
    key = project_key()
    if not key:
        return {"project": os.path.realpath(os.getcwd()), "error": "not-git"}
    first = out("worktree", "list", "--porcelain").split("\n\n")[0].splitlines()
    info = dict(line.partition(" ")[::2] for line in first)
    root = info.get("worktree")  # read the settings where push runs, not in the caller's folder
    result = {"project": key, "root": root}
    local = info.get("branch", "").removeprefix("refs/heads/")
    if not local:
        return {**result, "error": "no-branch"}
    remote = out("config", "--get", f"branch.{local}.remote", cwd=root)
    branch = out("config", "--get", f"branch.{local}.merge", cwd=root).removeprefix("refs/heads/")
    urls = out("remote", "get-url", "--push", "--all", remote, cwd=root) if remote not in ("", ".") else ""
    if not branch or not urls:
        return {**result, "error": "no-upstream", "local": local}
    return {**result, "local": local, "remote": remote, "branch": branch,
            "url": clean(", ".join(urls.splitlines())), "urlSha": hashlib.sha256(urls.encode()).hexdigest()}


def status():
    """Prints the rules that apply right now; agents follow this output."""
    record = entry()
    push = record.get("push")
    window, afk = open_until(push, 1.5), open_until(record, 24)
    stamp = lambda ms: time.strftime("%Y-%m-%d %H:%M", time.localtime(ms / 1000))
    if not (afk or window):
        return print("AFK Mode: выключено, обычные правила.") or 0
    print(f"""AFK Mode: включён до {stamp(afk)}, пользователя нет.
Без вопроса: разработка в worktree, слияние готового и проверенного в основную локальную ветку, установка.
Никогда: sudo, секреты, force, удаление вне проекта и его worktree, чужие программы, правка настроек прав; отказ не обходить ни скриптом, ни другим агентом.
Нужно решение пользователя или получен отказ: записать с причиной и идти дальше; в конце сводка: сделано, слито, поставлено, ждёт решения.
Срок вышел: новых задач не брать, не сливать и не ставить, написать сводку.""" if afk
          else "AFK Mode: выключен — вопросы, слияние и установка по обычным правилам.")
    print(f"""Push разрешён до {stamp(window)}: {push.get('remote')}: {push.get('local')} -> {push.get('branch')}.
Отправляет только ведущий командой `python3 -I {os.path.abspath(__file__)} push`, когда работа готова и проверена; обычный `git push` не запускать.
Перед этим проверить отправляемые коммиты на личные данные и секреты.""" if window
          else "Push: не разрешён, на GitHub не отправлять.")
    return 0


def push():
    allowed = entry().get("push")
    if not open_until(allowed, 1.5):
        print("afk: push is not allowed now; only the user's button opens the window", file=sys.stderr)
        return 1
    now = target()
    if now.get("error") or any(now[k] != allowed.get(k) for k in ("local", "remote", "branch", "urlSha")):
        print("afk: the upstream differs from the one the user confirmed; not pushed", file=sys.stderr)
        return 1
    r = git("-c", "push.followTags=false", "-c", f"remote.{now['remote']}.mirror=false", "push",
            "--no-follow-tags", "--recurse-submodules=no", now["remote"],
            f"refs/heads/{now['local']}:refs/heads/{now['branch']}", cwd=now["root"])
    print(clean(r.stdout + r.stderr).strip())
    return r.returncode


def main(argv):
    commands = {"status": status, "push": push, "target": lambda: print(json.dumps(target())) or 0}
    if len(argv) != 1 or argv[0] not in commands:
        return print("usage: afk.py status | target | push", file=sys.stderr) or 2
    return commands[argv[0]]()


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")  # Windows consoles
    sys.exit(main(sys.argv[1:]))
