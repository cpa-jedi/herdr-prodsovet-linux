#!/usr/bin/env python3
"""Claude Code status line that also hands Claude's usage limits to Herdr.

Claude Code runs its status line command with a JSON description of the
session on stdin; for subscribers it carries `rate_limits` (five_hour and
seven_day: used_percentage, resets_at in Unix seconds). This script keeps the
latest of them in a small file that limits.py reads, and prints a short line
for Claude Code to show. No token, no network: Claude Code itself gives the
numbers, the same ones `/usage` shows.

Turn it on in ~/.claude/settings.json (see ACCESS.md):
  "statusLine": {"type": "command",
                 "command": "python3 ~/.config/herdr-app/mods/prodsovet/claude-statusline.py"}
"""
import contextlib
try:
    import fcntl
except ImportError:
    fcntl = None
import json
import math
import os
from pathlib import Path
import sys
import tempfile
import time

WINDOWS = {"five_hour": "5h", "seven_day": "7d"}
RESET_TOLERANCE_SEC = 60


def _is_number(value):
    if not isinstance(value, (int, float)) or isinstance(value, bool):
        return False
    try:
        return math.isfinite(float(value))
    except (OverflowError, ValueError):
        return False


def _valid_window(value):
    if not isinstance(value, dict):
        return None
    used = value.get("used_percentage")
    if not _is_number(used):
        return None
    resets = value.get("resets_at")
    return {"used_percentage": float(used), "resets_at": resets if _is_number(resets) else None}


def cache_file():
    base = os.environ.get("XDG_CACHE_HOME") or os.path.join(os.path.expanduser("~"), ".cache")
    return Path(base) / "herdr-prodsovet" / "claude-limits.json"


def limits(session):
    """The windows Claude Code reported, as {"five_hour": {...}, ...}; {} without any."""
    rate = session.get("rate_limits") if isinstance(session, dict) else None
    out = {}
    for key in WINDOWS:
        w = _valid_window(rate.get(key) if isinstance(rate, dict) else None)
        if w is not None:
            out[key] = w
    return out


def _load_windows(path):
    try:
        raw = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError, RecursionError, OverflowError, TypeError):
        return {}
    if not isinstance(raw, dict):
        return {}
    out = {}
    for key in WINDOWS:
        w = _valid_window(raw.get(key))
        if w is not None:
            out[key] = w
    return out


def merge_windows(existing, incoming):
    """Merge per-window limits without letting stale sessions roll values backward."""
    merged = {}
    for key in WINDOWS:
        old = _valid_window(existing.get(key)) if isinstance(existing, dict) else None
        new = _valid_window(incoming.get(key)) if isinstance(incoming, dict) else None
        if new is None:
            if old is not None:
                merged[key] = old
            continue
        if old is None or new["resets_at"] is None or old["resets_at"] is None:
            merged[key] = new
            continue
        diff = new["resets_at"] - old["resets_at"]
        if abs(diff) <= RESET_TOLERANCE_SEC:
            merged[key] = old if old["used_percentage"] > new["used_percentage"] else new
        elif diff > 0:
            merged[key] = new
        else:
            merged[key] = old
    return merged


@contextlib.contextmanager
def _file_lock(path):
    if fcntl is None:
        yield
        return
    lock_path = path.parent / f".{path.name}.lock"
    fd = os.open(lock_path, os.O_CREAT | os.O_RDWR, 0o600)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(fd, fcntl.LOCK_UN)
    finally:
        os.close(fd)


def save(windows, path=None, now=None):
    path = Path(path) if path is not None else cache_file()
    path.parent.mkdir(parents=True, exist_ok=True)
    with _file_lock(path):
        merged = merge_windows(_load_windows(path), windows)
        data = json.dumps({"at": time.time() if now is None else now, **merged})
        # Several Claude sessions may write at once: replace the file whole.
        fd, tmp = tempfile.mkstemp(prefix=".claude-limits-", dir=path.parent)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                f.write(data)
            os.replace(tmp, path)
        except BaseException:
            try:
                os.unlink(tmp)
            except OSError:
                pass
            raise


def line(session, windows):
    model = session.get("model") if isinstance(session, dict) else None
    name = model.get("display_name") if isinstance(model, dict) else None
    parts = [name] if isinstance(name, str) and name else []
    parts += [f"{label} {round(windows[key]['used_percentage'])}%" for key, label in WINDOWS.items() if key in windows]
    return " · ".join(parts)


def main():
    try:
        session = json.load(sys.stdin)
    except ValueError:
        session = {}
    windows = limits(session)
    if windows:
        try:
            save(windows)
        except Exception:
            pass  # The status line still shows; Herdr keeps its last numbers.
    print(line(session, windows))


if __name__ == "__main__":
    main()
