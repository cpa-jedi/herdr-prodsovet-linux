import importlib.util
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import MagicMock, patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('herdr_system', ROOT / 'mods/my-files/system.py')
herdr_system = importlib.util.module_from_spec(spec)
spec.loader.exec_module(herdr_system)


class SystemLinuxOpenTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.doc = Path(self.tmp.name) / 'note.md'
        self.doc.write_text('hello', encoding='utf-8')

    def tearDown(self):
        self.tmp.cleanup()

    def test_xdg_open_succeeds_without_calling_gio(self):
        proc = MagicMock()
        proc.wait.return_value = 0
        with patch.object(herdr_system.shutil, 'which', side_effect=lambda c: f'/usr/bin/{c}'), \
             patch.object(herdr_system.subprocess, 'Popen', return_value=proc) as popen_mock, \
             patch.object(herdr_system.subprocess, 'run') as run_mock:
            herdr_system.linux_open(str(self.doc))
        popen_mock.assert_called_once()
        self.assertEqual(popen_mock.call_args.args[0], ['xdg-open', str(self.doc)])
        run_mock.assert_not_called()

    def test_xdg_open_missing_falls_back_to_gio_open(self):
        ok = MagicMock(returncode=0, stdout='', stderr='')
        with patch.object(herdr_system.shutil, 'which', side_effect=lambda c: '/usr/bin/gio' if c == 'gio' else None), \
             patch.object(herdr_system.subprocess, 'run', return_value=ok) as run_mock:
            herdr_system.linux_open(str(self.doc))
        run_mock.assert_called_once()
        self.assertEqual(run_mock.call_args.args[0], ['gio', 'open', str(self.doc)])

    def test_xdg_open_error_falls_back_to_gio_open(self):
        proc = MagicMock()
        proc.wait.return_value = 4
        ok = MagicMock(returncode=0, stdout='', stderr='')
        with patch.object(herdr_system.shutil, 'which', side_effect=lambda c: f'/usr/bin/{c}'), \
             patch.object(herdr_system.subprocess, 'Popen', return_value=proc), \
             patch.object(herdr_system.subprocess, 'run', return_value=ok) as run_mock:
            herdr_system.linux_open('vscode://file/tmp/note.md')
        self.assertEqual(run_mock.call_args.args[0], ['gio', 'open', 'vscode://file/tmp/note.md'])

    def test_xdg_open_long_running_does_not_fall_back_or_kill(self):
        proc = MagicMock()
        proc.wait.side_effect = subprocess.TimeoutExpired(['xdg-open'], 2)
        with patch.object(herdr_system.shutil, 'which', side_effect=lambda c: f'/usr/bin/{c}'), \
             patch.object(herdr_system.subprocess, 'Popen', return_value=proc), \
             patch.object(herdr_system.subprocess, 'run') as run_mock:
            herdr_system.linux_open(str(self.doc))
        proc.kill.assert_not_called()
        run_mock.assert_not_called()

    def test_both_missing_or_failing_raises(self):
        with patch.object(herdr_system.shutil, 'which', return_value=None):
            with self.assertRaisesRegex(ValueError, 'xdg-open|gio'):
                herdr_system.linux_open(str(self.doc))

        proc = MagicMock()
        proc.wait.return_value = 3
        fail = MagicMock(returncode=2, stdout='', stderr='gio: no application')
        with patch.object(herdr_system.shutil, 'which', side_effect=lambda c: f'/usr/bin/{c}'), \
             patch.object(herdr_system.subprocess, 'Popen', return_value=proc), \
             patch.object(herdr_system.subprocess, 'run', return_value=fail):
            with self.assertRaisesRegex(ValueError, 'gio: no application'):
                herdr_system.linux_open(str(self.doc))

    def test_runnable_scripts_still_refused(self):
        script = Path(self.tmp.name) / 'run.sh'
        script.write_text('#!/bin/sh\n', encoding='utf-8')
        with self.assertRaisesRegex(ValueError, 'Программы и скрипты'):
            herdr_system.linux_open(str(script))


class SystemLinuxClipboardFallbackTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.token_env = {'XDG_RUNTIME_DIR': self.tmp.name}

    def tearDown(self):
        self.tmp.cleanup()

    def test_conditional_restore_writes_only_when_clipboard_still_matches_expected(self):
        with patch.dict(herdr_system.os.environ, self.token_env), \
             patch.object(herdr_system.sys, 'platform', 'linux'), \
             patch.object(herdr_system.time, 'sleep'), \
             patch.object(herdr_system, 'clipboard_programs', return_value=[['xclip', '-selection', 'clipboard', '-in']]), \
             patch.object(herdr_system, 'linux_clipboard_get', return_value='temp-A'), \
             patch.object(herdr_system, 'linux_clipboard_set') as set_mock:
            herdr_system.run({'action': 'clipboard-set', 'text': 'old-X', 'expected': 'temp-A', 'id': 'r1', 'delay': 0.7})
        set_mock.assert_called_once_with('old-X')

    def test_conditional_restore_never_overwrites_user_copy_Y(self):
        with patch.dict(herdr_system.os.environ, self.token_env), \
             patch.object(herdr_system.sys, 'platform', 'linux'), \
             patch.object(herdr_system.time, 'sleep'), \
             patch.object(herdr_system, 'clipboard_programs', return_value=[['xclip', '-selection', 'clipboard', '-in']]), \
             patch.object(herdr_system, 'linux_clipboard_get', return_value='user-Y'), \
             patch.object(herdr_system, 'linux_clipboard_set') as set_mock:
            herdr_system.run({'action': 'clipboard-set', 'text': 'old-X', 'expected': 'temp-A', 'id': 'r1', 'delay': 0.7})
        set_mock.assert_not_called()

    def test_conditional_restore_skips_when_external_clipboard_tool_absent(self):
        with patch.dict(herdr_system.os.environ, self.token_env), \
             patch.object(herdr_system.sys, 'platform', 'linux'), \
             patch.object(herdr_system.time, 'sleep'), \
             patch.object(herdr_system, 'clipboard_programs', return_value=[]), \
             patch.object(herdr_system, 'linux_clipboard_get', return_value=None), \
             patch.object(herdr_system, 'linux_clipboard_set') as set_mock:
            result = herdr_system.run({'action': 'clipboard-set', 'text': 'old-X', 'expected': 'temp-A', 'id': 'r1', 'delay': 0.7})
        self.assertEqual(result, {})
        set_mock.assert_not_called()

    def test_conditional_restore_skips_when_superseded_by_newer_request_id(self):
        def overwrite_token_while_sleeping(_delay):
            herdr_system.write_restore_token('r2')

        with patch.dict(herdr_system.os.environ, self.token_env), \
             patch.object(herdr_system.sys, 'platform', 'linux'), \
             patch.object(herdr_system.time, 'sleep', side_effect=overwrite_token_while_sleeping), \
             patch.object(herdr_system, 'clipboard_programs', return_value=[['xclip', '-selection', 'clipboard', '-in']]), \
             patch.object(herdr_system, 'linux_clipboard_get', return_value='temp-A'), \
             patch.object(herdr_system, 'linux_clipboard_set') as set_mock:
            result = herdr_system.run({'action': 'clipboard-set', 'text': 'old-X', 'expected': 'temp-A', 'id': 'r1', 'delay': 0.7})
        self.assertEqual(result, {})
        set_mock.assert_not_called()


if __name__ == '__main__':
    unittest.main()
