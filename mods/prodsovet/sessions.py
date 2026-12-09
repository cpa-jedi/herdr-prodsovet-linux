#!/usr/bin/env python3
"""Read-only session ID resolver for Claude Code, Antigravity (agy), and Hermes."""
from __future__ import annotations

import contextlib
from dataclasses import dataclass
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import sqlite3
import stat
import subprocess
import sys
import time
from typing import Any

CONTRACT_VERSION = 1
MAX_ENTRIES = 25
MAX_TAKEN = 200
MAX_REQUEST_BYTES = 16384

MAX_BUDGET_SECONDS = 2.0
MAX_BUDGET_BYTES = 8 * 1024 * 1024
MAX_BUDGET_FILES = 400

MAX_CLAUDE_PROJECT_FILES = 200
MAX_CLAUDE_JSONL_BYTES = 64 * 1024
MAX_CLAUDE_JSONL_LINES = 30
MAX_AGY_HISTORY_BYTES = 2 * 1024 * 1024
MAX_PID_STAT_BYTES = 4096
MAX_PROC_STAT_BYTES = 256 * 1024

LIVE_CLAUDE_SKEW_MS = 5000
CLOSED_SKEW_MS = 5000
MAX_CLOSED_WINDOW_MS = 12 * 3600 * 1000
HERMES_WINDOW_MS = 15000
HERMES_END_SLACK_MS = 30000
FALLBACK_NO_FINISH_MS = 60000

VALID_KINDS = frozenset({"claude", "antigravity", "hermes"})
VALID_STATES = frozenset({"live", "closed"})
VALID_STATUSES = frozenset({"matched", "unknown", "unsupported", "retryable"})
VALID_EVIDENCE = frozenset({"process", "metadata"})

UUID_PATTERN = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
HERMES_ID_PATTERN = re.compile(r"^(local-[0-9a-f]{64}|[0-9]{8}_[0-9]{6}_[0-9a-f]{4,64})$")
PROFILE_NAME_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$")
CLAUDE_CWD_ENCODE_RE = re.compile(r"[^A-Za-z0-9]")

SESSION_ID_PATTERNS = {
    "claude": UUID_PATTERN,
    "antigravity": UUID_PATTERN,
    "hermes": HERMES_ID_PATTERN,
}

REQUEST_KEYS = frozenset({"version", "requestId", "taken", "entries"})
TAKEN_KEYS = frozenset({"kind", "sessionId"})
ENTRY_KEYS = frozenset({
    "entryId", "state", "kind", "pid", "launchCwd", "agentCwd",
    "createdMs", "firstSeenMs", "finishedMs", "profile",
})

FORBIDDEN_FILENAMES = frozenset({".credentials.json", "auth.json", ".env", "environ", "cmdline"})


class RequestError(ValueError):
    """Raised when the input request violates contract v1."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


class BudgetExhausted(Exception):
    """Raised when the batch time, byte, or file budget is exhausted."""


class RetryableSourceError(Exception):
    """Raised when a source is temporarily locked or timed out."""


@dataclass
class Budget:
    """Shared execution budget across one resolver batch."""

    max_seconds: float = MAX_BUDGET_SECONDS
    max_bytes: int = MAX_BUDGET_BYTES
    max_files: int = MAX_BUDGET_FILES
    started_at: float | None = None
    bytes_read: int = 0
    files_opened: int = 0

    def start(self) -> None:
        if self.started_at is None:
            self.started_at = time.monotonic()

    def remaining_seconds(self) -> float:
        self.start()
        assert self.started_at is not None
        return self.max_seconds - (time.monotonic() - self.started_at)

    def check_time(self) -> None:
        if self.remaining_seconds() <= 0:
            raise BudgetExhausted()

    def consume_file(self) -> None:
        self.check_time()
        if self.bytes_read >= self.max_bytes:
            raise BudgetExhausted()
        if self.files_opened >= self.max_files:
            raise BudgetExhausted()
        self.files_opened += 1

    def consume_bytes(self, count: int) -> None:
        self.check_time()
        if count < 0:
            return
        if self.bytes_read + count > self.max_bytes:
            raise BudgetExhausted()
        self.bytes_read += count


def _is_non_bool_int(value: Any) -> bool:
    return type(value) is int


def _is_valid_abs_path(value: Any) -> bool:
    return isinstance(value, str) and bool(value) and "\x00" not in value and os.path.isabs(value)


def _is_within(child_real: str, parent_real: str) -> bool:
    try:
        return os.path.commonpath([child_real, parent_real]) == parent_real
    except ValueError:
        return False


def _is_forbidden_name(name: str) -> bool:
    lower = name.lower()
    return lower in FORBIDDEN_FILENAMES or lower.startswith("config.yaml")


def _same_path(a: str, b: str) -> bool:
    return os.path.normcase(os.path.realpath(a)) == os.path.normcase(os.path.realpath(b))


def _encode_claude_cwd(cwd: str) -> str:
    normalized = os.path.normpath(cwd)
    return CLAUDE_CWD_ENCODE_RE.sub("-", normalized)


def _parse_timestamp_ms(value: Any) -> int | None:
    if type(value) is int:
        return value if value >= 100_000_000_000 else value * 1000
    if isinstance(value, float):
        if value != value:  # NaN
            return None
        return int(value if value >= 100_000_000_000 else value * 1000)
    if isinstance(value, str) and value:
        text = value.strip()
        if text.endswith("Z"):
            text = text[:-1] + "+00:00"
        try:
            dt = datetime.fromisoformat(text)
        except ValueError:
            return None
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return int(dt.timestamp() * 1000)
    return None


def validate_request(raw_json: str) -> dict[str, Any]:
    """Parse and strictly validate a contract v1 request JSON string."""
    if not isinstance(raw_json, str):
        raise RequestError("ERR_ARGS")
    if len(raw_json.encode("utf-8")) > MAX_REQUEST_BYTES:
        raise RequestError("ERR_SIZE")
    try:
        data = json.loads(raw_json)
    except ValueError as exc:
        raise RequestError("ERR_JSON") from exc

    if not isinstance(data, dict):
        raise RequestError("ERR_SCHEMA")
    keys = set(data.keys())
    if not {"version", "requestId", "entries"}.issubset(keys) or not keys.issubset(REQUEST_KEYS):
        raise RequestError("ERR_SCHEMA")

    if not _is_non_bool_int(data["version"]) or data["version"] != CONTRACT_VERSION:
        raise RequestError("ERR_VERSION")

    request_id = data["requestId"]
    if not isinstance(request_id, str) or not request_id or "\x00" in request_id:
        raise RequestError("ERR_SCHEMA")

    taken_raw = data.get("taken", [])
    if not isinstance(taken_raw, list):
        raise RequestError("ERR_SCHEMA")
    if len(taken_raw) > MAX_TAKEN:
        raise RequestError("ERR_LIMITS")
    taken: list[dict[str, str]] = []
    for item in taken_raw:
        if not isinstance(item, dict) or set(item.keys()) != TAKEN_KEYS:
            raise RequestError("ERR_SCHEMA")
        kind = item["kind"]
        sid = item["sessionId"]
        if not isinstance(kind, str) or kind not in VALID_KINDS:
            raise RequestError("ERR_SCHEMA")
        if not isinstance(sid, str) or not SESSION_ID_PATTERNS[kind].fullmatch(sid):
            raise RequestError("ERR_SCHEMA")
        taken.append({"kind": kind, "sessionId": sid})

    entries_raw = data["entries"]
    if not isinstance(entries_raw, list):
        raise RequestError("ERR_SCHEMA")
    if len(entries_raw) > MAX_ENTRIES:
        raise RequestError("ERR_LIMITS")

    seen_ids: set[str] = set()
    entries: list[dict[str, Any]] = []
    for entry in entries_raw:
        if not isinstance(entry, dict) or set(entry.keys()) != ENTRY_KEYS:
            raise RequestError("ERR_ENTRY")
        entry_id = entry["entryId"]
        if not isinstance(entry_id, str) or not entry_id or "\x00" in entry_id or entry_id in seen_ids:
            raise RequestError("ERR_ENTRY")
        seen_ids.add(entry_id)

        state = entry["state"]
        kind = entry["kind"]
        if state not in VALID_STATES or kind not in VALID_KINDS:
            raise RequestError("ERR_ENTRY")

        pid = entry["pid"]
        if pid is not None and (not _is_non_bool_int(pid) or pid <= 0):
            raise RequestError("ERR_ENTRY")

        if not _is_valid_abs_path(entry["launchCwd"]):
            raise RequestError("ERR_ENTRY")
        agent_cwd = entry["agentCwd"]
        if agent_cwd is not None and not _is_valid_abs_path(agent_cwd):
            raise RequestError("ERR_ENTRY")

        created_ms = entry["createdMs"]
        first_seen_ms = entry["firstSeenMs"]
        finished_ms = entry["finishedMs"]
        if not _is_non_bool_int(created_ms) or created_ms < 0:
            raise RequestError("ERR_ENTRY")
        if first_seen_ms is not None and (not _is_non_bool_int(first_seen_ms) or first_seen_ms < 0):
            raise RequestError("ERR_ENTRY")
        if finished_ms is not None and (not _is_non_bool_int(finished_ms) or finished_ms < 0):
            raise RequestError("ERR_ENTRY")

        profile = entry["profile"]
        if profile is not None and (not isinstance(profile, str) or not PROFILE_NAME_PATTERN.fullmatch(profile)):
            raise RequestError("ERR_ENTRY")

        entries.append(dict(entry))

    return {
        "version": CONTRACT_VERSION,
        "requestId": request_id,
        "taken": taken,
        "entries": entries,
    }


def _resolve_allowed_dir(root: Path, home_real: str) -> str | None:
    """Return realpath of an existing directory strictly within home_real, else None."""
    try:
        if not root.exists():
            return None
        root_real = os.path.realpath(root)
    except OSError:
        return None
    if not _is_within(root_real, home_real) or not os.path.isdir(root_real):
        return None
    return root_real


def _resolve_safe_file(
    path: Path,
    allowed_root_real: str,
    home_real: str,
    *,
    expected_suffix: str | None = None,
    expected_name: str | None = None,
) -> str | None:
    """Verify path resolves to a regular non-forbidden file inside allowed_root_real."""
    if _is_forbidden_name(path.name):
        return None
    try:
        real = os.path.realpath(path)
    except OSError:
        return None
    if not _is_within(real, allowed_root_real) or not _is_within(real, home_real):
        return None
    base = os.path.basename(real)
    if _is_forbidden_name(base):
        return None
    if expected_suffix is not None and not real.endswith(expected_suffix):
        return None
    if expected_name is not None and base != expected_name:
        return None
    try:
        st = os.stat(real)
    except OSError:
        return None
    if not stat.S_ISREG(st.st_mode):
        return None
    return real


def _read_bounded_bytes(
    real_path: str,
    budget: Budget,
    max_file_bytes: int,
) -> bytes | None:
    budget.consume_file()
    try:
        with open(real_path, "rb") as fh:
            data = fh.read(max_file_bytes)
    except OSError:
        return None
    budget.consume_bytes(len(data))
    return data


def _windows_parents() -> dict[int, int]:
    """Return pid -> parent_pid snapshot via Windows Toolhelp32."""
    import ctypes
    from ctypes import wintypes

    class PROCESSENTRY32W(ctypes.Structure):
        _fields_ = [
            ("dwSize", wintypes.DWORD),
            ("cntUsage", wintypes.DWORD),
            ("th32ProcessID", wintypes.DWORD),
            ("th32DefaultHeapID", ctypes.c_void_p),
            ("th32ModuleID", wintypes.DWORD),
            ("cntThreads", wintypes.DWORD),
            ("th32ParentProcessID", wintypes.DWORD),
            ("pcPriClassBase", ctypes.c_long),
            ("dwFlags", wintypes.DWORD),
            ("szExeFile", ctypes.c_wchar * 260),
        ]

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.CreateToolhelp32Snapshot.argtypes = [wintypes.DWORD, wintypes.DWORD]
    kernel32.CreateToolhelp32Snapshot.restype = wintypes.HANDLE
    kernel32.Process32FirstW.argtypes = [wintypes.HANDLE, ctypes.POINTER(PROCESSENTRY32W)]
    kernel32.Process32NextW.argtypes = [wintypes.HANDLE, ctypes.POINTER(PROCESSENTRY32W)]
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]

    snapshot = kernel32.CreateToolhelp32Snapshot(0x2, 0)
    if snapshot in (None, wintypes.HANDLE(-1).value):
        return {}
    parents: dict[int, int] = {}
    entry = PROCESSENTRY32W()
    entry.dwSize = ctypes.sizeof(entry)
    try:
        more = kernel32.Process32FirstW(snapshot, ctypes.byref(entry))
        while more:
            parents[entry.th32ProcessID] = entry.th32ParentProcessID
            more = kernel32.Process32NextW(snapshot, ctypes.byref(entry))
    finally:
        kernel32.CloseHandle(snapshot)
    return parents


def _descends_from(child_pid: int, root_pid: int, parents: dict[int, int]) -> bool:
    cur = child_pid
    for _ in range(8):
        cur = parents.get(cur)
        if not cur:
            return False
        if cur == root_pid:
            return True
    return False


def _validate_claude_session_payload(
    data: Any,
    expected_pid: int,
    expected_cwd: str,
    created_ms: int,
) -> str | None:
    if not isinstance(data, dict):
        return None
    if not _is_non_bool_int(data.get("pid")) or data["pid"] != expected_pid:
        return None
    started_at = data.get("startedAt")
    if type(started_at) not in (int, float) or isinstance(started_at, bool):
        return None
    if started_at < created_ms - LIVE_CLAUDE_SKEW_MS:
        return None
    cwd = data.get("cwd")
    if not isinstance(cwd, str) or not cwd or not _same_path(cwd, expected_cwd):
        return None
    sid = data.get("sessionId")
    if not isinstance(sid, str) or not UUID_PATTERN.fullmatch(sid):
        return None
    return sid


def _resolve_claude_live(
    entry: dict[str, Any],
    home: Path,
    home_real: str,
    budget: Budget,
    platform: str,
    parents: dict[int, int] | None,
) -> set[str]:
    pid = entry["pid"]
    if pid is None:
        return set()
    sessions_dir = home / ".claude" / "sessions"
    sessions_real = _resolve_allowed_dir(sessions_dir, home_real)
    if sessions_real is None:
        return set()

    expected_cwd = entry["agentCwd"] or entry["launchCwd"]
    created_ms = entry["createdMs"]

    direct = sessions_dir / f"{pid}.json"
    direct_real = _resolve_safe_file(direct, sessions_real, home_real, expected_suffix=".json")
    if direct_real is not None:
        raw = _read_bounded_bytes(direct_real, budget, MAX_CLAUDE_JSONL_BYTES)
        if raw is None:
            return set()
        try:
            payload = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            return set()
        sid = _validate_claude_session_payload(payload, pid, expected_cwd, created_ms)
        return {sid} if sid else set()

    if platform != "win32" and parents is None:
        return set()

    proc_parents = _windows_parents() if parents is None else parents
    if not proc_parents:
        return set()

    candidates: set[str] = set()
    try:
        dir_entries = list(os.scandir(sessions_real))
    except OSError:
        return set()
    for de in dir_entries:
        budget.check_time()
        if not de.name.endswith(".json"):
            continue
        stem = de.name[:-5]
        if not stem.isdecimal():
            continue
        child_pid = int(stem)
        if not _descends_from(child_pid, pid, proc_parents):
            continue
        file_real = _resolve_safe_file(Path(de.path), sessions_real, home_real, expected_suffix=".json")
        if file_real is None:
            continue
        raw = _read_bounded_bytes(file_real, budget, MAX_CLAUDE_JSONL_BYTES)
        if raw is None:
            continue
        try:
            payload = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            continue
        sid = _validate_claude_session_payload(payload, child_pid, expected_cwd, created_ms)
        if sid:
            candidates.add(sid)
    return candidates


def _scan_claude_project_dir(
    project_dir: Path,
    projects_real: str,
    home_real: str,
    budget: Budget,
) -> list[tuple[str, str, int]]:
    """Read bounded header metadata (sessionId, cwd, first_ts_ms) from up to 200 JSONL files."""
    proj_real = _resolve_allowed_dir(project_dir, home_real)
    if proj_real is None or not _is_within(proj_real, projects_real):
        return []

    jsonl_entries: list[tuple[float, str]] = []
    try:
        with os.scandir(proj_real) as it:
            for de in it:
                budget.check_time()
                if not de.name.endswith(".jsonl"):
                    continue
                try:
                    mtime = de.stat(follow_symlinks=False).st_mtime
                except OSError:
                    mtime = 0.0
                jsonl_entries.append((mtime, de.path))
    except OSError:
        return []

    jsonl_entries.sort(key=lambda item: item[0], reverse=True)
    records: list[tuple[str, str, int]] = []
    for _, raw_path in jsonl_entries[:MAX_CLAUDE_PROJECT_FILES]:
        file_real = _resolve_safe_file(Path(raw_path), proj_real, home_real, expected_suffix=".jsonl")
        if file_real is None:
            continue
        budget.consume_file()
        file_bytes = 0
        sid: str | None = None
        cwd: str | None = None
        ts_ms: int | None = None
        try:
            with open(file_real, "rb") as fh:
                for _ in range(MAX_CLAUDE_JSONL_LINES):
                    budget.check_time()
                    if file_bytes >= MAX_CLAUDE_JSONL_BYTES:
                        break
                    remaining = MAX_CLAUDE_JSONL_BYTES - file_bytes
                    line = fh.readline(remaining)
                    if not line:
                        break
                    file_bytes += len(line)
                    budget.consume_bytes(len(line))
                    try:
                        obj = json.loads(line.decode("utf-8"))
                    except (UnicodeDecodeError, ValueError):
                        continue
                    if not isinstance(obj, dict):
                        continue
                    line_sid = obj.get("sessionId")
                    if sid is None and isinstance(line_sid, str) and UUID_PATTERN.fullmatch(line_sid):
                        sid = line_sid
                    line_cwd = obj.get("cwd")
                    if cwd is None and isinstance(line_cwd, str) and line_cwd:
                        cwd = line_cwd
                    if ts_ms is None and "timestamp" in obj:
                        ts_ms = _parse_timestamp_ms(obj["timestamp"])
                    if sid is not None and cwd is not None and ts_ms is not None:
                        break
        except OSError:
            continue
        if sid is not None and cwd is not None and ts_ms is not None:
            records.append((sid, cwd, ts_ms))
    return records


def _closed_window(entry: dict[str, Any]) -> tuple[int, int] | None:
    anchor_ms = entry["firstSeenMs"] if entry["firstSeenMs"] is not None else entry["createdMs"]
    finished_ms = entry["finishedMs"]
    if finished_ms is not None:
        if finished_ms + CLOSED_SKEW_MS < anchor_ms or finished_ms - anchor_ms > MAX_CLOSED_WINDOW_MS:
            return None
        return anchor_ms - CLOSED_SKEW_MS, finished_ms + CLOSED_SKEW_MS
    return anchor_ms - CLOSED_SKEW_MS, anchor_ms + FALLBACK_NO_FINISH_MS


def _resolve_claude_closed(
    entry: dict[str, Any],
    home: Path,
    home_real: str,
    budget: Budget,
    claude_cache: dict[str, list[tuple[str, str, int]]],
) -> set[str]:
    window = _closed_window(entry)
    if window is None:
        return set()
    start_ms, end_ms = window

    projects_dir = home / ".claude" / "projects"
    projects_real = _resolve_allowed_dir(projects_dir, home_real)
    if projects_real is None:
        return set()

    expected_cwd = entry["agentCwd"] or entry["launchCwd"]
    encoded_candidates = [_encode_claude_cwd(expected_cwd)]
    real_cwd = os.path.realpath(expected_cwd)
    if real_cwd != expected_cwd:
        encoded_real = _encode_claude_cwd(real_cwd)
        if encoded_real not in encoded_candidates:
            encoded_candidates.append(encoded_real)

    records: list[tuple[str, str, int]] = []
    for encoded in encoded_candidates:
        if encoded not in claude_cache:
            claude_cache[encoded] = _scan_claude_project_dir(projects_dir / encoded, projects_real, home_real, budget)
        records.extend(claude_cache[encoded])

    candidates: set[str] = set()
    for sid, rec_cwd, ts_ms in records:
        if start_ms <= ts_ms <= end_ms and _same_path(rec_cwd, expected_cwd):
            candidates.add(sid)
    return candidates


def _scan_agy_lock_targets(
    pid: int,
    presence_dir: Path,
    presence_real: str,
    home_real: str,
    budget: Budget,
    platform: str,
    proc_root: Path,
) -> set[str]:
    candidates: set[str] = set()
    targets: list[str] = []
    if platform.startswith("linux"):
        fd_dir = proc_root / str(pid) / "fd"
        try:
            with os.scandir(fd_dir) as it:
                for de in it:
                    budget.check_time()
                    try:
                        targets.append(os.readlink(de.path))
                    except OSError:
                        continue
        except OSError:
            return set()
    elif platform == "darwin":
        timeout_s = max(0.05, min(1.5, budget.remaining_seconds()))
        try:
            proc = subprocess.run(
                ["/usr/sbin/lsof", "-nP", "-a", "-p", str(pid), "+d", str(presence_dir), "-Fpn"],
                capture_output=True,
                text=True,
                timeout=timeout_s,
            )
        except subprocess.TimeoutExpired as exc:
            raise BudgetExhausted() from exc
        except OSError:
            return set()
        current_pid: str | None = None
        pid_str = str(pid)
        for line in proc.stdout.splitlines():
            if line.startswith("p"):
                current_pid = line[1:]
            elif line.startswith("n") and current_pid == pid_str:
                targets.append(line[1:])
    else:
        return set()

    for target in targets:
        budget.check_time()
        if not target or not os.path.isabs(target):
            continue
        target_path = Path(target)
        if target_path.suffix != ".lock":
            continue
        stem = target_path.stem
        if not UUID_PATTERN.fullmatch(stem):
            continue
        try:
            target_parent_real = os.path.realpath(target_path.parent)
            target_real = os.path.realpath(target_path)
        except OSError:
            continue
        if target_parent_real != presence_real:
            continue
        if not _is_within(target_real, presence_real) or not _is_within(target_real, home_real):
            continue
        candidates.add(stem)
    return candidates


def _resolve_agy_live(
    entry: dict[str, Any],
    home: Path,
    home_real: str,
    budget: Budget,
    platform: str,
    proc_root: Path,
) -> tuple[str, set[str]]:
    if platform == "win32":
        return "unsupported", set()
    if not (platform.startswith("linux") or platform == "darwin"):
        return "unsupported", set()
    pid = entry["pid"]
    if pid is None:
        return "unknown", set()

    presence_dir = home / ".gemini" / "antigravity-cli" / "presence"
    presence_real = _resolve_allowed_dir(presence_dir, home_real)
    if presence_real is None:
        return "unknown", set()

    candidates = _scan_agy_lock_targets(pid, presence_dir, presence_real, home_real, budget, platform, proc_root)
    return "candidates", candidates


def _load_agy_history(
    home: Path,
    home_real: str,
    budget: Budget,
) -> list[tuple[str, str, int]]:
    agi_dir = home / ".gemini" / "antigravity-cli"
    agi_real = _resolve_allowed_dir(agi_dir, home_real)
    if agi_real is None:
        return []
    hist_real = _resolve_safe_file(agi_dir / "history.jsonl", agi_real, home_real, expected_name="history.jsonl")
    if hist_real is None:
        return []

    try:
        size = os.stat(hist_real).st_size
    except OSError:
        return []
    if size <= 0:
        return []

    budget.consume_file()
    read_len = min(size, MAX_AGY_HISTORY_BYTES)
    offset = size - read_len
    try:
        with open(hist_real, "rb") as fh:
            if offset > 0:
                fh.seek(offset)
            chunk = fh.read(read_len)
    except OSError:
        return []
    budget.consume_bytes(len(chunk))

    if offset > 0:
        newline_idx = chunk.find(b"\n")
        if newline_idx == -1:
            return []
        chunk = chunk[newline_idx + 1:]

    records: list[tuple[str, str, int]] = []
    for raw_line in chunk.splitlines():
        budget.check_time()
        if not raw_line:
            continue
        try:
            obj = json.loads(raw_line.decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            continue
        if not isinstance(obj, dict):
            continue
        cid = obj.get("conversationId")
        ws = obj.get("workspace")
        ts_ms = _parse_timestamp_ms(obj.get("timestamp"))
        if not isinstance(cid, str) or not UUID_PATTERN.fullmatch(cid):
            continue
        if not isinstance(ws, str) or not ws:
            continue
        if ts_ms is None:
            continue
        records.append((cid, ws, ts_ms))
    return records


def _resolve_agy_closed(
    entry: dict[str, Any],
    home: Path,
    home_real: str,
    budget: Budget,
    agy_cache: list[list[tuple[str, str, int]] | None],
) -> set[str]:
    window = _closed_window(entry)
    if window is None:
        return set()
    start_ms, end_ms = window

    if agy_cache[0] is None:
        agy_cache[0] = _load_agy_history(home, home_real, budget)
    records = agy_cache[0] or []

    expected_cwd = entry["agentCwd"] or entry["launchCwd"]
    candidates: set[str] = set()
    for cid, ws, ts_ms in records:
        if start_ms <= ts_ms <= end_ms and _same_path(ws, expected_cwd):
            candidates.add(cid)
    return candidates


def _has_sticky_hermes_profile(
    hermes_root: Path,
    hermes_real: str,
    home_real: str,
    budget: Budget,
) -> bool:
    """Return True when ~/.hermes/active_profile redirects bare hermes away from default."""
    ap_path = hermes_root / "active_profile"
    if not os.path.lexists(ap_path):
        return False
    ap_real = _resolve_safe_file(ap_path, hermes_real, home_real, expected_name="active_profile")
    if ap_real is None:
        return True
    raw = _read_bounded_bytes(ap_real, budget, 256)
    if raw is None:
        return True
    name = raw.decode("utf-8-sig", errors="replace").strip()
    return name != "default"


def _hermes_db_path(
    home: Path,
    home_real: str,
    profile: str | None,
    budget: Budget,
    sticky_cache: dict[str, bool],
) -> tuple[str, str | None]:
    hermes_root = home / ".hermes"
    hermes_real = _resolve_allowed_dir(hermes_root, home_real)
    if hermes_real is None:
        return "unknown", None

    if profile is None:
        if hermes_real not in sticky_cache:
            sticky_cache[hermes_real] = _has_sticky_hermes_profile(hermes_root, hermes_real, home_real, budget)
        if sticky_cache[hermes_real]:
            return "unsupported", None
        return "ok", _resolve_safe_file(hermes_root / "state.db", hermes_real, home_real, expected_name="state.db")

    if profile.strip().casefold() == "default":
        return "ok", _resolve_safe_file(hermes_root / "state.db", hermes_real, home_real, expected_name="state.db")

    canon = profile.strip().lower()
    if not PROFILE_NAME_PATTERN.fullmatch(canon):
        return "unknown", None
    profiles_root = hermes_root / "profiles"
    profiles_real = _resolve_allowed_dir(profiles_root, home_real)
    if profiles_real is None or not _is_within(profiles_real, hermes_real):
        return "unknown", None
    profile_dir = profiles_root / canon
    profile_real = _resolve_allowed_dir(profile_dir, home_real)
    if profile_real is None or not _is_within(profile_real, profiles_real):
        return "unknown", None
    return "ok", _resolve_safe_file(profile_dir / "state.db", profile_real, home_real, expected_name="state.db")


def _load_hermes_sessions(
    db_real: str,
    budget: Budget,
) -> list[tuple[str, str, str, float, float | None]]:
    budget.consume_file()
    uri = Path(db_real).as_uri() + "?mode=ro"
    timeout_s = max(0.05, min(0.5, budget.remaining_seconds()))
    try:
        with contextlib.closing(sqlite3.connect(uri, uri=True, timeout=timeout_s)) as conn:
            rows = conn.execute(
                "SELECT id, source, cwd, started_at, ended_at FROM sessions WHERE source IN (?, ?)",
                ("local", "cli"),
            ).fetchall()
    except sqlite3.OperationalError as exc:
        msg = str(exc).lower()
        if "locked" in msg or "busy" in msg:
            raise RetryableSourceError() from exc
        return []
    except sqlite3.Error:
        return []

    parsed: list[tuple[str, str, str, float, float | None]] = []
    for row in rows:
        budget.check_time()
        if len(row) != 5:
            continue
        sid, source, cwd, started_at, ended_at = row
        if not isinstance(sid, str) or not HERMES_ID_PATTERN.fullmatch(sid):
            continue
        if not isinstance(source, str) or source not in ("local", "cli"):
            continue
        if not isinstance(cwd, str) or not cwd:
            continue
        if type(started_at) not in (int, float) or isinstance(started_at, bool):
            continue
        if ended_at is not None and (type(ended_at) not in (int, float) or isinstance(ended_at, bool)):
            continue
        parsed.append((sid, source, cwd, float(started_at), float(ended_at) if ended_at is not None else None))
    return parsed


def _resolve_safe_proc_file(path: Path, proc_real: str, *, expected_name: str) -> str | None:
    """Verify path is a regular non-symlink non-forbidden file inside proc_real."""
    if _is_forbidden_name(path.name) or path.name != expected_name:
        return None
    try:
        st_link = os.lstat(path)
    except OSError:
        return None
    if stat.S_ISLNK(st_link.st_mode) or not stat.S_ISREG(st_link.st_mode):
        return None
    try:
        real = os.path.realpath(path)
    except OSError:
        return None
    base = os.path.basename(real)
    if not _is_within(real, proc_real) or base != expected_name or _is_forbidden_name(base):
        return None
    return real


def _read_proc_btime_s(
    proc_root: Path,
    proc_real: str,
    budget: Budget,
    btime_cache: dict[str, int | None],
) -> int | None:
    if "btime" in btime_cache:
        return btime_cache["btime"]
    stat_real = _resolve_safe_proc_file(proc_root / "stat", proc_real, expected_name="stat")
    if stat_real is None:
        btime_cache["btime"] = None
        return None
    raw = _read_bounded_bytes(stat_real, budget, MAX_PROC_STAT_BYTES)
    if raw is None:
        btime_cache["btime"] = None
        return None
    btime_s: int | None = None
    for line in raw.decode("utf-8", errors="replace").splitlines():
        budget.check_time()
        if line.startswith("btime "):
            parts = line.split()
            if len(parts) == 2:
                try:
                    val = int(parts[1])
                    if val > 0:
                        btime_s = val
                except ValueError:
                    pass
            break
    btime_cache["btime"] = btime_s
    return btime_s


def _read_proc_start_ms(
    pid: int,
    created_ms: int,
    proc_root: Path,
    budget: Budget,
    btime_cache: dict[str, int | None],
) -> int | None:
    """Read Linux /proc/<pid>/stat starttime (field 22) without touching environ/cmdline."""
    try:
        if not proc_root.exists():
            return None
        proc_real = os.path.realpath(proc_root)
    except OSError:
        return None
    if not os.path.isdir(proc_real):
        return None

    pid_stat_real = _resolve_safe_proc_file(proc_root / str(pid) / "stat", proc_real, expected_name="stat")
    if pid_stat_real is None:
        return None
    raw = _read_bounded_bytes(pid_stat_real, budget, MAX_PID_STAT_BYTES)
    if raw is None:
        return None
    text = raw.decode("utf-8", errors="replace").strip()
    rparen = text.rfind(")")
    if rparen == -1 or rparen + 2 >= len(text):
        return None
    fields = text[rparen + 2:].split()
    if len(fields) <= 19:
        return None
    try:
        starttime_ticks = int(fields[19])
    except ValueError:
        return None
    if starttime_ticks < 0:
        return None

    try:
        clk_tck = os.sysconf("SC_CLK_TCK")
    except (AttributeError, OSError, ValueError):
        return None
    if not isinstance(clk_tck, int) or clk_tck <= 0:
        return None

    btime_s = _read_proc_btime_s(proc_root, proc_real, budget, btime_cache)
    if btime_s is None:
        return None

    start_ms = int((btime_s + starttime_ticks / clk_tck) * 1000)
    if start_ms < created_ms - HERMES_WINDOW_MS:
        return None
    return start_ms


def _resolve_hermes(
    entry: dict[str, Any],
    home: Path,
    home_real: str,
    budget: Budget,
    platform: str,
    proc_root: Path,
    hermes_cache: dict[str, list[tuple[str, str, str, float, float | None]]],
    sticky_cache: dict[str, bool],
    btime_cache: dict[str, int | None],
) -> tuple[str, set[str]]:
    status, db_real = _hermes_db_path(home, home_real, entry["profile"], budget, sticky_cache)
    if status == "unsupported":
        return "unsupported", set()
    if db_real is None:
        return "unknown", set()
    if db_real not in hermes_cache:
        hermes_cache[db_real] = _load_hermes_sessions(db_real, budget)
    rows = hermes_cache[db_real]

    expected_cwd = entry["agentCwd"] or entry["launchCwd"]
    is_live = entry["state"] == "live"
    proc_start_ms: int | None = None
    if is_live and entry["pid"] is not None and platform.startswith("linux"):
        proc_start_ms = _read_proc_start_ms(entry["pid"], entry["createdMs"], proc_root, budget, btime_cache)
    if proc_start_ms is not None:
        anchor_ms = proc_start_ms
    elif entry["firstSeenMs"] is not None:
        anchor_ms = entry["firstSeenMs"]
    else:
        anchor_ms = entry["createdMs"]
    if not is_live and entry["finishedMs"] is not None:
        if entry["finishedMs"] + CLOSED_SKEW_MS < anchor_ms or entry["finishedMs"] - anchor_ms > MAX_CLOSED_WINDOW_MS:
            return "unknown", set()
    start_lo_s = (anchor_ms - HERMES_WINDOW_MS) / 1000.0
    start_hi_s = (anchor_ms + HERMES_WINDOW_MS) / 1000.0
    finished_s = entry["finishedMs"] / 1000.0 if entry["finishedMs"] is not None else None

    candidates: set[str] = set()
    for sid, _source, row_cwd, started_at_s, ended_at_s in rows:
        if is_live and ended_at_s is not None:
            continue
        if not is_live and ended_at_s is None:
            continue
        if not (start_lo_s <= started_at_s <= start_hi_s):
            continue
        if not is_live and finished_s is not None:
            if ended_at_s < start_lo_s or ended_at_s > finished_s + HERMES_END_SLACK_MS / 1000.0:
                continue
        if _same_path(row_cwd, expected_cwd):
            candidates.add(sid)
    return "candidates", candidates


def resolve_batch(
    request: dict[str, Any],
    *,
    home: Path | None = None,
    proc_root: Path | None = None,
    platform: str | None = None,
    budget: Budget | None = None,
    windows_parents: dict[int, int] | None = None,
) -> dict[str, Any]:
    """Resolve session IDs for a validated contract v1 request."""
    base_home = Path.home() if home is None else Path(home)
    home_real = os.path.realpath(base_home)
    proc_base = Path("/proc") if proc_root is None else Path(proc_root)
    plat = sys.platform if platform is None else platform
    active_budget = Budget() if budget is None else budget
    active_budget.start()

    taken_by_kind: dict[str, set[str]] = {k: set() for k in VALID_KINDS}
    for item in request.get("taken", []):
        taken_by_kind[item["kind"]].add(item["sessionId"])

    claude_cache: dict[str, list[tuple[str, str, int]]] = {}
    agy_cache: list[list[tuple[str, str, int]] | None] = [None]
    hermes_cache: dict[str, list[tuple[str, str, str, float, float | None]]] = {}
    hermes_sticky_cache: dict[str, bool] = {}
    hermes_btime_cache: dict[str, int | None] = {}

    # Per entry: (entry_id, kind, status_or_pending, evidence, candidate_sid)
    provisional: list[tuple[str, str, str, str | None, str | None]] = []
    budget_hit = False

    for entry in request["entries"]:
        entry_id = entry["entryId"]
        kind = entry["kind"]
        state = entry["state"]

        if budget_hit:
            provisional.append((entry_id, kind, "retryable", None, None))
            continue

        try:
            active_budget.check_time()
            candidates: set[str] = set()
            evidence = "process" if (state == "live" and kind in ("claude", "antigravity")) else "metadata"

            if kind == "claude":
                if state == "live":
                    candidates = _resolve_claude_live(entry, base_home, home_real, active_budget, plat, windows_parents)
                else:
                    candidates = _resolve_claude_closed(entry, base_home, home_real, active_budget, claude_cache)
            elif kind == "antigravity":
                if state == "live":
                    tag, candidates = _resolve_agy_live(entry, base_home, home_real, active_budget, plat, proc_base)
                    if tag == "unsupported":
                        provisional.append((entry_id, kind, "unsupported", None, None))
                        continue
                else:
                    candidates = _resolve_agy_closed(entry, base_home, home_real, active_budget, agy_cache)
            elif kind == "hermes":
                tag, candidates = _resolve_hermes(
                    entry,
                    base_home,
                    home_real,
                    active_budget,
                    plat,
                    proc_base,
                    hermes_cache,
                    hermes_sticky_cache,
                    hermes_btime_cache,
                )
                if tag == "unsupported":
                    provisional.append((entry_id, kind, "unsupported", None, None))
                    continue
        except BudgetExhausted:
            budget_hit = True
            provisional.append((entry_id, kind, "retryable", None, None))
            continue
        except RetryableSourceError:
            provisional.append((entry_id, kind, "retryable", None, None))
            continue

        if len(candidates) != 1:
            provisional.append((entry_id, kind, "unknown", None, None))
            continue

        sid = next(iter(candidates))
        if not SESSION_ID_PATTERNS[kind].fullmatch(sid):
            provisional.append((entry_id, kind, "unknown", None, None))
            continue
        if evidence == "metadata" and sid in taken_by_kind[kind]:
            provisional.append((entry_id, kind, "unknown", None, None))
            continue

        provisional.append((entry_id, kind, "candidate", evidence, sid))

    # Collision resolution: process evidence claims first; any duplicate claims for
    # the same (kind, sessionId) invalidate colliding entries to unknown.
    process_counts: dict[tuple[str, str], int] = {}
    for _eid, kind, status, evidence, sid in provisional:
        if status == "candidate" and evidence == "process" and sid is not None:
            key = (kind, sid)
            process_counts[key] = process_counts.get(key, 0) + 1

    claimed_by_process = {key for key, count in process_counts.items() if count == 1}

    metadata_counts: dict[tuple[str, str], int] = {}
    for _eid, kind, status, evidence, sid in provisional:
        if status == "candidate" and evidence == "metadata" and sid is not None:
            key = (kind, sid)
            if key not in claimed_by_process and key not in process_counts:
                metadata_counts[key] = metadata_counts.get(key, 0) + 1

    results: dict[str, dict[str, str]] = {}
    for entry_id, kind, status, evidence, sid in provisional:
        if status != "candidate" or sid is None or evidence is None:
            results[entry_id] = {"status": status}
            continue
        key = (kind, sid)
        if evidence == "process":
            if process_counts.get(key, 0) == 1:
                results[entry_id] = {"status": "matched", "sessionId": sid, "evidence": evidence}
            else:
                results[entry_id] = {"status": "unknown"}
        else:
            if key not in process_counts and metadata_counts.get(key, 0) == 1:
                results[entry_id] = {"status": "matched", "sessionId": sid, "evidence": evidence}
            else:
                results[entry_id] = {"status": "unknown"}

    return {
        "version": CONTRACT_VERSION,
        "requestId": request["requestId"],
        "results": results,
    }


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    if len(args) != 1:
        sys.stderr.write("ERR_ARGS\n")
        return 2
    try:
        request = validate_request(args[0])
    except RequestError as err:
        sys.stderr.write(f"{err.code}\n")
        return 1

    response = resolve_batch(request)
    sys.stdout.write(json.dumps(response, ensure_ascii=False, separators=(",", ":")) + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
