#!/usr/bin/env python3
"""Claude Code, Codex, and Antigravity usage limits for the ProdAdvice status bar, as one JSON line.

Claude: the numbers Claude Code itself hands its status line, kept by
claude-statusline.py (any system, no token). Without that file, on macOS only,
the OAuth usage endpoint with Claude Code's own token from the macOS Keychain.
Codex: the latest `rate_limits` that Codex writes into its session logs.
Antigravity: the installed `agy` CLI (`agy -p /usage --output-format json`).
CloseRouter: the whole account's spending from CloseRouter's own billing, with
Hermes' key (closerouter.py), a different shape: {"balance": USD, "D": {...}, ...}.
Each window: {"used": percent, "resets": unix seconds, "minutes": window length}.

The Keychain source is macOS-only and is not ported to Windows or Linux: it
would read Claude Code's subscription token outside Claude Code, which
Anthropic's Claude Code terms do not allow for other tools. The status line
source needs no token. Codex reads local logs only,
and Antigravity invokes its own CLI directly.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import contextlib
from datetime import datetime, timedelta
import glob
import json
import math
import os
from pathlib import Path
import shutil
import sqlite3
import stat
import subprocess
import sys
import tempfile
import time
import urllib.request

HOME = os.path.expanduser("~")
CODEX_WINDOW_SECONDS = 5 * 3600
CODEX_ACTIVE_SECONDS = 15 * 60
DEFAULT_CODEX_SESSION_WARN_TOKENS = 5_000_000


def parse_iso_timestamp(value):
    if value is None or value == "" or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        val = float(value)
        if not math.isfinite(val):
            return None
        return val / 1000.0 if val > 1e11 else val
    text = str(value).strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    return datetime.fromisoformat(text).timestamp()


def claude_status_line(path=None, now=None):
    """Limits from claude-statusline.py's file, or None when there is none.
    A window whose reset time has passed is back at zero."""
    if path is None:
        base = os.environ.get("XDG_CACHE_HOME") or os.path.join(HOME, ".cache")
        path = Path(base) / "herdr-prodsovet" / "claude-limits.json"
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    current = time.time() if now is None else now
    out = {}
    for key, name, minutes in (("five_hour", "5h", 300), ("seven_day", "7d", 10080)):
        w = data.get(key) if isinstance(data, dict) else None
        if not isinstance(w, dict) or not isinstance(w.get("used_percentage"), (int, float)):
            continue
        resets = parse_iso_timestamp(w.get("resets_at")) if isinstance(w.get("resets_at"), (int, float)) else None
        used = 0.0 if resets is not None and resets < current else float(w["used_percentage"])
        out[name] = {"used": used, "minutes": minutes, "resets": resets}
    return out or None


def claude():
    bridged = claude_status_line()
    if bridged:
        return bridged
    if sys.platform != 'darwin':
        raise FileNotFoundError('Claude limits come from claude-statusline.py: see ACCESS.md')
    raw = subprocess.run(["security", "find-generic-password", "-s", "Claude Code-credentials", "-w"],
                         capture_output=True, text=True, timeout=10).stdout
    token = json.loads(raw)["claudeAiOauth"]["accessToken"]
    req = urllib.request.Request("https://api.anthropic.com/api/oauth/usage", headers={
        "Authorization": f"Bearer {token}", "anthropic-beta": "oauth-2025-04-20"})
    data = json.load(urllib.request.urlopen(req, timeout=15))
    current = time.time()
    out = {}
    for key, name, minutes in (("five_hour", "5h", 300), ("seven_day", "7d", 10080)):
        w = data.get(key)
        if w and w.get("utilization") is not None:
            resets = parse_iso_timestamp(w.get("resets_at"))
            used = 0.0 if resets is not None and resets < current else float(w["utilization"])
            out[name] = {"used": used, "minutes": minutes, "resets": resets}
    return out


def _shorten_home(path_str, home=None):
    if not path_str:
        return "?"
    base = os.path.expanduser(home if home is not None else "~").rstrip(os.sep)
    if not base:
        return path_str
    if path_str == base:
        return "~"
    if path_str.startswith(base + os.sep):
        return "~" + path_str[len(base):]
    return path_str


def _parse_ts(value, parse_iso=None):
    if value is None:
        return None
    fn = parse_iso_timestamp if parse_iso is None else parse_iso
    try:
        return fn(value)
    except (TypeError, ValueError):
        return None


def _read_codex_session(path, window_start, parse_iso=None):
    """Extract session metadata and input token counts for events at or after window_start.

    Reads only `session_meta` (`cwd`, `id`), timestamps, and numeric `token_count`
    input token fields. Never reads or stores conversation text.
    """
    try:
        st = os.lstat(path)
    except OSError:
        return None
    if not stat.S_ISREG(st.st_mode) or st.st_mtime < window_start:
        return None

    cwd = None
    session_id = None
    first_ts = None
    session_first_ts = None
    last_ts = None
    baseline_total = 0
    latest_total_in_window = None
    sum_last_before_window = 0
    sum_last_in_window = 0

    try:
        with open(path, encoding="utf-8", errors="ignore") as f:
            for line in f:
                has_meta = (cwd is None or session_id is None) and '"session_meta"' in line
                has_tok = '"token_count"' in line
                if not has_meta and not has_tok:
                    continue
                try:
                    record = json.loads(line)
                except ValueError:
                    continue
                if not isinstance(record, dict):
                    continue
                payload = record.get("payload")
                if not isinstance(payload, dict):
                    payload = {}
                rec_type = record.get("type")
                ts = _parse_ts(record.get("timestamp"), parse_iso)

                if has_meta and rec_type == "session_meta":
                    if cwd is None:
                        raw_cwd = payload.get("cwd") or record.get("cwd")
                        if isinstance(raw_cwd, str) and raw_cwd.strip():
                            cwd = raw_cwd.strip()
                    if session_id is None:
                        raw_id = payload.get("id") or payload.get("session_id") or record.get("session_id")
                        if isinstance(raw_id, str) and raw_id.strip():
                            session_id = raw_id.strip()
                    if ts is not None:
                        if session_first_ts is None or ts < session_first_ts:
                            session_first_ts = ts
                        if ts >= window_start:
                            if first_ts is None or ts < first_ts:
                                first_ts = ts
                            if last_ts is None or ts > last_ts:
                                last_ts = ts
                    continue

                if has_tok and (payload.get("type") == "token_count" or rec_type == "token_count"):
                    info = payload.get("info")
                    total_in = None
                    last_in = None
                    if isinstance(info, dict):
                        tu = info.get("total_token_usage")
                        if isinstance(tu, dict):
                            total_in = _finite_number(tu.get("input_tokens"))
                        lu = info.get("last_token_usage")
                        if isinstance(lu, dict):
                            last_in = _finite_number(lu.get("input_tokens"))
                    if ts is not None and (session_first_ts is None or ts < session_first_ts):
                        session_first_ts = ts
                    if ts is not None and ts < window_start:
                        if total_in is not None:
                            baseline_total = int(total_in)
                        if last_in is not None:
                            sum_last_before_window += int(last_in)
                    elif ts is not None:
                        if first_ts is None or ts < first_ts:
                            first_ts = ts
                        if last_ts is None or ts > last_ts:
                            last_ts = ts
                        if total_in is not None:
                            latest_total_in_window = int(total_in)
                        if last_in is not None:
                            sum_last_in_window += int(last_in)
    except OSError:
        return None

    if first_ts is None:
        return None
    if latest_total_in_window is not None:
        input_tokens = max(0, latest_total_in_window - baseline_total)
        session_input_tokens = latest_total_in_window
    else:
        input_tokens = sum_last_in_window
        session_input_tokens = max(baseline_total, sum_last_before_window) + sum_last_in_window
    return {
        "session": session_id or Path(path).stem,
        "cwd": cwd or "?",
        "first_ts": first_ts,
        "session_first_ts": session_first_ts if session_first_ts is not None else first_ts,
        "last_ts": last_ts if last_ts is not None else first_ts,
        "input_tokens": input_tokens,
        "session_input_tokens": session_input_tokens,
    }


def codex_sessions_in_window(window_start, codex_home=None, parse_iso=None):
    """List Codex sessions that wrote to JSONL logs at or after window_start."""
    base = (
        Path(os.path.expanduser(str(codex_home)))
        if codex_home is not None
        else Path(os.environ.get("CODEX_HOME") or (Path(HOME) / ".codex"))
    )
    pattern = str(base / "sessions" / "*" / "*" / "*" / "*.jsonl")
    sessions = []
    for path in glob.glob(pattern):
        entry = _read_codex_session(path, window_start, parse_iso)
        if entry is not None:
            sessions.append(entry)
    sessions.sort(key=lambda s: (s["input_tokens"], s["last_ts"]), reverse=True)
    return sessions


def codex_warn_tokens_from_config(panel_cfg):
    """Return validated codexSessionWarnTokens threshold (0 disables the guard)."""
    if not isinstance(panel_cfg, dict) or "codexSessionWarnTokens" not in panel_cfg:
        return DEFAULT_CODEX_SESSION_WARN_TOKENS
    val = panel_cfg.get("codexSessionWarnTokens")
    if isinstance(val, bool) or not isinstance(val, (int, float)):
        return DEFAULT_CODEX_SESSION_WARN_TOKENS
    fval = float(val)
    if not math.isfinite(fval) or fval < 0:
        return DEFAULT_CODEX_SESSION_WARN_TOKENS
    return int(fval)


def codex_heavy_sessions_with_meta(
    now=None,
    warn_tokens=DEFAULT_CODEX_SESSION_WARN_TOKENS,
    active_seconds=CODEX_ACTIVE_SECONDS,
    codex_home=None,
    home=None,
    parse_iso=None,
):
    """Return (heavy_list, started_ms_by_session) for active heavy Codex sessions.

    Each item in heavy_list has strictly {cwd, tokens, since, session}. Full start
    timestamps (epoch ms) are returned separately in started_ms_by_session for
    matching against terminal creation times without exposing extra item fields.
    """
    if warn_tokens is None or warn_tokens <= 0:
        return [], {}
    current = time.time() if now is None else float(now)
    cutoff = current - float(active_seconds)
    found = codex_sessions_in_window(cutoff, codex_home=codex_home, parse_iso=parse_iso)
    entries = []
    for s in found:
        if s["last_ts"] < cutoff:
            continue
        tokens = int(s.get("session_input_tokens", s["input_tokens"]))
        if tokens < warn_tokens:
            continue
        since_ts = float(s.get("session_first_ts", s["first_ts"]))
        session_id = str(s.get("session") or "")
        item = {
            "cwd": _shorten_home(s["cwd"], home=HOME if home is None else home),
            "tokens": tokens,
            "since": datetime.fromtimestamp(since_ts).strftime("%H:%M"),
            "session": session_id,
        }
        entries.append((item, int(round(since_ts * 1000.0))))
    entries.sort(key=lambda pair: (-pair[0]["tokens"], pair[0]["since"], pair[0]["session"]))
    heavy = []
    started_ms = {}
    for item, start_ms in entries:
        heavy.append(item)
        if item["session"] and item["session"] not in started_ms:
            started_ms[item["session"]] = start_ms
    return heavy, started_ms


def codex_heavy_sessions(
    now=None,
    warn_tokens=DEFAULT_CODEX_SESSION_WARN_TOKENS,
    active_seconds=CODEX_ACTIVE_SECONDS,
    codex_home=None,
    home=None,
    parse_iso=None,
):
    """Return active heavy Codex sessions with only {cwd, tokens, since, session}."""
    heavy, _started = codex_heavy_sessions_with_meta(
        now=now,
        warn_tokens=warn_tokens,
        active_seconds=active_seconds,
        codex_home=codex_home,
        home=home,
        parse_iso=parse_iso,
    )
    return heavy


def codex():
    files = sorted(glob.glob(str(Path(os.environ.get("CODEX_HOME") or Path(HOME) / ".codex") / "sessions/*/*/*/*.jsonl")), key=os.path.getmtime, reverse=True)
    for path in files[:15]:
        last = None
        with open(path, encoding="utf-8", errors="ignore") as f:
            for line in f:
                if '"rate_limits"' in line:
                    last = line
        if not last:
            continue
        rl = json.loads(last).get("payload", {}).get("rate_limits") or {}
        out = {}
        for key in ("primary", "secondary"):
            w = rl.get(key)
            if not w:
                continue
            minutes = w.get("window_minutes") or 0
            name = "5h" if minutes <= 300 else "7d" if minutes >= 10000 else f"{minutes // 60}h"
            resets = parse_iso_timestamp(w.get("resets_at"))
            used = w.get("used_percent", 0)
            if resets is not None and resets < time.time():
                used = 0  # the window has rolled over since Codex last reported
            out[name] = {"used": used, "minutes": minutes, "resets": resets}
        if out:
            return out
    return {}


def agy_command():
    found = shutil.which("agy")
    if found:
        return found
    names = ("agy.exe", "agy.cmd", "agy") if sys.platform == "win32" else ("agy",)
    dirs = [
        Path(HOME) / ".gemini" / "antigravity-cli" / "bin",
        Path(HOME) / ".local" / "bin",
        Path(HOME) / ".antigravity" / "antigravity" / "bin",
    ]
    if sys.platform == "darwin":
        dirs.extend([Path("/opt/homebrew/bin"), Path("/usr/local/bin")])
    elif sys.platform == "win32" and os.environ.get("LOCALAPPDATA"):
        dirs.append(Path(os.environ["LOCALAPPDATA"]) / "Programs" / "antigravity-cli")
    for directory in dirs:
        for name in names:
            candidate = directory / name
            if candidate.is_file():
                return str(candidate)
    return "agy"


def parse_antigravity_usage(payload, now=None):
    if not isinstance(payload, dict):
        raise ValueError("Invalid Antigravity usage payload")
    if payload.get("status") not in (None, "SUCCESS"):
        raise ValueError(f"Antigravity status: {payload.get('status')}")
    command = payload.get("command")
    data = command.get("data") if isinstance(command, dict) else None
    groups = data.get("groups") if isinstance(data, dict) else None
    if not isinstance(groups, list):
        raise ValueError("Missing Antigravity quota groups")

    buckets = {}
    for group in groups:
        if not isinstance(group, dict):
            continue
        for bucket in group.get("buckets") or ():
            if isinstance(bucket, dict) and bucket.get("id"):
                buckets[bucket["id"]] = bucket

    picked = {}
    for bucket_id, name, minutes in (("gemini-5h", "5h", 300), ("gemini-weekly", "7d", 10080)):
        bucket = buckets.get(bucket_id)
        if bucket and not bucket.get("disabled") and bucket.get("remaining_fraction") is not None:
            picked[name] = (bucket, minutes)

    if not picked:
        primary = next(
            (
                group for group in groups
                if isinstance(group, dict)
                and "gemini" in (group.get("name") or "").lower()
                and "argon" not in (group.get("name") or "").lower()
            ),
            next((group for group in groups if isinstance(group, dict)), None),
        )
        for bucket in (primary or {}).get("buckets") or ():
            if not isinstance(bucket, dict) or bucket.get("disabled") or bucket.get("remaining_fraction") is None:
                continue
            window = (bucket.get("window") or "").lower()
            if window == "5h" and "5h" not in picked:
                picked["5h"] = (bucket, 300)
            elif window in ("weekly", "7d") and "7d" not in picked:
                picked["7d"] = (bucket, 10080)

    current = time.time() if now is None else now
    out = {}
    for name, (bucket, minutes) in picked.items():
        resets = parse_iso_timestamp(bucket.get("reset_time"))
        used = max(0.0, min(100.0, (1.0 - float(bucket["remaining_fraction"])) * 100.0))
        if resets is not None and resets < current:
            used = 0.0
        out[name] = {"used": used, "minutes": minutes, "resets": resets}
    if not out:
        raise ValueError("No Antigravity usage windows")
    return out


def antigravity():
    env = {k: v for k, v in os.environ.items() if not k.startswith(("HERDR_", "HC_"))}
    kwargs = {"creationflags": subprocess.CREATE_NO_WINDOW} if sys.platform == "win32" and hasattr(subprocess, "CREATE_NO_WINDOW") else {}
    with tempfile.TemporaryDirectory(prefix="herdr-agy-limits-") as folder:
        res = subprocess.run(
            [agy_command(), "-p", "/usage", "--output-format", "json"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            cwd=folder,
            env=env,
            timeout=25,
            **kwargs,
        )
    if res.returncode != 0:
        raise RuntimeError(f"agy exited with {res.returncode}")
    raw = res.stdout.strip()
    try:
        payload = json.loads(raw)
    except ValueError:
        payload = None
        for line in reversed(raw.splitlines()):
            line = line.strip()
            if line.startswith("{"):
                payload = json.loads(line)
                break
        if payload is None:
            raise
    return parse_antigravity_usage(payload)


def closerouter():
    import importlib.util
    spec = importlib.util.spec_from_file_location("closerouter", Path(__file__).with_name("closerouter.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.usage()


_HERMES_NUMERIC_COLS = (
    "input_tokens",
    "output_tokens",
    "cache_read_tokens",
    "cache_write_tokens",
    "estimated_cost_usd",
    "actual_cost_usd",
    "api_call_count",
)


def _finite_number(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    val = float(value)
    return val if math.isfinite(val) and val >= 0 else None


def hermes_local(db_path=None, now=None):
    """Read-only token and estimated cost totals from Hermes SQLite state.db.

    Reads ONLY numeric timestamp, token count, call count and cost columns from
    `sessions`. Never reads message text, titles, prompts, secrets or network.
    """
    raw_path = (
        Path(os.path.expanduser(str(db_path)))
        if db_path
        else Path(os.environ.get("HERMES_HOME") or (Path(HOME) / ".hermes")) / "state.db"
    )
    st = raw_path.lstat()
    if stat.S_ISLNK(st.st_mode):
        raise ValueError("Refusing symlinked Hermes state database")
    if not stat.S_ISREG(st.st_mode):
        raise ValueError("Hermes state path is not a regular file")
    db_real = raw_path.resolve(strict=True)
    uri = db_real.as_uri() + "?mode=ro"

    ref = datetime.now() if now is None else datetime.fromtimestamp(now)
    today = ref.date()
    day_end = datetime.combine(today + timedelta(days=1), datetime.min.time()).timestamp()
    bounds = (
        ("D", datetime.combine(today, datetime.min.time()).timestamp()),
        ("7D", datetime.combine(today - timedelta(days=6), datetime.min.time()).timestamp()),
        ("30D", datetime.combine(today - timedelta(days=29), datetime.min.time()).timestamp()),
    )
    periods = {
        name: {
            "cost": 0.0,
            "prompt_tokens": 0,
            "completion_tokens": 0,
            "cache_read_tokens": 0,
            "cache_creation_tokens": 0,
            "requests": 0,
            "sessions": 0,
        }
        for name, _ in bounds
    }

    with contextlib.closing(sqlite3.connect(uri, uri=True, timeout=0.5)) as conn:
        cols = {row[1] for row in conn.execute("PRAGMA table_info(sessions)").fetchall() if len(row) > 1}
        if "started_at" not in cols:
            raise ValueError("Missing Hermes sessions table")
        selected = ["started_at"] + [col for col in _HERMES_NUMERIC_COLS if col in cols]
        sql = f"SELECT {', '.join(selected)} FROM sessions WHERE started_at >= ? AND started_at < ?"
        rows = conn.execute(sql, (bounds[-1][1], day_end)).fetchall()

    idx = {name: i for i, name in enumerate(selected)}
    for row in rows:
        ts = _finite_number(row[idx["started_at"]])
        if ts is None:
            continue
        in_tok = int(_finite_number(row[idx["input_tokens"]]) or 0) if "input_tokens" in idx else 0
        out_tok = int(_finite_number(row[idx["output_tokens"]]) or 0) if "output_tokens" in idx else 0
        cache_r = int(_finite_number(row[idx["cache_read_tokens"]]) or 0) if "cache_read_tokens" in idx else 0
        cache_w = int(_finite_number(row[idx["cache_write_tokens"]]) or 0) if "cache_write_tokens" in idx else 0
        calls = int(_finite_number(row[idx["api_call_count"]]) or 0) if "api_call_count" in idx else 0
        est = _finite_number(row[idx["estimated_cost_usd"]]) if "estimated_cost_usd" in idx else None
        act = _finite_number(row[idx["actual_cost_usd"]]) if "actual_cost_usd" in idx else None
        cost = est if est is not None else (act if act is not None else 0.0)
        for name, start in bounds:
            if ts >= start:
                bucket = periods[name]
                bucket["cost"] += cost
                bucket["prompt_tokens"] += in_tok
                bucket["completion_tokens"] += out_tok
                bucket["cache_read_tokens"] += cache_r
                bucket["cache_creation_tokens"] += cache_w
                bucket["requests"] += calls
                bucket["sessions"] += 1

    for bucket in periods.values():
        bucket["cost"] = round(bucket["cost"], 6)
    return {"source": "local", **periods}


def adapter_closerouter(_provider_cfg):
    return closerouter()


def adapter_hermes_local(provider_cfg):
    return hermes_local(db_path=provider_cfg.get("path"))


PROVIDER_ADAPTERS = {
    "closerouter": adapter_closerouter,
    "hermes-local": adapter_hermes_local,
}


def _read_json_dict(path):
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def main(argv=None):
    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument("--panel-config", default=None)
    args, _unknown = parser.parse_known_args(argv)

    config = _read_json_dict(Path(__file__).with_name("limits.local.json"))
    agent_sources = (("claude", claude), ("codex", codex), ("antigravity", antigravity))
    tasks = []  # (section_or_None, key, fn)

    if args.panel_config:
        panel_cfg = _read_json_dict(args.panel_config)
        allowed_agents = panel_cfg.get("agents")
        for name, fn in agent_sources:
            if config.get(name) is True and (not isinstance(allowed_agents, list) or name in allowed_agents):
                tasks.append((None, name, fn))

        raw_providers = panel_cfg.get("providers")
        if not isinstance(raw_providers, list):
            raw_providers = [
                {"id": "cr", "type": "closerouter", "enabled": True},
                {"id": "hermes", "type": "hermes-local", "enabled": True},
            ]
        seen_ids = set()
        for item in raw_providers:
            if not isinstance(item, dict) or item.get("enabled", True) is False:
                continue
            pid = item.get("id")
            ptype = item.get("type")
            adapter = PROVIDER_ADAPTERS.get(ptype) if isinstance(pid, str) and pid and pid not in seen_ids else None
            if adapter is None:
                continue
            seen_ids.add(pid)
            cfg_copy = dict(item)
            tasks.append(("providers", pid, lambda fn=adapter, c=cfg_copy: fn(c)))
    else:
        sources = agent_sources + (("closerouter", closerouter),)
        for name, fn in sources:
            if config.get(name) is True:
                tasks.append((None, name, fn))

    result = {"at": time.time()}
    if args.panel_config:
        result["providers"] = {}
        result["codexHeavy"] = []
        result["codexHeavyStartedMs"] = {}
        warn_tokens = codex_warn_tokens_from_config(panel_cfg)
        if config.get("codex") is True and (not isinstance(allowed_agents, list) or "codex" in allowed_agents) and warn_tokens > 0:
            def run_heavy(wt=warn_tokens):
                try:
                    return codex_heavy_sessions_with_meta(warn_tokens=wt, home=HOME)
                except Exception:
                    return [], {}
            tasks.append((None, "__codexHeavyPair__", run_heavy))

    def run_one(fn):
        try:
            return fn()
        except Exception as error:
            return {"error": type(error).__name__}

    if len(tasks) == 1:
        section, key, fn = tasks[0]
        value = run_one(fn)
        if key == "__codexHeavyPair__" and isinstance(value, tuple) and len(value) == 2:
            result["codexHeavy"], result["codexHeavyStartedMs"] = value
        elif section:
            result[section][key] = value
        else:
            result[key] = value
    elif len(tasks) > 1:
        with ThreadPoolExecutor(max_workers=len(tasks)) as pool:
            futures = [(section, key, pool.submit(run_one, fn)) for section, key, fn in tasks]
            for section, key, future in futures:
                value = future.result()
                if key == "__codexHeavyPair__" and isinstance(value, tuple) and len(value) == 2:
                    result["codexHeavy"], result["codexHeavyStartedMs"] = value
                elif section:
                    result[section][key] = value
                else:
                    result[key] = value
    print(json.dumps(result))


if __name__ == "__main__":
    main()
