"""AFK Mode: what team/afk.py allows. Only temporary local repositories; nothing leaves the disk."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
import unittest

ROOT = Path(__file__).resolve().parents[1]
ENV = {**{k: v for k, v in os.environ.items() if not k.startswith("GIT_")},
       "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.invalid",
       "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.invalid",
       "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_SYSTEM": os.devnull}
HOUR = 3_600_000


def git(cwd, *args):
    return subprocess.run(["git", *args], cwd=cwd, env=ENV, check=True, capture_output=True, text=True).stdout.strip()


class AfkTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        base = Path(os.path.realpath(tmp.name))
        # The script reads the state next to its own installation.
        self.script = base / "app/mods/prodsovet/team/afk.py"
        self.script.parent.mkdir(parents=True)
        shutil.copy(ROOT / "mods/prodsovet/team/afk.py", self.script)
        self.state = base / "app/data/prodsovet/afk.json"
        self.state.parent.mkdir(parents=True)
        self.repo, self.remote = base / "work", base / "remote.git"
        git(base, "init", "-q", "--bare", str(self.remote))
        git(base, "init", "-q", "-b", "trunk", str(self.repo))
        git(self.repo, "commit", "-q", "--allow-empty", "-m", "one")
        git(self.repo, "remote", "add", "hub", str(self.remote))
        git(self.repo, "push", "-q", "-u", "hub", "trunk:release")
        git(self.repo, "commit", "-q", "--allow-empty", "-m", "two")
        git(self.repo, "tag", "-a", "-m", "v1", "v1")
        git(self.repo, "config", "push.followTags", "true")

    def afk(self, *args, cwd=None):
        return subprocess.run([sys.executable, "-I", "-B", str(self.script), *args], cwd=cwd or self.repo,
                              env=ENV, capture_output=True, text=True)

    def target(self):
        return json.loads(self.afk("target").stdout)

    def press(self, hours=None, minutes=None):
        """What the popup's buttons store."""
        t, now = self.target(), int(time.time() * 1000)
        record = {"root": t["root"]}
        if hours is not None:
            record["until"] = now + int(hours * HOUR)
        if minutes is not None:
            record["push"] = {"until": now + minutes * 60_000, **{k: t[k] for k in ("local", "remote", "branch", "urlSha")}}
        self.state.write_text(json.dumps({"version": 1, "projects": {t["project"]: record}}), encoding="utf-8")

    def status(self, cwd=None):
        return self.afk("status", cwd=cwd).stdout.strip().splitlines()

    def remote_refs(self):
        return git(self.remote, "for-each-ref", "--format=%(refname) %(objectname)")

    def test_push_needs_the_button_window_and_sends_one_branch(self):
        before = self.remote_refs()
        self.press(hours=2)
        self.assertEqual(self.afk("push").returncode, 1)
        self.press(minutes=-1)
        self.assertEqual(self.afk("push").returncode, 1)
        self.press(minutes=30)
        self.assertEqual(self.afk("push", "elsewhere").returncode, 2)
        self.assertEqual(self.remote_refs(), before)
        self.assertEqual(self.afk("push").returncode, 0)
        self.assertEqual(self.remote_refs(), f"refs/heads/release {git(self.repo, 'rev-parse', 'trunk')}")

    def test_the_address_comes_from_the_projects_upstream(self):
        t = self.target()
        self.assertEqual((t["local"], t["remote"], t["branch"]), ("trunk", "hub", "release"))
        self.press(minutes=30)
        git(self.repo, "remote", "set-url", "hub", "https://user:sekret@host.invalid/x.git")
        refused, shown = self.afk("push"), self.afk("target").stdout
        self.assertEqual(refused.returncode, 1)
        self.assertIn("https://host.invalid/x.git", shown)
        self.assertNotIn("sekret", shown + refused.stdout + refused.stderr)
        git(self.repo, "branch", "--unset-upstream")
        self.assertEqual(self.target()["error"], "no-upstream")

    def test_a_worktree_is_the_same_project_and_sends_the_main_branch(self):
        wt = self.repo.parent / "wt"
        git(self.repo, "worktree", "add", "-q", "-b", "feature", str(wt))
        git(wt, "commit", "-q", "--allow-empty", "-m", "unmerged")
        self.press(hours=2, minutes=30)
        self.assertIn("AFK Mode: включён до", self.status(cwd=wt)[0])
        self.assertEqual(self.afk("push", cwd=wt).returncode, 0)
        self.assertEqual(self.remote_refs(), f"refs/heads/release {git(self.repo, 'rev-parse', 'trunk')}")

    def test_a_worktrees_own_push_url_is_not_used(self):
        wt, other = self.repo.parent / "wt", self.repo.parent / "other.git"
        git(self.repo, "init", "-q", "--bare", str(other))
        git(self.repo, "config", "extensions.worktreeConfig", "true")
        git(self.repo, "worktree", "add", "-q", "-b", "feature", str(wt))
        git(wt, "config", "--worktree", "remote.hub.pushurl", str(other))
        self.press(minutes=30)
        self.assertEqual(json.loads(self.afk("target", cwd=wt).stdout)["url"], str(self.remote))
        self.assertEqual(self.afk("push", cwd=wt).returncode, 0)
        self.assertEqual(self.remote_refs(), f"refs/heads/release {git(self.repo, 'rev-parse', 'trunk')}")
        self.assertEqual(git(other, "for-each-ref"), "")

    def test_the_mode_lasts_as_long_as_the_user_chose(self):
        for hours, on in ((0.01, True), (24, True), (-0.01, False), (25, False)):
            self.press(hours=hours)
            text = self.status()
            self.assertEqual("включён до" in text[0], on, hours)
            self.assertEqual(len(text) == 1, not on, hours)
        self.press(hours=2, minutes=30)
        both = self.status()
        self.assertLessEqual(len(both), 12)
        self.assertIn("hub: trunk -> release", "\n".join(both))

    def test_broken_state_file_means_off(self):
        self.press(hours=2, minutes=30)
        for text in ("{", "[]", '{"projects": 1}'):
            self.state.write_text(text, encoding="utf-8")
            self.assertEqual(self.status(), ["AFK Mode: выключено, обычные правила."], text)
            self.assertEqual(self.afk("push").returncode, 1)


if __name__ == "__main__":
    unittest.main()
