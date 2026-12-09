"""Tests for mods/prodsovet/sessions.py (contract v1, budgets, symlinks, and security)."""
from __future__ import annotations

import builtins
import importlib.util
import io
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from unittest import mock
from urllib.parse import unquote, urlparse

ROOT = Path(__file__).resolve().parents[1]
SESSIONS_PATH = ROOT / "mods/prodsovet/sessions.py"
CONTRACT_PATH = ROOT / "tests/fixtures/archive-contract.json"

spec = importlib.util.spec_from_file_location("sessions_resolver", str(SESSIONS_PATH))
sessions = importlib.util.module_from_spec(spec)
sys.modules["sessions_resolver"] = sessions
spec.loader.exec_module(sessions)

CONTRACT = json.loads(CONTRACT_PATH.read_text(encoding="utf-8"))

UUID_1 = "0b5c2f8e-1a2b-4c3d-9e8f-0123456789ab"
UUID_2 = "7d3e1c2a-0f4b-4a5c-8d9e-112233445566"
UUID_3 = "35516d19-4e2d-4eb8-bfbc-4fbfd6e2fd3e"
HERMES_ID_1 = "local-" + ("a1" * 32)
HERMES_ID_2 = "local-" + ("b2" * 32)
HERMES_ID_OLD = "20261201_101530_abcd1234"


def create_hermes_db(db_path: Path, rows: list[tuple[str, str, str, float, float | None]]) -> None:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(db_path) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS sessions (
                id TEXT PRIMARY KEY,
                source TEXT NOT NULL,
                cwd TEXT,
                started_at REAL NOT NULL,
                ended_at REAL,
                title TEXT,
                system_prompt TEXT
            )
            """
        )
        conn.executemany(
            "INSERT INTO sessions (id, source, cwd, started_at, ended_at, title, system_prompt) VALUES (?, ?, ?, ?, ?, ?, ?)",
            [(sid, src, cwd, st, en, "secret title", "secret prompt") for sid, src, cwd, st, en in rows],
        )
        conn.commit()


def encode_claude_cwd(cwd: str) -> str:
    return re.sub(r"[^A-Za-z0-9]", "-", os.path.normpath(cwd))


class ResolverContractAndSecurityTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp.name)
        self.home = self.base / "home"
        self.outside = self.base / "outside"
        self.proc = self.base / "proc"
        self.home.mkdir()
        self.outside.mkdir()
        self.proc.mkdir()

        # Standard agent directories
        (self.home / ".claude/sessions").mkdir(parents=True)
        (self.home / ".claude/projects").mkdir(parents=True)
        (self.home / ".gemini/antigravity-cli/presence").mkdir(parents=True)
        (self.home / ".hermes/profiles/work").mkdir(parents=True)

        # Forbidden decoy files that must NEVER be opened
        self.forbidden_paths: set[str] = set()
        for rel in (
            ".claude/.credentials.json",
            ".hermes/auth.json",
            ".hermes/.env",
            ".hermes/config.yaml",
            ".hermes/config.yaml.bak",
            ".hermes/profiles/work/auth.json",
            ".hermes/profiles/work/.env",
            ".hermes/profiles/work/config.yaml",
        ):
            p = self.home / rel
            p.write_text('{"secret":"DO_NOT_READ"}\n', encoding="utf-8")
            self.forbidden_paths.add(os.path.realpath(p))

        for pid in ("4242", "5151"):
            pdir = self.proc / pid / "fd"
            pdir.mkdir(parents=True)
            for fname in ("environ", "cmdline"):
                fpath = self.proc / pid / fname
                fpath.write_bytes(b"SECRET_ENV=1\x00")
                self.forbidden_paths.add(os.path.realpath(fpath))

        self.outside_secret = self.outside / "secret.json"
        self.outside_secret.write_text(
            json.dumps({
                "pid": 4242,
                "sessionId": UUID_1,
                "cwd": "/home/user/project",
                "startedAt": 1796716854888,
            }),
            encoding="utf-8",
        )
        self.forbidden_paths.add(os.path.realpath(self.outside_secret))

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def assert_valid_contract_response(self, request: dict, response: dict) -> None:
        self.assertEqual(set(response.keys()), {"version", "requestId", "results"})
        self.assertEqual(response["version"], CONTRACT["version"])
        self.assertEqual(response["requestId"], request["requestId"])

        entries_by_id = {e["entryId"]: e for e in request["entries"]}
        self.assertEqual(set(response["results"].keys()), set(entries_by_id.keys()))

        for eid, result in response["results"].items():
            self.assertIsInstance(result, dict)
            status = result.get("status")
            self.assertIn(status, CONTRACT["statuses"])
            if status == "matched":
                self.assertEqual(set(result.keys()), {"status", "sessionId", "evidence"})
                self.assertIn(result["evidence"], CONTRACT["evidence"])
                kind = entries_by_id[eid]["kind"]
                pattern = CONTRACT["sessionIdPatterns"][kind]
                self.assertRegex(result["sessionId"], pattern)
            else:
                self.assertEqual(set(result.keys()), {"status"})

    def run_cli(self, arg: str) -> subprocess.CompletedProcess[str]:
        env = {"HOME": str(self.home), "PATH": os.environ.get("PATH", "")}
        return subprocess.run(
            [sys.executable, "-I", "-B", str(SESSIONS_PATH), arg],
            capture_output=True,
            text=True,
            encoding="utf-8",
            env=env,
            timeout=10,
        )

    def test_contract_valid_requests_via_cli(self) -> None:
        for case in CONTRACT["validRequests"]:
            req = case["request"]
            proc = self.run_cli(json.dumps(req))
            self.assertEqual(proc.returncode, 0, f"{case['name']}: stderr={proc.stderr}")
            self.assertEqual(proc.stderr, "", case["name"])
            resp = json.loads(proc.stdout)
            self.assert_valid_contract_response(req, resp)

    def test_contract_invalid_requests_via_cli(self) -> None:
        for case in CONTRACT["invalidRequests"]:
            req = case["request"]
            raw = json.dumps(req)
            proc = self.run_cli(raw)
            self.assertNotEqual(proc.returncode, 0, case["name"])
            self.assertEqual(proc.stdout, "", case["name"])
            self.assertTrue(proc.stderr.strip().startswith("ERR_"), f"{case['name']}: {proc.stderr!r}")
            for leak in ("codex", "shell", "project", "../other"):
                self.assertNotIn(leak, proc.stderr)

    def test_cli_arg_size_and_limit_errors(self) -> None:
        proc_no_arg = subprocess.run(
            [sys.executable, "-I", "-B", str(SESSIONS_PATH)],
            capture_output=True,
            text=True,
            timeout=10,
        )
        self.assertNotEqual(proc_no_arg.returncode, 0)
        self.assertEqual(proc_no_arg.stdout, "")

        oversized = json.dumps({
            "version": 1,
            "requestId": "big",
            "taken": [],
            "entries": [{
                "entryId": "x" * 16500,
                "state": "closed",
                "kind": "claude",
                "pid": None,
                "launchCwd": "/home/user",
                "agentCwd": None,
                "createdMs": 1,
                "firstSeenMs": None,
                "finishedMs": 2,
                "profile": None,
            }],
        })
        proc_big = self.run_cli(oversized)
        self.assertNotEqual(proc_big.returncode, 0)
        self.assertEqual(proc_big.stdout, "")
        self.assertEqual(proc_big.stderr.strip(), "ERR_SIZE")

        too_many = {
            "version": 1,
            "requestId": "many",
            "taken": [],
            "entries": [
                {
                    "entryId": f"e{i}",
                    "state": "closed",
                    "kind": "claude",
                    "pid": None,
                    "launchCwd": "/home/user",
                    "agentCwd": None,
                    "createdMs": 1,
                    "firstSeenMs": None,
                    "finishedMs": 2,
                    "profile": None,
                }
                for i in range(26)
            ],
        }
        proc_many = self.run_cli(json.dumps(too_many))
        self.assertNotEqual(proc_many.returncode, 0)
        self.assertEqual(proc_many.stdout, "")
        self.assertEqual(proc_many.stderr.strip(), "ERR_LIMITS")

    def test_claude_live_matched_unknown_and_windows_child_pid(self) -> None:
        (self.home / ".claude/sessions/4242.json").write_text(
            json.dumps({
                "pid": 4242,
                "sessionId": UUID_1,
                "cwd": "/home/user/project",
                "startedAt": 1796716850000,
            }),
            encoding="utf-8",
        )
        (self.home / ".claude/sessions/4243.json").write_text(
            json.dumps({
                "pid": 4243,
                "sessionId": UUID_2,
                "cwd": "/home/user/project",
                "startedAt": 1796716840000,  # too early (< createdMs - 5000)
            }),
            encoding="utf-8",
        )
        (self.home / ".claude/sessions/4244.json").write_text(
            json.dumps({
                "pid": 4244,
                "sessionId": UUID_3,
                "cwd": "/home/user/other",
                "startedAt": 1796716855000,
            }),
            encoding="utf-8",
        )
        req = {
            "version": 1,
            "requestId": "claude-live",
            "taken": [],
            "entries": [
                {
                    "entryId": "ok",
                    "state": "live",
                    "kind": "claude",
                    "pid": 4242,
                    "launchCwd": "/home/user/project",
                    "agentCwd": "/home/user/project",
                    "createdMs": 1796716854888,
                    "firstSeenMs": 1796716856000,
                    "finishedMs": None,
                    "profile": None,
                },
                {
                    "entryId": "too-old",
                    "state": "live",
                    "kind": "claude",
                    "pid": 4243,
                    "launchCwd": "/home/user/project",
                    "agentCwd": "/home/user/project",
                    "createdMs": 1796716854888,
                    "firstSeenMs": None,
                    "finishedMs": None,
                    "profile": None,
                },
                {
                    "entryId": "wrong-cwd",
                    "state": "live",
                    "kind": "claude",
                    "pid": 4244,
                    "launchCwd": "/home/user/project",
                    "agentCwd": "/home/user/project",
                    "createdMs": 1796716854888,
                    "firstSeenMs": None,
                    "finishedMs": None,
                    "profile": None,
                },
            ],
        }
        resp = sessions.resolve_batch(req, home=self.home, proc_root=self.proc)
        self.assert_valid_contract_response(req, resp)
        self.assertEqual(resp["results"]["ok"], {"status": "matched", "sessionId": UUID_1, "evidence": "process"})
        self.assertEqual(resp["results"]["too-old"], {"status": "unknown"})
        self.assertEqual(resp["results"]["wrong-cwd"], {"status": "unknown"})

        # Windows child-pid ancestry
        (self.home / ".claude/sessions/200.json").write_text(
            json.dumps({
                "pid": 200,
                "sessionId": UUID_2,
                "cwd": "/home/user/project",
                "startedAt": 1796716855000,
            }),
            encoding="utf-8",
        )
        win_req = {
            "version": 1,
            "requestId": "win-claude",
            "taken": [],
            "entries": [{
                "entryId": "launcher",
                "state": "live",
                "kind": "claude",
                "pid": 100,
                "launchCwd": "/home/user/project",
                "agentCwd": "/home/user/project",
                "createdMs": 1796716854888,
                "firstSeenMs": None,
                "finishedMs": None,
                "profile": None,
            }],
        }
        win_resp = sessions.resolve_batch(
            win_req,
            home=self.home,
            proc_root=self.proc,
            platform="win32",
            windows_parents={200: 100, 100: 1},
        )
        self.assert_valid_contract_response(win_req, win_resp)
        self.assertEqual(
            win_resp["results"]["launcher"],
            {"status": "matched", "sessionId": UUID_2, "evidence": "process"},
        )

    def test_claude_closed_jsonl_matching_and_ambiguity(self) -> None:
        cwd = "/home/user/Documents/TG Monitor"
        proj_dir = self.home / ".claude/projects" / encode_claude_cwd(cwd)
        proj_dir.mkdir(parents=True)

        # First 5 lines lack timestamp/cwd, line 6 has timestamp + cwd
        lines = [{"type": "snapshot", "sessionId": UUID_1} for _ in range(5)]
        lines.append({
            "type": "user",
            "sessionId": UUID_1,
            "cwd": cwd,
            "timestamp": "2026-12-08T08:01:13.673Z",
            "message": "secret prompt text",
        })
        (proj_dir / f"{UUID_1}.jsonl").write_text("\n".join(json.dumps(x) for x in lines) + "\n", encoding="utf-8")

        # 2026-12-08T08:01:13.673Z -> 1796716873673 ms
        req = {
            "version": 1,
            "requestId": "claude-closed",
            "taken": [],
            "entries": [{
                "entryId": "c1",
                "state": "closed",
                "kind": "claude",
                "pid": None,
                "launchCwd": cwd,
                "agentCwd": None,
                "createdMs": 1796716870000,
                "firstSeenMs": None,
                "finishedMs": 1796716900000,
                "profile": None,
            }],
        }
        resp = sessions.resolve_batch(req, home=self.home, proc_root=self.proc)
        self.assert_valid_contract_response(req, resp)
        self.assertEqual(resp["results"]["c1"], {"status": "matched", "sessionId": UUID_1, "evidence": "metadata"})

        # Add a second candidate in the same window -> ambiguous -> unknown
        (proj_dir / f"{UUID_2}.jsonl").write_text(
            json.dumps({
                "type": "user",
                "sessionId": UUID_2,
                "cwd": cwd,
                "timestamp": "2026-12-08T08:01:20.000Z",
            }) + "\n",
            encoding="utf-8",
        )
        resp_amb = sessions.resolve_batch(req, home=self.home, proc_root=self.proc)
        self.assert_valid_contract_response(req, resp_amb)
        self.assertEqual(resp_amb["results"]["c1"], {"status": "unknown"})

    def test_agy_live_linux_darwin_windows_and_ambiguity(self) -> None:
        lock1 = self.home / ".gemini/antigravity-cli/presence" / f"{UUID_1}.lock"
        lock2 = self.home / ".gemini/antigravity-cli/presence" / f"{UUID_2}.lock"
        lock1.touch()
        lock2.touch()

        os.symlink(str(lock1), str(self.proc / "4242/fd/3"))
        os.symlink("socket:[12345]", str(self.proc / "4242/fd/4"))

        # Ambiguous pid 5151 with 2 locks
        os.symlink(str(lock1), str(self.proc / "5151/fd/3"))
        os.symlink(str(lock2), str(self.proc / "5151/fd/4"))

        req = {
            "version": 1,
            "requestId": "agy-live",
            "taken": [],
            "entries": [
                {
                    "entryId": "one",
                    "state": "live",
                    "kind": "antigravity",
                    "pid": 4242,
                    "launchCwd": "/home/user/project",
                    "agentCwd": "/home/user/project",
                    "createdMs": 1796716900000,
                    "firstSeenMs": 1796716901000,
                    "finishedMs": None,
                    "profile": None,
                },
                {
                    "entryId": "two",
                    "state": "live",
                    "kind": "antigravity",
                    "pid": 5151,
                    "launchCwd": "/home/user/project",
                    "agentCwd": "/home/user/project",
                    "createdMs": 1796716900000,
                    "firstSeenMs": 1796716901000,
                    "finishedMs": None,
                    "profile": None,
                },
            ],
        }
        resp = sessions.resolve_batch(req, home=self.home, proc_root=self.proc, platform="linux")
        self.assert_valid_contract_response(req, resp)
        self.assertEqual(resp["results"]["one"], {"status": "matched", "sessionId": UUID_1, "evidence": "process"})
        self.assertEqual(resp["results"]["two"], {"status": "unknown"})

        # Windows -> unsupported
        win_resp = sessions.resolve_batch(req, home=self.home, proc_root=self.proc, platform="win32")
        self.assert_valid_contract_response(req, win_resp)
        self.assertEqual(win_resp["results"]["one"], {"status": "unsupported"})
        self.assertEqual(win_resp["results"]["two"], {"status": "unsupported"})

        # macOS lsof branch
        lsof_out = f"p4242\nn{lock1}\np5151\nn{lock1}\nn{lock2}\n"
        with mock.patch.object(
            sessions.subprocess,
            "run",
            side_effect=[
                mock.Mock(stdout=f"p4242\nn{lock1}\n", returncode=0),
                mock.Mock(stdout=lsof_out, returncode=0),
            ],
        ):
            mac_resp = sessions.resolve_batch(req, home=self.home, proc_root=self.proc, platform="darwin")
        self.assert_valid_contract_response(req, mac_resp)
        self.assertEqual(mac_resp["results"]["one"], {"status": "matched", "sessionId": UUID_1, "evidence": "process"})
        self.assertEqual(mac_resp["results"]["two"], {"status": "unknown"})

    def test_agy_closed_history_tail_and_dedup(self) -> None:
        hist = self.home / ".gemini/antigravity-cli/history.jsonl"
        # Pad > 2 MiB of old records at start, then real entries at tail
        filler = json.dumps({
            "conversationId": UUID_3,
            "workspace": "/home/user/old",
            "timestamp": 1700000000000,
            "prompt": "x" * 200,
        }) + "\n"
        repeat = (2 * 1024 * 1024 // len(filler)) + 200
        tail = "\n".join([
            json.dumps({"conversationId": "", "workspace": "/home/user/Documents/TG Monitor", "timestamp": 1796716902000}),
            json.dumps({"conversationId": UUID_1, "workspace": "/home/user/Documents/TG Monitor", "timestamp": 1796716902000}),
            json.dumps({"conversationId": UUID_1, "workspace": "/home/user/Documents/TG Monitor", "timestamp": 1796716950000}),
        ]) + "\n"
        hist.write_text((filler * repeat) + tail, encoding="utf-8")

        req = {
            "version": 1,
            "requestId": "agy-closed",
            "taken": [],
            "entries": [{
                "entryId": "a1",
                "state": "closed",
                "kind": "antigravity",
                "pid": None,
                "launchCwd": "/home/user/Documents/TG Monitor",
                "agentCwd": None,
                "createdMs": 1796716900000,
                "firstSeenMs": 1796716901000,
                "finishedMs": 1796719000000,
                "profile": None,
            }],
        }
        budget = sessions.Budget()
        resp = sessions.resolve_batch(req, home=self.home, proc_root=self.proc, budget=budget)
        self.assert_valid_contract_response(req, resp)
        self.assertEqual(resp["results"]["a1"], {"status": "matched", "sessionId": UUID_1, "evidence": "metadata"})
        self.assertLessEqual(budget.bytes_read, sessions.MAX_AGY_HISTORY_BYTES)

    def test_hermes_live_closed_profiles_and_locked_db(self) -> None:
        create_hermes_db(
            self.home / ".hermes/state.db",
            [
                (HERMES_ID_1, "local", "/home/user/project", 1796716801.5, None),
                ("desktop-" + ("f" * 56), "desktop", "/home/user/project", 1796716801.5, None),
                (HERMES_ID_OLD, "local", "/home/user/closed", 1796715001.2, 1796715500.0),
            ],
        )
        create_hermes_db(
            self.home / ".hermes/profiles/work/state.db",
            [
                (HERMES_ID_2, "local", "/home/user/Documents/TG Monitor", 1796716801.4, 1796719100.0),
            ],
        )
        req = {
            "version": 1,
            "requestId": "hermes-all",
            "taken": [],
            "entries": [
                {
                    "entryId": "h-live",
                    "state": "live",
                    "kind": "hermes",
                    "pid": 9001,
                    "launchCwd": "/home/user/project",
                    "agentCwd": "/home/user/project",
                    "createdMs": 1796716800000,
                    "firstSeenMs": 1796716802000,
                    "finishedMs": None,
                    "profile": None,
                },
                {
                    "entryId": "h-closed-default",
                    "state": "closed",
                    "kind": "hermes",
                    "pid": None,
                    "launchCwd": "/home/user/closed",
                    "agentCwd": None,
                    "createdMs": 1796715000000,
                    "firstSeenMs": None,
                    "finishedMs": 1796715505000,
                    "profile": "default",
                },
                {
                    "entryId": "h-closed-work",
                    "state": "closed",
                    "kind": "hermes",
                    "pid": None,
                    "launchCwd": "/home/user/Documents/TG Monitor",
                    "agentCwd": "/home/user/Documents/TG Monitor",
                    "createdMs": 1796716800000,
                    "firstSeenMs": 1796716802000,
                    "finishedMs": 1796719100000,
                    "profile": "work",
                },
                {
                    "entryId": "h-missing-profile",
                    "state": "closed",
                    "kind": "hermes",
                    "pid": None,
                    "launchCwd": "/home/user/project",
                    "agentCwd": None,
                    "createdMs": 1796716800000,
                    "firstSeenMs": None,
                    "finishedMs": 1796719100000,
                    "profile": "nonexistent",
                },
            ],
        }
        resp = sessions.resolve_batch(req, home=self.home, proc_root=self.proc)
        self.assert_valid_contract_response(req, resp)
        self.assertEqual(resp["results"]["h-live"], {"status": "matched", "sessionId": HERMES_ID_1, "evidence": "metadata"})
        self.assertEqual(resp["results"]["h-closed-default"], {"status": "matched", "sessionId": HERMES_ID_OLD, "evidence": "metadata"})
        self.assertEqual(resp["results"]["h-closed-work"], {"status": "matched", "sessionId": HERMES_ID_2, "evidence": "metadata"})
        self.assertEqual(resp["results"]["h-missing-profile"], {"status": "unknown"})

        # Locked DB -> retryable
        with mock.patch.object(sessions.sqlite3, "connect", side_effect=sqlite3.OperationalError("database is locked")):
            locked_resp = sessions.resolve_batch(req, home=self.home, proc_root=self.proc)
        self.assert_valid_contract_response(req, locked_resp)
        self.assertEqual(locked_resp["results"]["h-live"], {"status": "retryable"})

    def test_taken_and_batch_collisions(self) -> None:
        create_hermes_db(
            self.home / ".hermes/state.db",
            [(HERMES_ID_1, "local", "/home/user/project", 1796716801.5, 1796716900.0)],
        )
        # 1) taken -> unknown
        req_taken = {
            "version": 1,
            "requestId": "taken",
            "taken": [{"kind": "hermes", "sessionId": HERMES_ID_1}],
            "entries": [{
                "entryId": "h1",
                "state": "closed",
                "kind": "hermes",
                "pid": None,
                "launchCwd": "/home/user/project",
                "agentCwd": None,
                "createdMs": 1796716800000,
                "firstSeenMs": None,
                "finishedMs": 1796716905000,
                "profile": None,
            }],
        }
        resp_taken = sessions.resolve_batch(req_taken, home=self.home, proc_root=self.proc)
        self.assertEqual(resp_taken["results"]["h1"], {"status": "unknown"})

        # 2) Two closed entries colliding on same session -> both unknown
        req_collide = {
            "version": 1,
            "requestId": "collide",
            "taken": [],
            "entries": [
                {
                    "entryId": "h1",
                    "state": "closed",
                    "kind": "hermes",
                    "pid": None,
                    "launchCwd": "/home/user/project",
                    "agentCwd": None,
                    "createdMs": 1796716800000,
                    "firstSeenMs": None,
                    "finishedMs": 1796716905000,
                    "profile": None,
                },
                {
                    "entryId": "h2",
                    "state": "closed",
                    "kind": "hermes",
                    "pid": None,
                    "launchCwd": "/home/user/project",
                    "agentCwd": None,
                    "createdMs": 1796716802000,
                    "firstSeenMs": None,
                    "finishedMs": 1796716910000,
                    "profile": None,
                },
            ],
        }
        resp_collide = sessions.resolve_batch(req_collide, home=self.home, proc_root=self.proc)
        self.assert_valid_contract_response(req_collide, resp_collide)
        self.assertEqual(resp_collide["results"]["h1"], {"status": "unknown"})
        self.assertEqual(resp_collide["results"]["h2"], {"status": "unknown"})

        # 3) Live process entry wins over closed metadata entry on same sessionId
        (self.home / ".claude/sessions/4242.json").write_text(
            json.dumps({
                "pid": 4242,
                "sessionId": UUID_1,
                "cwd": "/home/user/project",
                "startedAt": 1796716854000,
            }),
            encoding="utf-8",
        )
        proj_dir = self.home / ".claude/projects" / encode_claude_cwd("/home/user/project")
        proj_dir.mkdir(parents=True)
        (proj_dir / f"{UUID_1}.jsonl").write_text(
            json.dumps({
                "sessionId": UUID_1,
                "cwd": "/home/user/project",
                "timestamp": 1796716855000,
            }) + "\n",
            encoding="utf-8",
        )
        req_prio = {
            "version": 1,
            "requestId": "prio",
            "taken": [],
            "entries": [
                {
                    "entryId": "closed-shadow",
                    "state": "closed",
                    "kind": "claude",
                    "pid": None,
                    "launchCwd": "/home/user/project",
                    "agentCwd": None,
                    "createdMs": 1796716850000,
                    "firstSeenMs": None,
                    "finishedMs": 1796716860000,
                    "profile": None,
                },
                {
                    "entryId": "live-owner",
                    "state": "live",
                    "kind": "claude",
                    "pid": 4242,
                    "launchCwd": "/home/user/project",
                    "agentCwd": "/home/user/project",
                    "createdMs": 1796716854000,
                    "firstSeenMs": None,
                    "finishedMs": None,
                    "profile": None,
                },
            ],
        }
        resp_prio = sessions.resolve_batch(req_prio, home=self.home, proc_root=self.proc)
        self.assert_valid_contract_response(req_prio, resp_prio)
        self.assertEqual(resp_prio["results"]["live-owner"], {"status": "matched", "sessionId": UUID_1, "evidence": "process"})
        self.assertEqual(resp_prio["results"]["closed-shadow"], {"status": "unknown"})

    def test_budgets_time_files_and_bytes(self) -> None:
        (self.home / ".claude/sessions/4242.json").write_text(
            json.dumps({"pid": 4242, "sessionId": UUID_1, "cwd": "/home/user/p1", "startedAt": 1796716854000}),
            encoding="utf-8",
        )
        (self.home / ".claude/sessions/4243.json").write_text(
            json.dumps({"pid": 4243, "sessionId": UUID_2, "cwd": "/home/user/p2", "startedAt": 1796716854000}),
            encoding="utf-8",
        )
        req = {
            "version": 1,
            "requestId": "budgets",
            "taken": [],
            "entries": [
                {
                    "entryId": "e1",
                    "state": "live",
                    "kind": "claude",
                    "pid": 4242,
                    "launchCwd": "/home/user/p1",
                    "agentCwd": "/home/user/p1",
                    "createdMs": 1796716854000,
                    "firstSeenMs": None,
                    "finishedMs": None,
                    "profile": None,
                },
                {
                    "entryId": "e2",
                    "state": "live",
                    "kind": "claude",
                    "pid": 4243,
                    "launchCwd": "/home/user/p2",
                    "agentCwd": "/home/user/p2",
                    "createdMs": 1796716854000,
                    "firstSeenMs": None,
                    "finishedMs": None,
                    "profile": None,
                },
            ],
        }

        # File count budget = 1
        resp_files = sessions.resolve_batch(req, home=self.home, proc_root=self.proc, budget=sessions.Budget(max_files=1))
        self.assertEqual(resp_files["results"]["e1"]["status"], "matched")
        self.assertEqual(resp_files["results"]["e2"], {"status": "retryable"})

        # Bytes budget = 120 (e1 json is ~103 bytes, e1 + e2 exceeds 120)
        resp_bytes = sessions.resolve_batch(req, home=self.home, proc_root=self.proc, budget=sessions.Budget(max_bytes=120))
        self.assertEqual(resp_bytes["results"]["e1"]["status"], "matched")
        self.assertEqual(resp_bytes["results"]["e2"], {"status": "retryable"})

        # Time budget = 0
        resp_time = sessions.resolve_batch(req, home=self.home, proc_root=self.proc, budget=sessions.Budget(max_seconds=0.0))
        self.assertEqual(resp_time["results"]["e1"], {"status": "retryable"})
        self.assertEqual(resp_time["results"]["e2"], {"status": "retryable"})

    def test_symlinks_outside_and_forbidden_files_never_opened(self) -> None:
        # Symlinks escaping HOME or pointing to forbidden credential files
        os.symlink(str(self.outside_secret), str(self.home / ".claude/sessions/4242.json"))
        os.symlink(str(self.home / ".claude/.credentials.json"), str(self.home / ".claude/sessions/4243.json"))
        proj_dir = self.home / ".claude/projects" / encode_claude_cwd("/home/user/project")
        proj_dir.mkdir(parents=True)
        os.symlink(str(self.outside_secret), str(proj_dir / f"{UUID_1}.jsonl"))
        os.symlink(str(self.home / ".hermes/auth.json"), str(self.home / ".hermes/state.db"))
        os.symlink(str(self.home / ".hermes/.env"), str(self.home / ".gemini/antigravity-cli/history.jsonl"))

        outside_lock = self.outside / f"{UUID_3}.lock"
        outside_lock.touch()
        os.symlink(str(outside_lock), str(self.proc / "4242/fd/3"))

        # Also add valid files so we test normal reads alongside blocked symlinks
        (self.home / ".claude/sessions/9999.json").write_text(
            json.dumps({"pid": 9999, "sessionId": UUID_2, "cwd": "/home/user/valid", "startedAt": 1796716854000}),
            encoding="utf-8",
        )
        create_hermes_db(
            self.home / ".hermes/profiles/work/state.db",
            [(HERMES_ID_1, "local", "/home/user/work", 1796716801.0, None)],
        )

        opened_paths: list[str] = []
        sqlite_uris: list[tuple[str, bool]] = []
        readlink_paths: list[str] = []

        orig_builtins_open = builtins.open
        orig_io_open = io.open
        orig_path_open = Path.open
        orig_os_open = os.open
        orig_sqlite_connect = sqlite3.connect
        orig_readlink = os.readlink

        def check_opened(target: object) -> None:
            if isinstance(target, int):
                return
            real = os.path.realpath(os.fspath(target))
            opened_paths.append(real)
            self.assertNotIn(real, self.forbidden_paths, f"Forbidden file opened: {real}")
            self.assertTrue(
                real.startswith(os.path.realpath(self.home)),
                f"Opened path outside HOME: {real}",
            )

        def wrapped_builtins_open(file, *args, **kwargs):
            check_opened(file)
            return orig_builtins_open(file, *args, **kwargs)

        def wrapped_io_open(file, *args, **kwargs):
            check_opened(file)
            return orig_io_open(file, *args, **kwargs)

        def wrapped_path_open(self_path, *args, **kwargs):
            check_opened(self_path)
            return orig_path_open(self_path, *args, **kwargs)

        def wrapped_os_open(path, *args, **kwargs):
            check_opened(path)
            return orig_os_open(path, *args, **kwargs)

        def wrapped_sqlite_connect(database, *args, **kwargs):
            uri_flag = bool(kwargs.get("uri", False))
            self.assertTrue(uri_flag, "sqlite3.connect must use uri=True")
            parsed = urlparse(str(database))
            self.assertEqual(parsed.scheme, "file")
            self.assertIn("mode=ro", parsed.query)
            db_real = os.path.realpath(unquote(parsed.path))
            self.assertNotIn(db_real, self.forbidden_paths)
            self.assertEqual(os.path.basename(db_real), "state.db")
            sqlite_uris.append((db_real, uri_flag))
            return orig_sqlite_connect(database, *args, **kwargs)

        def wrapped_readlink(path, *args, **kwargs):
            readlink_paths.append(os.fspath(path))
            return orig_readlink(path, *args, **kwargs)

        req = {
            "version": 1,
            "requestId": "sec",
            "taken": [],
            "entries": [
                {
                    "entryId": "sym-claude-out",
                    "state": "live",
                    "kind": "claude",
                    "pid": 4242,
                    "launchCwd": "/home/user/project",
                    "agentCwd": "/home/user/project",
                    "createdMs": 1796716854000,
                    "firstSeenMs": None,
                    "finishedMs": None,
                    "profile": None,
                },
                {
                    "entryId": "sym-claude-cred",
                    "state": "live",
                    "kind": "claude",
                    "pid": 4243,
                    "launchCwd": "/home/user/project",
                    "agentCwd": "/home/user/project",
                    "createdMs": 1796716854000,
                    "firstSeenMs": None,
                    "finishedMs": None,
                    "profile": None,
                },
                {
                    "entryId": "sym-claude-jsonl",
                    "state": "closed",
                    "kind": "claude",
                    "pid": None,
                    "launchCwd": "/home/user/project",
                    "agentCwd": None,
                    "createdMs": 1796716850000,
                    "firstSeenMs": None,
                    "finishedMs": 1796716860000,
                    "profile": None,
                },
                {
                    "entryId": "sym-agy-lock",
                    "state": "live",
                    "kind": "antigravity",
                    "pid": 4242,
                    "launchCwd": "/home/user/project",
                    "agentCwd": "/home/user/project",
                    "createdMs": 1796716850000,
                    "firstSeenMs": None,
                    "finishedMs": None,
                    "profile": None,
                },
                {
                    "entryId": "sym-agy-hist",
                    "state": "closed",
                    "kind": "antigravity",
                    "pid": None,
                    "launchCwd": "/home/user/project",
                    "agentCwd": None,
                    "createdMs": 1796716850000,
                    "firstSeenMs": None,
                    "finishedMs": 1796716860000,
                    "profile": None,
                },
                {
                    "entryId": "sym-hermes-db",
                    "state": "live",
                    "kind": "hermes",
                    "pid": 4242,
                    "launchCwd": "/home/user/project",
                    "agentCwd": "/home/user/project",
                    "createdMs": 1796716800000,
                    "firstSeenMs": 1796716801000,
                    "finishedMs": None,
                    "profile": None,
                },
                {
                    "entryId": "ok-claude",
                    "state": "live",
                    "kind": "claude",
                    "pid": 9999,
                    "launchCwd": "/home/user/valid",
                    "agentCwd": "/home/user/valid",
                    "createdMs": 1796716854000,
                    "firstSeenMs": None,
                    "finishedMs": None,
                    "profile": None,
                },
                {
                    "entryId": "ok-hermes-work",
                    "state": "live",
                    "kind": "hermes",
                    "pid": 8888,
                    "launchCwd": "/home/user/work",
                    "agentCwd": "/home/user/work",
                    "createdMs": 1796716800000,
                    "firstSeenMs": 1796716801000,
                    "finishedMs": None,
                    "profile": "work",
                },
            ],
        }

        with (
            mock.patch.object(builtins, "open", side_effect=wrapped_builtins_open),
            mock.patch.object(io, "open", side_effect=wrapped_io_open),
            mock.patch.object(Path, "open", new=wrapped_path_open),
            mock.patch.object(os, "open", side_effect=wrapped_os_open),
            mock.patch.object(sqlite3, "connect", side_effect=wrapped_sqlite_connect),
            mock.patch.object(os, "readlink", side_effect=wrapped_readlink),
        ):
            resp = sessions.resolve_batch(req, home=self.home, proc_root=self.proc, platform="linux")

        self.assert_valid_contract_response(req, resp)
        for bad_id in (
            "sym-claude-out",
            "sym-claude-cred",
            "sym-claude-jsonl",
            "sym-agy-lock",
            "sym-agy-hist",
            "sym-hermes-db",
        ):
            self.assertEqual(resp["results"][bad_id], {"status": "unknown"}, bad_id)
        self.assertEqual(resp["results"]["ok-claude"], {"status": "matched", "sessionId": UUID_2, "evidence": "process"})
        self.assertEqual(resp["results"]["ok-hermes-work"], {"status": "matched", "sessionId": HERMES_ID_1, "evidence": "metadata"})
        self.assertGreaterEqual(len(opened_paths), 1)
        self.assertEqual(len(sqlite_uris), 1)
        self.assertGreaterEqual(len(readlink_paths), 1)
        for rp in readlink_paths:
            self.assertNotIn(os.path.basename(rp), ("environ", "cmdline"))

    def test_h2_process_ignores_taken_and_closed_window_and_hermes_sticky_profile(self) -> None:
        # 1) taken restricts metadata only; process evidence still matches even when sessionId is in taken.
        (self.home / ".claude/sessions/4242.json").write_text(
            json.dumps({"pid": 4242, "sessionId": UUID_1, "cwd": "/home/user/project", "startedAt": 1796716854000}),
            encoding="utf-8",
        )
        req_proc = {
            "version": 1,
            "requestId": "proc-taken",
            "taken": [{"kind": "claude", "sessionId": UUID_1}],
            "entries": [{
                "entryId": "live-resumed",
                "state": "live",
                "kind": "claude",
                "pid": 4242,
                "launchCwd": "/home/user/project",
                "agentCwd": "/home/user/project",
                "createdMs": 1796716854000,
                "firstSeenMs": 1796716855000,
                "finishedMs": None,
                "profile": None,
            }],
        }
        resp_proc = sessions.resolve_batch(req_proc, home=self.home, proc_root=self.proc)
        self.assertEqual(resp_proc["results"]["live-resumed"], {"status": "matched", "sessionId": UUID_1, "evidence": "process"})

        # 2) Closed heuristic window starts at firstSeenMs (ignores older sessions since createdMs) and caps at 12h.
        proj_dir = self.home / ".claude/projects" / encode_claude_cwd("/home/user/project")
        proj_dir.mkdir(parents=True, exist_ok=True)
        (proj_dir / f"{UUID_2}.jsonl").write_text(
            json.dumps({"sessionId": UUID_2, "cwd": "/home/user/project", "timestamp": 1796716800000}) + "\n",
            encoding="utf-8",
        )
        (proj_dir / f"{UUID_3}.jsonl").write_text(
            json.dumps({"sessionId": UUID_3, "cwd": "/home/user/project", "timestamp": 1796720001000}) + "\n",
            encoding="utf-8",
        )
        req_win = {
            "version": 1,
            "requestId": "closed-win",
            "taken": [],
            "entries": [
                {
                    "entryId": "gen2-within-12h",
                    "state": "closed",
                    "kind": "claude",
                    "pid": None,
                    "launchCwd": "/home/user/project",
                    "agentCwd": None,
                    "createdMs": 1796716790000,
                    "firstSeenMs": 1796720000000,
                    "finishedMs": 1796721000000,
                    "profile": None,
                },
                {
                    "entryId": "over-12h",
                    "state": "closed",
                    "kind": "claude",
                    "pid": None,
                    "launchCwd": "/home/user/project",
                    "agentCwd": None,
                    "createdMs": 1796716790000,
                    "firstSeenMs": 1796720000000,
                    "finishedMs": 1796720000000 + (12 * 3600 + 1) * 1000,
                    "profile": None,
                },
            ],
        }
        resp_win = sessions.resolve_batch(req_win, home=self.home, proc_root=self.proc)
        self.assertEqual(resp_win["results"]["gen2-within-12h"], {"status": "matched", "sessionId": UUID_3, "evidence": "metadata"})
        self.assertEqual(resp_win["results"]["over-12h"], {"status": "unknown"})

        # 3) Hermes closed rejects ended_at IS NULL; sticky active_profile -> unsupported when profile is None.
        create_hermes_db(
            self.home / ".hermes/state.db",
            [(HERMES_ID_1, "local", "/home/user/project", 1796716801.0, None)],
        )
        req_hermes = {
            "version": 1,
            "requestId": "hermes-closed-null",
            "taken": [],
            "entries": [{
                "entryId": "h-closed-null-end",
                "state": "closed",
                "kind": "hermes",
                "pid": None,
                "launchCwd": "/home/user/project",
                "agentCwd": None,
                "createdMs": 1796716800000,
                "firstSeenMs": 1796716801000,
                "finishedMs": 1796716900000,
                "profile": None,
            }],
        }
        resp_h1 = sessions.resolve_batch(req_hermes, home=self.home, proc_root=self.proc)
        self.assertEqual(resp_h1["results"]["h-closed-null-end"], {"status": "unknown"})

        (self.home / ".hermes/active_profile").write_text("work\n", encoding="utf-8")
        resp_h2 = sessions.resolve_batch(req_hermes, home=self.home, proc_root=self.proc)
        self.assertEqual(resp_h2["results"]["h-closed-null-end"], {"status": "unsupported"})

    def test_hermes_started_before_observation_and_proc_starttime(self) -> None:
        clk = os.sysconf("SC_CLK_TCK")
        btime_s = 1796116165
        created_ms = 1796718467534
        late_seen_ms = 1796814063131  # +26.5h after terminal creation

        (self.proc / "stat").write_text(f"cpu  0 0 0 0\nbtime {btime_s}\n", encoding="utf-8")

        def write_pid_stat(pid: int, start_ms: int, comm: str = "hermes") -> None:
            pdir = self.proc / str(pid)
            pdir.mkdir(parents=True, exist_ok=True)
            ticks = int(((start_ms / 1000.0) - btime_s) * clk)
            after_fields = ["S"] + ["0"] * 18 + [str(ticks), "100"]
            (pdir / "stat").write_text(f"{pid} ({comm}) " + " ".join(after_fields) + "\n", encoding="utf-8")
            for forbidden in ("environ", "cmdline"):
                f = pdir / forbidden
                f.write_bytes(b"SECRET=1\x00")
                self.forbidden_paths.add(os.path.realpath(f))

        # Case 1: Live Hermes already running at createdMs (+1.3s), first observed 26.5h later.
        # Case 2: User sat in bash from createdMs, started Hermes 3h before first observation.
        # Case 3: Ambiguous two matching Hermes sessions in same cwd -> unknown.
        # Case 4: Non-Linux fallback with firstSeenMs=None anchors at createdMs -> matched.
        # Case 5: Malicious /proc/<pid>/stat symlink -> never opened, falls back cleanly.
        t_hermes_3h_ago = late_seen_ms - 3 * 3600 * 1000
        write_pid_stat(6001, created_ms - 1900, comm="hermes")
        write_pid_stat(6002, t_hermes_3h_ago, comm="hermes (cli)")
        write_pid_stat(6003, created_ms, comm="hermes")
        (self.proc / "6004").mkdir(parents=True, exist_ok=True)
        os.symlink(str(self.home / ".hermes/.env"), str(self.proc / "6004/stat"))
        # Stale PID older than createdMs - HERMES_WINDOW_MS must be ignored.
        write_pid_stat(6005, created_ms - 3600 * 1000, comm="hermes")

        create_hermes_db(
            self.home / ".hermes/state.db",
            [
                (HERMES_ID_1, "local", "/home/user/tg-mon", (created_ms + 1309) / 1000.0, None),
                (HERMES_ID_2, "local", "/home/user/late-shell", (t_hermes_3h_ago + 1500) / 1000.0, None),
                ("local-" + ("c3" * 32), "local", "/home/user/ambig", (created_ms + 1000) / 1000.0, None),
                ("local-" + ("d4" * 32), "local", "/home/user/ambig", (created_ms + 2000) / 1000.0, None),
                (HERMES_ID_OLD, "local", "/home/user/old-mac", (created_ms + 1200) / 1000.0, None),
            ],
        )

        orig_open = builtins.open
        opened_names: list[str] = []

        def guard_open(file, *args, **kwargs):
            if not isinstance(file, int):
                real = os.path.realpath(os.fspath(file))
                self.assertNotIn(real, self.forbidden_paths, f"Forbidden file opened: {real}")
                opened_names.append(os.path.basename(real))
            return orig_open(file, *args, **kwargs)

        req = {
            "version": 1,
            "requestId": "hermes-preexisting",
            "taken": [],
            "entries": [
                {
                    "entryId": "preexisting-live-late-seen",
                    "state": "live",
                    "kind": "hermes",
                    "pid": 6001,
                    "launchCwd": "/home/user/tg-mon",
                    "agentCwd": "/home/user/tg-mon",
                    "createdMs": created_ms,
                    "firstSeenMs": late_seen_ms,
                    "finishedMs": None,
                    "profile": None,
                },
                {
                    "entryId": "preexisting-shell-then-hermes",
                    "state": "live",
                    "kind": "hermes",
                    "pid": 6002,
                    "launchCwd": "/home/user/late-shell",
                    "agentCwd": "/home/user/late-shell",
                    "createdMs": created_ms,
                    "firstSeenMs": late_seen_ms,
                    "finishedMs": None,
                    "profile": None,
                },
                {
                    "entryId": "ambiguous-two-candidates",
                    "state": "live",
                    "kind": "hermes",
                    "pid": 6003,
                    "launchCwd": "/home/user/ambig",
                    "agentCwd": "/home/user/ambig",
                    "createdMs": created_ms,
                    "firstSeenMs": late_seen_ms,
                    "finishedMs": None,
                    "profile": None,
                },
                {
                    "entryId": "symlink-stat-fallback",
                    "state": "live",
                    "kind": "hermes",
                    "pid": 6004,
                    "launchCwd": "/home/user/old-mac",
                    "agentCwd": "/home/user/old-mac",
                    "createdMs": created_ms,
                    "firstSeenMs": None,
                    "finishedMs": None,
                    "profile": None,
                },
                {
                    "entryId": "stale-pid-ignored-uses-firstSeen",
                    "state": "live",
                    "kind": "hermes",
                    "pid": 6005,
                    "launchCwd": "/home/user/tg-mon",
                    "agentCwd": "/home/user/tg-mon",
                    "createdMs": created_ms,
                    "firstSeenMs": late_seen_ms,
                    "finishedMs": None,
                    "profile": None,
                },
            ],
        }
        with mock.patch.object(builtins, "open", side_effect=guard_open):
            resp = sessions.resolve_batch(req, home=self.home, proc_root=self.proc, platform="linux")
        self.assert_valid_contract_response(req, resp)
        self.assertEqual(resp["results"]["preexisting-live-late-seen"], {"status": "matched", "sessionId": HERMES_ID_1, "evidence": "metadata"})
        self.assertEqual(resp["results"]["preexisting-shell-then-hermes"], {"status": "matched", "sessionId": HERMES_ID_2, "evidence": "metadata"})
        self.assertEqual(resp["results"]["ambiguous-two-candidates"], {"status": "unknown"})
        self.assertEqual(resp["results"]["symlink-stat-fallback"], {"status": "matched", "sessionId": HERMES_ID_OLD, "evidence": "metadata"})
        self.assertEqual(resp["results"]["stale-pid-ignored-uses-firstSeen"], {"status": "unknown"})
        self.assertNotIn("environ", opened_names)
        self.assertNotIn("cmdline", opened_names)

        # Non-Linux fallback uses createdMs when firstSeenMs is None.
        req_darwin = {
            "version": 1,
            "requestId": "hermes-darwin",
            "taken": [],
            "entries": [{
                "entryId": "preexisting-darwin",
                "state": "live",
                "kind": "hermes",
                "pid": 6001,
                "launchCwd": "/home/user/tg-mon",
                "agentCwd": "/home/user/tg-mon",
                "createdMs": created_ms,
                "firstSeenMs": None,
                "finishedMs": None,
                "profile": None,
            }],
        }
        resp_darwin = sessions.resolve_batch(req_darwin, home=self.home, proc_root=self.proc, platform="darwin")
        self.assertEqual(resp_darwin["results"]["preexisting-darwin"], {"status": "matched", "sessionId": HERMES_ID_1, "evidence": "metadata"})


if __name__ == "__main__":
    unittest.main(verbosity=2)
