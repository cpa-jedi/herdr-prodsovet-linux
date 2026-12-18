#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
"""Watch helper and reviewer terminals and answer routine permission prompts once.

Usage: python3 -I mods/prodsovet/team/hc-approve.py <terminal> [<terminal> ...]
       [--timeout SECONDS] [--dry-run] [--root DIR ...]

Polls the terminals through `hc`. When one is blocked on a permission prompt:
- a routine prompt gets the one-time "yes" (Enter on the pre-selected first
  option; never "always allow" or "persist");
- anything risky or unrecognised stops the script with exit code 3 and prints
  the prompt, so the orchestrator can ask the user.

Safe roots for write/delete/trust prompts are never hardcoded to a personal
folder. They are collected from:
- each watched terminal's Git project root (`hc get <t> --json` -> `.cwd` ->
  `git rev-parse --path-format=absolute --git-common-dir`, without `/.git`) and
  all of its worktrees (`git worktree list --porcelain`);
- `~/agent-handoff`, `/tmp`, and `$TMPDIR` (when set);
- any extra directories passed with `--root DIR` (repeatable).

Exits 0 when every watched terminal is done/idle/ended/gone, 2 on timeout,
3 when a risky or unrecognised prompt requires the user.
Every decision is printed with the prompt text, so the orchestrator can review it.
"""
import argparse
import json
import os
import re
import subprocess
import sys
import time


def _real_home(home=None):
    return os.path.realpath(os.path.expanduser(home if home is not None else "~"))


def normalize_roots(paths):
    seen = set()
    out = []
    for p in paths:
        if not p or not str(p).strip():
            continue
        rp = os.path.realpath(os.path.expanduser(str(p).strip()))
        if rp not in seen:
            seen.add(rp)
            out.append(rp)
    return out


def default_safe_roots(home=None):
    base_home = _real_home(home)
    roots = [
        os.path.join(base_home, "agent-handoff"),
        "/tmp",
    ]
    tmpdir = os.environ.get("TMPDIR")
    if tmpdir and tmpdir.strip():
        roots.append(tmpdir.strip())
    return normalize_roots(roots)


HOME = os.path.expanduser("~")
SAFE_ROOTS = default_safe_roots()

# Always ask the user, whatever the paths.
RISKY = [
    r"\bsudo\b", r"\bsu\s", r"git\s+push", r"\bgh\s+(release|pr|issue|repo|api)\b",
    r"git\s+tag\b", r"(?-i:branch\s+-D)\b", r"--force\b", r"reset\s+--hard", r"clean\s+-[a-z]*f",
    r"\.env\b", r"auth\.json", r"credentials", r"config\.yaml", r"\.netrc", r"id_rsa|id_ed25519",
    r"\btoken\b", r"api[_-]?key", r"secret",
    r"\bapt(-get)?\b", r"\bdpkg\b", r"\bsnap\b", r"systemctl", r"\bservice\s",
    r"pip3?\s+install", r"npm\s+(i|install)\s+-g", r"curl[^|]*\|\s*(ba)?sh", r"wget\b",
    r"(^|\s)/(etc|usr|boot|opt|var)/",
    r"\.claude/", r"\.gemini/", r"\.hermes/", r"\.codex/", r"settings(\.local)?\.json",
    r"\bkill(all)?\b", r"\bpkill\b", r"\bchmod\b", r"\bchown\b", r"\bdd\b", r"mkfs",
    r"curl\s+[^\n]*(-X\s*(POST|PUT|PATCH|DELETE)|--data|-d\s)",
]
# Destructive or writing operations: allowed only when every absolute path is under safe roots.
WRITES = [
    r"\brm\b", r"\bmv\b", r"\bcp\b", r"\btee\b", r">", r"\bunlink\b", r"rmtree",
    r"os\.remove", r"open\([^)]*['\"][wa]", r"write_text", r"\bsed\s+-i", r"\btruncate\b",
]
PATH_RE = re.compile(r"(?<![\w.@+~-])(?:~/|/)[\w.@+*-][\w./@+*-]*")
# Redirects that write nothing real.
NULL_REDIRECT = re.compile(r"\d?>&?\s*(/dev/null|&?[12])\b|\d>&\d")
# The package install (`python3 -I install.py --update --apply`, then
# `herdr-app check|status`) writes ~/.config/herdr-app itself; it has no rm/cp/mv
# of its own, so once null redirects are ignored it passes, while an explicit
# rm/cp/mv into ~/.config still stops.


def hc(*args):
    return subprocess.run(["hc", *args], capture_output=True, text=True, timeout=30)


def _strip_dot_git(path_str):
    cleaned = path_str.rstrip("/\\")
    if cleaned.endswith("/.git") or cleaned.endswith("\\.git"):
        return cleaned[:-5] or os.sep
    return cleaned


def _is_broad_root(real_path, real_home):
    return real_path == real_home or real_path == os.sep or (
        len(real_path) == 3 and real_path[1:] == ":\\"
    )


def git_project_roots(cwd, run=subprocess.run, home=None):
    """Return the Git project root (common dir without /.git) and all worktrees for cwd."""
    if not cwd or not str(cwd).strip():
        return []
    real_home = _real_home(home)
    try:
        common_res = run(
            ["git", "-C", cwd, "rev-parse", "--path-format=absolute", "--git-common-dir"],
            capture_output=True,
            text=True,
            timeout=10,
        )
    except (OSError, subprocess.TimeoutExpired):
        return []
    if common_res.returncode != 0:
        return []
    common_raw = (common_res.stdout or "").strip()
    if not common_raw:
        return []
    candidates = [_strip_dot_git(common_raw)]
    try:
        wt_res = run(
            ["git", "-C", cwd, "worktree", "list", "--porcelain"],
            capture_output=True,
            text=True,
            timeout=10,
        )
        if wt_res.returncode == 0:
            for line in (wt_res.stdout or "").splitlines():
                if line.startswith("worktree "):
                    wt_path = line[len("worktree "):].strip()
                    if wt_path:
                        candidates.append(wt_path)
    except (OSError, subprocess.TimeoutExpired):
        pass
    out = []
    for rp in normalize_roots(candidates):
        if not _is_broad_root(rp, real_home):
            out.append(rp)
    return out


def resolve_safe_roots(terms, extra_roots=(), hc_fn=None, run=subprocess.run, home=None):
    """Collect safe roots from defaults, watched terminals' Git repos/worktrees, and --root."""
    call_hc = hc if hc_fn is None else hc_fn
    collected = list(default_safe_roots(home=home))
    for t in terms:
        try:
            r = call_hc("get", t, "--json")
        except (OSError, subprocess.TimeoutExpired):
            continue
        if r.returncode != 0:
            continue
        try:
            data = json.loads(r.stdout)
        except ValueError:
            continue
        cwd = data.get("cwd") if isinstance(data, dict) else None
        if isinstance(cwd, str) and cwd.strip():
            collected.extend(git_project_roots(cwd, run=run, home=home))
    collected.extend(extra_roots or ())
    return normalize_roots(collected)


def state(t):
    try:
        r = hc("get", t, "--json")
    except (OSError, subprocess.TimeoutExpired):
        return "unknown"
    if r.returncode != 0:
        return "gone"
    try:
        d = json.loads(r.stdout)
    except ValueError:
        return "unknown"
    if d.get("state") != "live":
        return "ended"
    return (d.get("status") or {}).get("state") or "unknown"


def prompt_text(t):
    screen = hc("read", t).stdout
    if "trust this folder" in screen or "Do you trust the contents" in screen:
        m = re.search(r"Accessing workspace:\s*\n\s*(\S+)", screen)
        return "trust", (m.group(1) if m else "")
    m = re.search(r"Requesting permission for:\n(.*?)\n\s*(Run this command\?|Do you want)", screen, re.S)
    if m:
        return "command", m.group(1)
    m = re.search(r"\n(Read|Write|Edit): (\S+)\s*\n\s*Allow access", screen)
    if m:
        return m.group(1).lower(), m.group(2)
    m = re.search(r"Do you want to (?:proceed|make this edit|create)[^\n]*\n(.*?)(?:\n\s*❯|\n\s*>)", screen, re.S)
    if m:
        return "command", m.group(0)
    return "unknown", screen[-1500:]


def under_safe_root(p, safe_roots=None):
    if not p or not str(p).strip():
        return False
    roots = SAFE_ROOTS if safe_roots is None else safe_roots
    rp = os.path.realpath(os.path.expanduser(str(p).strip()))
    return any(rp == r or rp.startswith(r + os.sep) for r in roots)


def _match_risky(text):
    return [p for p in RISKY if re.search(p, text, re.I)]


def decide(kind, text, safe_roots=None):
    if kind == "unknown":
        return False, "unrecognised prompt"
    if kind == "trust":
        return (under_safe_root(text, safe_roots=safe_roots), "trust folder " + text)
    if kind == "read":
        risky = _match_risky(text)
        return (not risky, "read " + text + (" (risky: %s)" % risky if risky else ""))
    if kind in ("write", "edit"):
        risky = _match_risky(text)
        if risky:
            return False, "%s risky pattern %s" % (kind, risky)
        return (under_safe_root(text, safe_roots=safe_roots), kind + " " + text)
    risky = _match_risky(text)
    if risky:
        return False, "risky pattern %s" % risky
    body = NULL_REDIRECT.sub(" ", text)
    if any(re.search(p, body) for p in WRITES):
        outside = [
            p for p in PATH_RE.findall(body)
            if not under_safe_root(p, safe_roots=safe_roots)
            and not p.startswith(("/dev/null", "/proc/self"))
        ]
        if outside:
            return False, "write/delete with paths outside safe roots: %s" % outside
    return True, "routine"


def build_parser():
    parser = argparse.ArgumentParser(
        description="Watch helper/reviewer terminals via hc and approve routine permission prompts once.",
    )
    parser.add_argument("terminals", nargs="*", help="Herdr terminal addresses to watch.")
    parser.add_argument("--timeout", type=int, default=1800, metavar="SECONDS",
                        help="Stop watching after SECONDS (default: 1800).")
    parser.add_argument("--dry-run", action="store_true",
                        help="Print decisions without sending Enter.")
    parser.add_argument("--root", dest="roots", action="append", default=[], metavar="DIR",
                        help="Additional safe root directory (repeatable).")
    return parser


def main(argv=None):
    parser = build_parser()
    args = parser.parse_args(argv)
    if not args.terminals:
        parser.print_help()
        return 64
    safe_roots = resolve_safe_roots(args.terminals, extra_roots=args.roots)
    end = time.time() + args.timeout
    while time.time() < end:
        states = {t: state(t) for t in args.terminals}
        for t, s in states.items():
            if s != "blocked":
                continue
            kind, text = prompt_text(t)
            # The screen may still be drawing the prompt: look again a few times
            # before treating it as unrecognised.
            for _ in range(4):
                if kind != "unknown":
                    break
                time.sleep(2)
                if state(t) != "blocked":
                    break
                kind, text = prompt_text(t)
            if state(t) != "blocked":
                continue
            ok, why = decide(kind, text, safe_roots=safe_roots)
            print("--- %s %s prompt (%s):\n%s" % (t, kind, why, text.strip()[:1200]), flush=True)
            if not ok:
                print("STOP %s: ask the user" % t, flush=True)
                return 3
            if not args.dry_run:
                hc("keys", t, "Enter")
            print("APPROVED once %s" % t, flush=True)
            time.sleep(3)
        if all(s in ("done", "idle", "ended", "gone") for s in states.values()):
            print("FINISHED", states, flush=True)
            return 0
        time.sleep(8)
    print("TIMEOUT", flush=True)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
