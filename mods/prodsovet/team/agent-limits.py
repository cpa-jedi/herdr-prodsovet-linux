#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
"""Check usage limits for connected agents (Claude, Codex, Agy, Hermes).

Usage:
  python3 -I mods/prodsovet/team/agent-limits.py           # summary, exit 0
  python3 -I mods/prodsovet/team/agent-limits.py <agent>   # exit 0=go, 1=stop, 2=no data

Reads only numbers and session metadata via `mods/prodsovet/limits.py`
(`claude_status_line()`, `codex()`, `antigravity()`, `hermes_local()`). Never
calls `claude()` (no macOS Keychain / OAuth token) or `closerouter()`, and never
reads conversation text, prompts, tokens, or API keys.
Hermes on an OpenAI subscription shares the OpenAI limit with Codex.

Verdict rule (same for every agent):
- weekly window used >= 85%                         -> STOP (1)
- short window used  <  80%                         -> GO   (0)
- short window resets within 60 min and used < 95%  -> GO   (0, unused quota resets)
- otherwise                                         -> STOP (1)
- no window data                                    -> NO DATA (2)
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
import glob
import importlib.util
import json
import math
import os
from pathlib import Path
import stat
import sys
import time

WEEKLY_STOP_PCT = 85.0
SHORT_GO_PCT = 80.0
SHORT_SOON_MINUTES = 60.0
SHORT_SOON_GO_PCT = 95.0
CODEX_WINDOW_SECONDS = 5 * 3600

EXIT_GO = 0
EXIT_STOP = 1
EXIT_NO_DATA = 2

AGENTS = ("claude", "codex", "agy", "hermes")


def load_limits_module(path=None):
    target = Path(path) if path is not None else Path(__file__).resolve().parent.parent / "limits.py"
    spec = importlib.util.spec_from_file_location("prodsovet_limits", target)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _finite(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    val = float(value)
    return val if math.isfinite(val) else None


def normalize_windows(windows, now):
    """Return (short_window, weekly_window, ordered_items) from a limits.py dict."""
    if not isinstance(windows, dict):
        return None, None, []
    items = []
    short = None
    weekly = None
    for raw_name, raw in windows.items():
        if not isinstance(raw, dict):
            continue
        used = _finite(raw.get("used"))
        if used is None:
            continue
        minutes = _finite(raw.get("minutes")) or 0.0
        resets = _finite(raw.get("resets"))
        fresh = False
        left_min = None
        if resets is not None:
            left_min = (resets - now) / 60.0
            if left_min <= 0:
                used = 0.0
                left_min = None
                fresh = True
        label = str(raw_name).upper()
        entry = {
            "name": str(raw_name).lower(),
            "label": label,
            "used": max(0.0, used),
            "minutes": minutes,
            "resets": resets,
            "left_min": left_min,
            "fresh": fresh,
        }
        items.append(entry)
        if entry["name"] == "7d" or minutes >= 10000:
            if weekly is None or entry["name"] == "7d":
                weekly = entry
        elif entry["name"] == "5h" or minutes > 0:
            if short is None or entry["name"] == "5h":
                short = entry
    items.sort(key=lambda e: (e["minutes"] or 1e9, e["name"]))
    return short, weekly, items


def evaluate_verdict(windows, now=None):
    """Return (exit_code, label, reason) for an agent's window dict."""
    current = time.time() if now is None else float(now)
    short, weekly, _items = normalize_windows(windows, current)
    if short is None and weekly is None:
        return EXIT_NO_DATA, "NO DATA", ""
    if weekly is not None and weekly["used"] >= WEEKLY_STOP_PCT:
        return EXIT_STOP, "STOP", "weekly limit >= %.0f%%" % WEEKLY_STOP_PCT
    if short is not None:
        if short["used"] < SHORT_GO_PCT:
            return EXIT_GO, "GO", ""
        if (
            short["left_min"] is not None
            and short["left_min"] <= SHORT_SOON_MINUTES
            and short["used"] < SHORT_SOON_GO_PCT
        ):
            return EXIT_GO, "GO", "short window resets soon"
        if short["used"] >= SHORT_SOON_GO_PCT:
            return EXIT_STOP, "STOP", "short window nearly spent"
        return EXIT_STOP, "STOP", "short window high and reset is far"
    return EXIT_GO, "GO", ""


def format_duration(minutes):
    total = max(0, int(round(minutes)))
    if total < 90:
        return "%dm" % total
    hours, rem = divmod(total, 60)
    if hours < 48:
        return "%dh %02dm" % (hours, rem) if rem else "%dh" % hours
    days, rem_h = divmod(hours, 24)
    return "%dd %dh" % (days, rem_h) if rem_h else "%dd" % days


def format_tokens(count):
    n = max(0, int(count))
    if n < 1000:
        return str(n)
    if n < 1_000_000:
        return "%.1fk" % (n / 1000.0)
    return "%.2fM" % (n / 1_000_000.0)


def _format_window(entry):
    if entry["left_min"] is not None:
        reset_text = "reset in %s" % format_duration(entry["left_min"])
    elif entry["fresh"]:
        reset_text = "fresh window"
    else:
        reset_text = "no reset"
    return "%s %3.0f%% (%s)" % (entry["label"], entry["used"], reset_text)


def _format_verdict(label, reason):
    return "%s (%s)" % (label, reason) if reason else label


def format_agent_line(name, windows, error, now):
    code, label, reason = evaluate_verdict(windows, now=now)
    verdict = _format_verdict(label, reason)
    if error is not None and not windows:
        return "%-7s no data (%s)  %s" % (name, error, verdict), code
    _short, _weekly, items = normalize_windows(windows, now)
    if not items:
        return "%-7s no data  %s" % (name, verdict), code
    parts = "  ".join(_format_window(e) for e in items)
    return "%-7s %s  %s" % (name, parts, verdict), code


def format_hermes_line(codex_windows, codex_error, hermes_data, hermes_error, now):
    code, label, reason = evaluate_verdict(codex_windows, now=now)
    verdict = _format_verdict(label, reason)
    _short, _weekly, items = normalize_windows(codex_windows, now)
    details = ["shares OpenAI limit with codex"]
    if isinstance(hermes_data, dict):
        day = hermes_data.get("D") if isinstance(hermes_data.get("D"), dict) else None
        if day is not None:
            in_tok = int(day.get("prompt_tokens") or 0)
            sessions = int(day.get("sessions") or 0)
            details.append("today: %s in, %d sess" % (format_tokens(in_tok), sessions))
    elif hermes_error is not None:
        details.append("local stats: %s" % hermes_error)
    if codex_error is not None and not codex_windows:
        details.append("codex: %s" % codex_error)
    info = "; ".join(details)
    if items:
        parts = "  ".join(_format_window(e) for e in items)
        return "%-7s %s  [%s]  %s" % ("hermes", parts, info, verdict), code
    return "%-7s %s  %s" % ("hermes", info, verdict), code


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


def _parse_ts(value, parse_iso):
    if value is None:
        return None
    try:
        return parse_iso(value)
    except (TypeError, ValueError):
        return None


def _read_codex_session(path, window_start, parse_iso):
    """Extract (cwd, first_ts, last_ts, input_tokens) for events at or after window_start.

    Reads only `session_meta.cwd`, timestamps, and numeric `token_count` input token
    fields. Never reads or stores conversation text.
    """
    try:
        st = os.lstat(path)
    except OSError:
        return None
    if not stat.S_ISREG(st.st_mode) or st.st_mtime < window_start:
        return None

    cwd = None
    first_ts = None
    last_ts = None
    baseline_total = 0
    latest_total_in_window = None
    sum_last_in_window = 0

    try:
        with open(path, encoding="utf-8", errors="ignore") as f:
            for line in f:
                has_meta = cwd is None and '"session_meta"' in line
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
                    raw_cwd = payload.get("cwd") or record.get("cwd")
                    if isinstance(raw_cwd, str) and raw_cwd.strip():
                        cwd = raw_cwd.strip()
                    if ts is not None and ts >= window_start:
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
                            total_in = _finite(tu.get("input_tokens"))
                        lu = info.get("last_token_usage")
                        if isinstance(lu, dict):
                            last_in = _finite(lu.get("input_tokens"))
                    if ts is not None and ts < window_start:
                        if total_in is not None and total_in >= 0:
                            baseline_total = int(total_in)
                    elif ts is not None:
                        if first_ts is None or ts < first_ts:
                            first_ts = ts
                        if last_ts is None or ts > last_ts:
                            last_ts = ts
                        if total_in is not None and total_in >= 0:
                            latest_total_in_window = int(total_in)
                        if last_in is not None and last_in >= 0:
                            sum_last_in_window += int(last_in)
    except OSError:
        return None

    if first_ts is None:
        return None
    if latest_total_in_window is not None:
        input_tokens = max(0, latest_total_in_window - baseline_total)
    else:
        input_tokens = sum_last_in_window
    return {
        "cwd": cwd or "?",
        "first_ts": first_ts,
        "last_ts": last_ts if last_ts is not None else first_ts,
        "input_tokens": input_tokens,
    }


def codex_window_start(codex_windows, now):
    short, _weekly, _items = normalize_windows(codex_windows, now)
    if short is not None and short["resets"] is not None and short["resets"] > now:
        span = short["minutes"] * 60.0 if short["minutes"] > 0 else CODEX_WINDOW_SECONDS
        return short["resets"] - span
    return now - CODEX_WINDOW_SECONDS


def codex_sessions_in_window(window_start, codex_home=None, parse_iso=None):
    """List Codex sessions that wrote to JSONL logs since window_start."""
    if parse_iso is None:
        parse_iso = load_limits_module().parse_iso_timestamp
    base = (
        Path(os.path.expanduser(str(codex_home)))
        if codex_home is not None
        else Path(os.environ.get("CODEX_HOME") or (Path(os.path.expanduser("~")) / ".codex"))
    )
    pattern = str(base / "sessions" / "*" / "*" / "*" / "*.jsonl")
    sessions = []
    for path in glob.glob(pattern):
        entry = _read_codex_session(path, window_start, parse_iso)
        if entry is not None:
            sessions.append(entry)
    sessions.sort(key=lambda s: (s["input_tokens"], s["last_ts"]), reverse=True)
    return sessions


def _format_time_range(first_ts, last_ts):
    start = datetime.fromtimestamp(first_ts)
    end = datetime.fromtimestamp(last_ts)
    if start.date() == end.date():
        return "%s-%s" % (start.strftime("%H:%M"), end.strftime("%H:%M"))
    return "%s-%s" % (start.strftime("%m-%d %H:%M"), end.strftime("%m-%d %H:%M"))


def format_codex_sessions(sessions, window_start, home=None):
    since = datetime.fromtimestamp(window_start).strftime("%H:%M")
    if not sessions:
        return ["Codex sessions in current 5H window (since %s): none" % since]
    lines = ["Codex sessions in current 5H window (since %s):" % since]
    for s in sessions:
        folder = _shorten_home(s["cwd"], home=home)
        span = _format_time_range(s["first_ts"], s["last_ts"])
        lines.append("  %s  %s  %s in" % (folder, span, format_tokens(s["input_tokens"])))
    return lines


def _safe_call(fn):
    try:
        return fn(), None
    except Exception as exc:
        return None, type(exc).__name__


def fetch_sources(limits_mod, target=None):
    needed = []
    if target is None:
        needed = [
            ("claude", limits_mod.claude_status_line),
            ("codex", limits_mod.codex),
            ("agy", limits_mod.antigravity),
            ("hermes_local", limits_mod.hermes_local),
        ]
    elif target == "claude":
        needed = [("claude", limits_mod.claude_status_line)]
    elif target == "codex":
        needed = [("codex", limits_mod.codex)]
    elif target == "agy":
        needed = [("agy", limits_mod.antigravity)]
    elif target == "hermes":
        needed = [
            ("codex", limits_mod.codex),
            ("hermes_local", limits_mod.hermes_local),
        ]

    results = {}
    if len(needed) == 1:
        key, fn = needed[0]
        results[key] = _safe_call(fn)
    elif len(needed) > 1:
        with ThreadPoolExecutor(max_workers=len(needed)) as pool:
            futures = [(key, pool.submit(_safe_call, fn)) for key, fn in needed]
            for key, fut in futures:
                results[key] = fut.result()
    return results


def build_parser():
    parser = argparse.ArgumentParser(
        description="Check connected agent usage limits (never calls closerouter).",
    )
    parser.add_argument(
        "agent",
        nargs="?",
        choices=AGENTS,
        help="Return verdict exit code for one agent (0=go, 1=stop, 2=no data).",
    )
    return parser


def main(argv=None, limits_mod=None, now=None, codex_home=None, home=None):
    parser = build_parser()
    args = parser.parse_args(argv)
    mod = load_limits_module() if limits_mod is None else limits_mod
    current = time.time() if now is None else float(now)

    data = fetch_sources(mod, target=args.agent)
    codex_win, codex_err = data.get("codex", (None, None))
    hermes_data, hermes_err = data.get("hermes_local", (None, None))

    def render_one(agent):
        if agent == "hermes":
            return format_hermes_line(codex_win, codex_err, hermes_data, hermes_err, current)
        win, err = data.get(agent, (None, None))
        return format_agent_line(agent, win, err, current)

    to_show = AGENTS if args.agent is None else (args.agent,)
    exit_code = EXIT_GO
    for agent in to_show:
        line, code = render_one(agent)
        print(line)
        if args.agent == agent:
            exit_code = code

    if args.agent in (None, "codex", "hermes"):
        win_start = codex_window_start(codex_win, current)
        sessions = codex_sessions_in_window(win_start, codex_home=codex_home, parse_iso=mod.parse_iso_timestamp)
        for line in format_codex_sessions(sessions, win_start, home=home):
            print(line)

    return EXIT_GO if args.agent is None else exit_code


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
