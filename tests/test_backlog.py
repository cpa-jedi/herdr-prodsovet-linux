"""Tests for mods/prodsovet/team/backlog.py."""
import contextlib
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "mods/prodsovet/team/backlog.py"
spec = importlib.util.spec_from_file_location("backlog_tool", SCRIPT)
backlog = importlib.util.module_from_spec(spec)
spec.loader.exec_module(backlog)


def hc_payload(cwd, space="space-a"):
    return {"cwd": str(cwd), "labels": {"herdr.space": space}}


def run_main(args, env, hc_data):
    def fake_run(cmd, **kwargs):
        if cmd[0] == "hc":
            if isinstance(hc_data, tuple):
                code, stdout = hc_data
                return subprocess.CompletedProcess(cmd, code, stdout=stdout, stderr="hc failed")
            return subprocess.CompletedProcess(cmd, 0, stdout=json.dumps(hc_data), stderr="")
        return subprocess.run(cmd, **kwargs)

    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        rc = backlog.main(args, env=env, run=fake_run)
    return rc, out.getvalue(), err.getvalue()


def write_backlogs_file(app_home, spaces):
    path = Path(app_home) / "data" / "prodsovet" / "backlogs.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"version": 1, "spaces": spaces}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return path


class BacklogToolTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        base = Path(self.tmp.name)
        self.project = base / "project"
        self.project.mkdir()
        self.app_home = base / "app-home"
        self.env = {"HC_TERMINAL_ID": "t1", "HERDR_APP_HOME": str(self.app_home)}

    def tearDown(self):
        self.tmp.cleanup()

    def backlogs_path(self):
        return self.app_home / "data" / "prodsovet" / "backlogs.json"

    def test_requires_terminal_id(self):
        rc, _out, err = run_main(["list"], {"HERDR_APP_HOME": str(self.app_home)}, hc_payload(self.project))
        self.assertEqual(rc, 1)
        self.assertIn("HC_TERMINAL_ID", err)

        env = os.environ.copy()
        env.pop("HC_TERMINAL_ID", None)
        env["HERDR_APP_HOME"] = str(self.app_home)
        res = subprocess.run(
            [sys.executable, "-I", "-B", str(SCRIPT), "list"],
            capture_output=True,
            text=True,
            env=env,
            check=False,
        )
        self.assertEqual(res.returncode, 1)
        self.assertIn("HC_TERMINAL_ID", res.stderr)

    def test_list_and_current_default_main(self):
        (self.project / "BACKLOG.local.md").write_text("## Новые\n-[ ] main\n", encoding="utf-8")
        (self.project / "BACKLOG.site.local.md").write_text("## Новые\n-[ ] site\n", encoding="utf-8")
        payload = hc_payload(self.project)

        rc, out, err = run_main(["list"], self.env, payload)
        self.assertEqual(rc, 0)
        self.assertEqual(err, "")
        self.assertEqual(
            out.splitlines(),
            ["* local  BACKLOG.local.md", "  site  BACKLOG.site.local.md"],
        )

        rc, out, err = run_main(["current"], self.env, payload)
        self.assertEqual(rc, 0)
        self.assertEqual(out.strip(), str(self.project / "BACKLOG.local.md"))
        self.assertEqual(err, "")
        self.assertFalse(self.backlogs_path().exists())

    def test_use_site_per_space_reset_and_atomic_write(self):
        (self.project / "BACKLOG.local.md").write_text("## Новые\n-[ ] main\n", encoding="utf-8")
        (self.project / "BACKLOG.site.local.md").write_text("## Новые\n-[ ] site\n", encoding="utf-8")
        payload_a = hc_payload(self.project, "space-a")
        payload_b = hc_payload(self.project, "space-b")

        rc, out, err = run_main(["use", "site"], self.env, payload_a)
        self.assertEqual(rc, 0)
        self.assertEqual(err, "")
        self.assertIn("site", out)
        data = json.loads(self.backlogs_path().read_text(encoding="utf-8"))
        self.assertEqual(data, {"version": 1, "spaces": {"space-a": "site"}})
        self.assertEqual(
            sorted(path.name for path in self.backlogs_path().parent.iterdir()),
            ["backlogs.json", "backlogs.json.lock"],
        )

        rc, out, _err = run_main(["current"], self.env, payload_a)
        self.assertEqual(rc, 0)
        self.assertEqual(out.strip(), str(self.project / "BACKLOG.site.local.md"))
        rc, out, _err = run_main(["list"], self.env, payload_a)
        self.assertEqual(rc, 0)
        self.assertEqual(
            out.splitlines(),
            ["  local  BACKLOG.local.md", "* site  BACKLOG.site.local.md"],
        )

        # Another tab in the same folder keeps the main list.
        rc, out, _err = run_main(["current"], self.env, payload_b)
        self.assertEqual(rc, 0)
        self.assertEqual(out.strip(), str(self.project / "BACKLOG.local.md"))

        rc, _out, _err = run_main(["use", "main"], self.env, payload_a)
        self.assertEqual(rc, 0)
        self.assertEqual(json.loads(self.backlogs_path().read_text(encoding="utf-8"))["spaces"], {})

        rc, _out, _err = run_main(["use", "site"], self.env, payload_a)
        self.assertEqual(rc, 0)
        rc, _out, _err = run_main(["use", "local"], self.env, payload_a)
        self.assertEqual(rc, 0)
        self.assertEqual(json.loads(self.backlogs_path().read_text(encoding="utf-8"))["spaces"], {})

        # Other spaces survive a write; invalid stored names are dropped.
        write_backlogs_file(self.app_home, {"space-b": "site", "space-c": "../x"})
        rc, _out, _err = run_main(["use", "site"], self.env, payload_a)
        self.assertEqual(rc, 0)
        data = json.loads(self.backlogs_path().read_text(encoding="utf-8"))
        self.assertEqual(data, {"version": 1, "spaces": {"space-a": "site", "space-b": "site"}})
        self.assertEqual(
            sorted(path.name for path in self.backlogs_path().parent.iterdir()),
            ["backlogs.json", "backlogs.json.lock"],
        )

    def test_rejects_invalid_names_and_missing_files(self):
        (self.project / "BACKLOG.site.local.md").write_text("## Новые\n-[ ] site\n", encoding="utf-8")
        (self.project / "BACKLOG.local.local.md").write_text("## Новые\n-[ ] bad local\n", encoding="utf-8")
        (self.project / "BACKLOG.Site.local.md").write_text("## Новые\n-[ ] bad upper\n", encoding="utf-8")
        payload = hc_payload(self.project)

        rc, out, _err = run_main(["list"], self.env, payload)
        self.assertEqual(rc, 0)
        self.assertEqual(out.splitlines(), ["  site  BACKLOG.site.local.md"])

        # ../x, a/b, Site, local (main is missing here) and missing files all fail with code 1.
        for name in ("../x", "a/b", "Site", "local", "missing", "x" * 33, ""):
            rc, _out, err = run_main(["use", name], self.env, payload)
            self.assertEqual(rc, 1, name)
            self.assertTrue(err.strip(), name)
        self.assertFalse(self.backlogs_path().exists())

        # With the main file present, main/local reset works; a valid custom name still needs its file.
        (self.project / "BACKLOG.local.md").write_text("## Новые\n-[ ] main\n", encoding="utf-8")
        rc, _out, _err = run_main(["use", "local"], self.env, payload)
        self.assertEqual(rc, 0)
        rc, _out, _err = run_main(["use", "main"], self.env, payload)
        self.assertEqual(rc, 0)
        rc, _out, err = run_main(["use", "other"], self.env, payload)
        self.assertEqual(rc, 1)
        self.assertIn("не найден", err)

        # Invalid values already stored in backlogs.json are ignored (main).
        write_backlogs_file(self.app_home, {"space-a": "../x"})
        rc, out, err = run_main(["current"], self.env, payload)
        self.assertEqual(rc, 0)
        self.assertEqual(out.strip(), str(self.project / "BACKLOG.local.md"))
        self.assertEqual(err, "")
        write_backlogs_file(self.app_home, {"space-a": "local"})
        rc, out, _err = run_main(["current"], self.env, payload)
        self.assertEqual(rc, 0)
        self.assertEqual(out.strip(), str(self.project / "BACKLOG.local.md"))

    def test_current_missing_selected_warns_and_falls_back(self):
        (self.project / "BACKLOG.local.md").write_text("## Новые\n-[ ] main\n", encoding="utf-8")
        site = self.project / "BACKLOG.site.local.md"
        site.write_text("## Новые\n-[ ] site\n", encoding="utf-8")
        payload = hc_payload(self.project)

        rc, _out, _err = run_main(["use", "site"], self.env, payload)
        self.assertEqual(rc, 0)
        site.unlink()
        rc, out, err = run_main(["current"], self.env, payload)
        self.assertEqual(rc, 0)
        self.assertEqual(out.strip(), str(self.project / "BACKLOG.local.md"))
        self.assertIn("Список site не найден, показан основной", err)

        self.backlogs_path().write_text("{broken", encoding="utf-8")
        rc, out, err = run_main(["current"], self.env, payload)
        self.assertEqual(rc, 0)
        self.assertEqual(out.strip(), str(self.project / "BACKLOG.local.md"))
        self.assertEqual(err, "")

        # Selected custom missing and main missing too: still prints main path and warns.
        write_backlogs_file(self.app_home, {"space-a": "site"})
        (self.project / "BACKLOG.local.md").unlink()
        rc, out, err = run_main(["current"], self.env, payload)
        self.assertEqual(rc, 0)
        self.assertEqual(out.strip(), str(self.project / "BACKLOG.local.md"))
        self.assertIn("Список site не найден, показан основной", err)

    def test_worktree_uses_main_checkout(self):
        def git(cwd, *args):
            res = subprocess.run(["git", "-C", str(cwd), *args], capture_output=True, text=True, check=False)
            self.assertEqual(res.returncode, 0, res.stderr)
            return res.stdout.strip()

        git(self.project, "init", "-b", "main")
        git(self.project, "config", "user.email", "dev@example.com")
        git(self.project, "config", "user.name", "Dev")
        (self.project / "a.txt").write_text("hi\n", encoding="utf-8")
        git(self.project, "add", "a.txt")
        git(self.project, "commit", "-m", "init")
        (self.project / "BACKLOG.local.md").write_text("## Новые\n-[ ] main\n", encoding="utf-8")
        (self.project / "BACKLOG.site.local.md").write_text("## Новые\n-[ ] site\n", encoding="utf-8")
        worktree = Path(self.tmp.name) / "wt"
        git(self.project, "worktree", "add", "-b", "feat", str(worktree))

        payload = hc_payload(worktree, "space-wt")
        rc, out, err = run_main(["list"], self.env, payload)
        self.assertEqual(rc, 0)
        self.assertEqual(err, "")
        self.assertEqual(
            out.splitlines(),
            ["* local  BACKLOG.local.md", "  site  BACKLOG.site.local.md"],
        )
        rc, out, _err = run_main(["current"], self.env, payload)
        self.assertEqual(out.strip(), str(self.project / "BACKLOG.local.md"))

        rc, _out, _err = run_main(["use", "site"], self.env, payload)
        self.assertEqual(rc, 0)
        rc, out, _err = run_main(["current"], self.env, payload)
        self.assertEqual(out.strip(), str(self.project / "BACKLOG.site.local.md"))
        self.assertFalse((worktree / "BACKLOG.local.md").exists())
        self.assertFalse((worktree / "BACKLOG.site.local.md").exists())
        data = json.loads(self.backlogs_path().read_text(encoding="utf-8"))
        self.assertEqual(data["spaces"], {"space-wt": "site"})

    def test_non_git_folder_missing_labels_and_usage(self):
        (self.project / "BACKLOG.local.md").write_text("## Новые\n-[ ] main\n", encoding="utf-8")
        payload = hc_payload(self.project)

        rc, out, err = run_main(["list"], self.env, payload)
        self.assertEqual(rc, 0)
        self.assertEqual(err, "")
        self.assertEqual(out.splitlines(), ["* local  BACKLOG.local.md"])
        rc, out, _err = run_main(["current"], self.env, payload)
        self.assertEqual(out.strip(), str(self.project / "BACKLOG.local.md"))

        rc, _out, err = run_main(["list"], self.env, {"cwd": str(self.project), "labels": {}})
        self.assertEqual(rc, 1)
        self.assertIn("herdr.space", err)

        rc, _out, err = run_main(["list"], self.env, {"labels": {"herdr.space": "space-a"}})
        self.assertEqual(rc, 1)
        self.assertIn("cwd", err)

        rc, _out, err = run_main(["list"], self.env, (1, ""))
        self.assertEqual(rc, 1)
        self.assertIn("hc get", err)

        rc, _out, err = run_main(["use"], self.env, payload)
        self.assertEqual(rc, 1)
        self.assertIn("Использование", err)
        rc, _out, err = run_main(["wat"], self.env, payload)
        self.assertEqual(rc, 1)
        self.assertIn("Использование", err)


    def test_lists_only_regular_files_with_exact_names_and_reserved_main(self):
        main_file = self.project / "BACKLOG.local.md"
        site_file = self.project / "BACKLOG.site.local.md"
        main_file.write_text("## Новые\n-[ ] main\n", encoding="utf-8")
        site_file.write_text("## Новые\n-[ ] site\n", encoding="utf-8")
        (self.project / "BACKLOG.main.local.md").write_text("## Новые\n-[ ] reserved main\n", encoding="utf-8")
        (self.project / "BACKLOG.local.local.md").write_text("## Новые\n-[ ] reserved local\n", encoding="utf-8")
        (self.project / "BACKLOG.dir.local.md").mkdir()
        link_file = self.project / "BACKLOG.link.local.md"
        has_link = False
        try:
            link_file.symlink_to(site_file)
            has_link = True
        except (OSError, NotImplementedError):
            pass
        fifo_file = self.project / "BACKLOG.pipe.local.md"
        if hasattr(os, "mkfifo"):
            try:
                os.mkfifo(fifo_file)
            except OSError:
                pass
        if os.name != "nt":
            (self.project / " BACKLOG.space.local.md").write_text("## Новые\n-[ ] spaced\n", encoding="utf-8")
        payload = hc_payload(self.project)

        rc, out, err = run_main(["list"], self.env, payload)
        self.assertEqual(rc, 0)
        self.assertEqual(err, "")
        self.assertEqual(
            out.splitlines(),
            ["* local  BACKLOG.local.md", "  site  BACKLOG.site.local.md"],
        )

        for name in ("dir", "link", "pipe"):
            rc, _out, err = run_main(["use", name], self.env, payload)
            self.assertEqual(rc, 1, name)
            self.assertTrue(err.strip(), name)
        if has_link:
            write_backlogs_file(self.app_home, {"space-a": "link"})
            rc, out, err = run_main(["current"], self.env, payload)
            self.assertEqual(rc, 0)
            self.assertEqual(out.strip(), str(main_file))
            self.assertIn("Список link не найден, показан основной", err)

        rc, _out, _err = run_main(["use", "main"], self.env, payload)
        self.assertEqual(rc, 0)
        rc, out, _err = run_main(["current"], self.env, payload)
        self.assertEqual(out.strip(), str(main_file))
        self.assertEqual(json.loads(self.backlogs_path().read_text(encoding="utf-8"))["spaces"], {})

    def test_single_custom_list_without_main_is_listed_and_usable(self):
        (self.project / "BACKLOG.site.local.md").write_text("## Новые\n-[ ] site\n", encoding="utf-8")
        payload = hc_payload(self.project)
        rc, out, err = run_main(["list"], self.env, payload)
        self.assertEqual(rc, 0)
        self.assertEqual(err, "")
        self.assertEqual(out.splitlines(), ["  site  BACKLOG.site.local.md"])
        rc, _out, _err = run_main(["use", "site"], self.env, payload)
        self.assertEqual(rc, 0)
        rc, out, _err = run_main(["current"], self.env, payload)
        self.assertEqual(out.strip(), str(self.project / "BACKLOG.site.local.md"))

    def test_invalid_utf8_backlogs_is_corrupt_and_use_repairs_it(self):
        (self.project / "BACKLOG.local.md").write_text("## Новые\n-[ ] main\n", encoding="utf-8")
        (self.project / "BACKLOG.site.local.md").write_text("## Новые\n-[ ] site\n", encoding="utf-8")
        self.backlogs_path().parent.mkdir(parents=True, exist_ok=True)
        self.backlogs_path().write_bytes(b"\xff")
        payload = hc_payload(self.project)

        rc, out, err = run_main(["current"], self.env, payload)
        self.assertEqual(rc, 0)
        self.assertEqual(out.strip(), str(self.project / "BACKLOG.local.md"))
        self.assertEqual(err, "")

        rc, _out, _err = run_main(["use", "site"], self.env, payload)
        self.assertEqual(rc, 0)
        data = json.loads(self.backlogs_path().read_text(encoding="utf-8"))
        self.assertEqual(data, {"version": 1, "spaces": {"space-a": "site"}})
        rc, out, _err = run_main(["current"], self.env, payload)
        self.assertEqual(out.strip(), str(self.project / "BACKLOG.site.local.md"))

    @unittest.skipIf(getattr(backlog, "fcntl", None) is None, "fcntl unavailable")
    def test_two_concurrent_writers_preserve_all_spaces(self):
        (self.project / "BACKLOG.local.md").write_text("## Новые\n-[ ] main\n", encoding="utf-8")
        (self.project / "BACKLOG.site.local.md").write_text("## Новые\n-[ ] site\n", encoding="utf-8")
        write_backlogs_file(self.app_home, {"other": "site"})

        barrier = threading.Barrier(2)

        def worker(space):
            env = {"HC_TERMINAL_ID": "t-" + space, "HERDR_APP_HOME": str(self.app_home)}
            barrier.wait()
            backlog.write_selection(space, "site", env=env)

        original_replace = backlog.os.replace

        def slow_replace(src, dst):
            time.sleep(0.1)
            return original_replace(src, dst)

        with patch.object(backlog.os, "replace", side_effect=slow_replace):
            threads = [threading.Thread(target=worker, args=(space,)) for space in ("a", "b")]
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join()

        data = json.loads(self.backlogs_path().read_text(encoding="utf-8"))
        self.assertEqual(data["spaces"], {"other": "site", "a": "site", "b": "site"})

    def test_write_retries_after_change_between_reads(self):
        (self.project / "BACKLOG.local.md").write_text("## Новые\n-[ ] main\n", encoding="utf-8")
        (self.project / "BACKLOG.site.local.md").write_text("## Новые\n-[ ] site\n", encoding="utf-8")
        write_backlogs_file(self.app_home, {"other": "site"})
        original_read_raw = backlog.read_raw
        calls = {"n": 0}

        def hooked(path):
            if path == self.backlogs_path():
                calls["n"] += 1
                if calls["n"] == 2:
                    write_backlogs_file(self.app_home, {"other": "site", "ext": "site"})
            return original_read_raw(path)

        with patch.object(backlog, "read_raw", side_effect=hooked):
            backlog.write_selection("a", "site", env=self.env)
        data = json.loads(self.backlogs_path().read_text(encoding="utf-8"))
        self.assertEqual(data["spaces"], {"other": "site", "ext": "site", "a": "site"})
        self.assertGreaterEqual(calls["n"], 4)

    def test_write_rechecks_after_temp_fsync(self):
        (self.project / "BACKLOG.local.md").write_text("## Новые\n-[ ] main\n", encoding="utf-8")
        (self.project / "BACKLOG.site.local.md").write_text("## Новые\n-[ ] site\n", encoding="utf-8")
        write_backlogs_file(self.app_home, {"other": "site"})
        original_write_temp = backlog._write_temp
        calls = {"n": 0}

        def hooked(path, data):
            tmp = original_write_temp(path, data)
            calls["n"] += 1
            if calls["n"] == 1:
                write_backlogs_file(self.app_home, {"other": "site", "ext": "site"})
            return tmp

        with patch.object(backlog, "_write_temp", side_effect=hooked):
            backlog.write_selection("a", "site", env=self.env)
        data = json.loads(self.backlogs_path().read_text(encoding="utf-8"))
        self.assertEqual(data["spaces"], {"other": "site", "ext": "site", "a": "site"})
        self.assertGreaterEqual(calls["n"], 2)
        self.assertEqual(
            sorted(path.name for path in self.backlogs_path().parent.iterdir()),
            ["backlogs.json", "backlogs.json.lock"],
        )

    def test_separate_git_dir_outside_checkout_uses_current_worktree(self):
        def git(cwd, *args):
            res = subprocess.run(["git", "-C", str(cwd), *args], capture_output=True, text=True, check=False)
            self.assertEqual(res.returncode, 0, res.stderr)
            return res.stdout.strip()

        base = Path(self.tmp.name)
        main = base / "projects" / "checkout"
        metadata = base / "gitdata" / "separate"
        worktree = base / "worktrees" / "linked"
        for folder in (main.parent, metadata.parent, worktree.parent):
            folder.mkdir(parents=True, exist_ok=True)
        subprocess.run(
            ["git", "init", "-b", "main", "--separate-git-dir", str(metadata), str(main)],
            capture_output=True,
            text=True,
            check=True,
        )
        git(main, "config", "user.email", "dev@example.com")
        git(main, "config", "user.name", "Dev")
        (main / "a.txt").write_text("hi\n", encoding="utf-8")
        git(main, "add", "a.txt")
        git(main, "commit", "-m", "init")
        git(main, "worktree", "add", "-b", "feature", str(worktree))

        (main / "BACKLOG.local.md").write_text("## Новые\n-[ ] main task\n", encoding="utf-8")
        (metadata / "BACKLOG.local.md").write_text("## Новые\n-[ ] metadata task\n", encoding="utf-8")
        (worktree / "BACKLOG.local.md").write_text("## Новые\n-[ ] wt main task\n", encoding="utf-8")
        (worktree / "BACKLOG.site.local.md").write_text("## Новые\n-[ ] wt site task\n", encoding="utf-8")

        payload = hc_payload(worktree, "space-wt")
        rc, out, err = run_main(["list"], self.env, payload)
        self.assertEqual(rc, 0, err)
        self.assertEqual(
            out.splitlines(),
            ["* local  BACKLOG.local.md", "  site  BACKLOG.site.local.md"],
        )
        rc, out, _err = run_main(["current"], self.env, payload)
        self.assertEqual(out.strip(), str(worktree / "BACKLOG.local.md"))
        rc, _out, _err = run_main(["use", "site"], self.env, payload)
        self.assertEqual(rc, 0)
        rc, out, _err = run_main(["current"], self.env, payload)
        self.assertEqual(out.strip(), str(worktree / "BACKLOG.site.local.md"))

    def test_worktree_list_error_does_not_guess_root(self):
        calls = []

        def fake_run(cmd, **kwargs):
            calls.append(cmd)
            if cmd[0] == "hc":
                return subprocess.CompletedProcess(cmd, 0, stdout=json.dumps(hc_payload(self.project)), stderr="")
            if "rev-parse" in cmd and "--git-common-dir" in cmd:
                return subprocess.CompletedProcess(cmd, 0, stdout="/meta\n", stderr="")
            if "worktree" in cmd:
                return subprocess.CompletedProcess(cmd, 1, stdout="", stderr="fatal: worktree list failed")
            raise AssertionError("must not guess with another git command: %r" % (cmd,))

        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            rc = backlog.main(["list"], env=self.env, run=fake_run)
        self.assertEqual(rc, 1)
        self.assertIn("worktree", err.getvalue())
        self.assertFalse(any("--show-toplevel" in cmd for cmd in calls))


if __name__ == "__main__":
    unittest.main()
