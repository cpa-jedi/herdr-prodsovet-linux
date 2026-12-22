"""Claude limits through Claude Code's own status line: no token, no network."""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, ROOT / 'mods/prodsovet' / file)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


bridge = load('claude_statusline', 'claude-statusline.py')
limits = load('limits', 'limits.py')
SESSION = {'model': {'display_name': 'Opus'},
           'rate_limits': {'five_hour': {'used_percentage': 23.4, 'resets_at': 2000},
                           'seven_day': {'used_percentage': 41, 'resets_at': 500}}}


class StatusLineBridge(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.file = Path(self.dir.name) / 'claude-limits.json'

    def tearDown(self):
        self.dir.cleanup()

    def test_round_trip(self):
        bridge.save(bridge.limits(SESSION), self.file, now=1000)
        self.assertEqual(limits.claude_status_line(self.file, now=1000), {
            '5h': {'used': 23.4, 'minutes': 300, 'resets': 2000},
            # The weekly window reset at 500: back at zero.
            '7d': {'used': 0.0, 'minutes': 10080, 'resets': 500}})

    def test_line(self):
        self.assertEqual(bridge.line(SESSION, bridge.limits(SESSION)), 'Opus · 5h 23% · 7d 41%')

    def test_without_limits_nothing_is_written(self):
        self.assertEqual(bridge.limits({'model': {'display_name': 'Opus'}}), {})
        self.assertEqual(bridge.limits({'rate_limits': {'five_hour': {'used_percentage': True}}}), {})
        self.assertIsNone(limits.claude_status_line(self.file))

    def test_broken_file_is_ignored(self):
        self.file.write_text('{not json')
        self.assertIsNone(limits.claude_status_line(self.file))

    def test_same_reset_lower_keeps_higher(self):
        bridge.save({'five_hour': {'used_percentage': 55.0, 'resets_at': 2000}}, self.file, now=1000)
        bridge.save({'five_hour': {'used_percentage': 20.0, 'resets_at': 2030}}, self.file, now=1010)
        saved = json.loads(self.file.read_text(encoding='utf-8'))
        self.assertEqual(saved['at'], 1010)
        self.assertEqual(saved['five_hour'], {'used_percentage': 55.0, 'resets_at': 2000})

    def test_same_reset_higher_updates(self):
        bridge.save({'five_hour': {'used_percentage': 20.0, 'resets_at': 2000}}, self.file, now=1000)
        bridge.save({'five_hour': {'used_percentage': 65.0, 'resets_at': 1970}}, self.file, now=1010)
        saved = json.loads(self.file.read_text(encoding='utf-8'))
        self.assertEqual(saved['at'], 1010)
        self.assertEqual(saved['five_hour'], {'used_percentage': 65.0, 'resets_at': 1970})

    def test_later_reset_with_lower_value_takes_new(self):
        bridge.save({'five_hour': {'used_percentage': 80.0, 'resets_at': 2000}}, self.file, now=1000)
        bridge.save({'five_hour': {'used_percentage': 12.0, 'resets_at': 20000}}, self.file, now=20100)
        saved = json.loads(self.file.read_text(encoding='utf-8'))
        self.assertEqual(saved['five_hour'], {'used_percentage': 12.0, 'resets_at': 20000})

    def test_earlier_reset_keeps_old(self):
        bridge.save({'five_hour': {'used_percentage': 12.0, 'resets_at': 20000}}, self.file, now=20100)
        bridge.save({'five_hour': {'used_percentage': 80.0, 'resets_at': 2000}}, self.file, now=20200)
        saved = json.loads(self.file.read_text(encoding='utf-8'))
        self.assertEqual(saved['five_hour'], {'used_percentage': 12.0, 'resets_at': 20000})

    def test_single_window_preserves_other_from_file(self):
        bridge.save({
            'five_hour': {'used_percentage': 30.0, 'resets_at': 2000},
            'seven_day': {'used_percentage': 45.0, 'resets_at': 50000},
        }, self.file, now=1000)
        bridge.save({'five_hour': {'used_percentage': 42.0, 'resets_at': 2000}}, self.file, now=1010)
        saved = json.loads(self.file.read_text(encoding='utf-8'))
        self.assertEqual(saved['five_hour'], {'used_percentage': 42.0, 'resets_at': 2000})
        self.assertEqual(saved['seven_day'], {'used_percentage': 45.0, 'resets_at': 50000})

    def test_broken_file_is_replaced(self):
        self.file.write_text('{not json')
        bridge.save({'five_hour': {'used_percentage': 18.0, 'resets_at': 2000}}, self.file, now=1000)
        saved = json.loads(self.file.read_text(encoding='utf-8'))
        self.assertEqual(saved, {'at': 1000, 'five_hour': {'used_percentage': 18.0, 'resets_at': 2000}})

    def test_none_reset_takes_new(self):
        bridge.save({'five_hour': {'used_percentage': 55.0, 'resets_at': 2000}}, self.file, now=1000)
        bridge.save({'five_hour': {'used_percentage': 10.0, 'resets_at': None}}, self.file, now=1010)
        saved = json.loads(self.file.read_text(encoding='utf-8'))
        self.assertEqual(saved['five_hour'], {'used_percentage': 10.0, 'resets_at': None})
        bridge.save({'five_hour': {'used_percentage': 25.0, 'resets_at': 3000}}, self.file, now=1020)
        saved = json.loads(self.file.read_text(encoding='utf-8'))
        self.assertEqual(saved['five_hour'], {'used_percentage': 25.0, 'resets_at': 3000})

    def test_script_recovers_from_huge_int_in_cache(self):
        cache_path = Path(self.dir.name) / 'herdr-prodsovet' / 'claude-limits.json'
        cache_path.parent.mkdir(parents=True, exist_ok=True)
        cache_path.write_text(json.dumps({
            'at': 1000,
            'five_hour': {'used_percentage': 10**400, 'resets_at': 2000},
            'seven_day': {'used_percentage': 12.0, 'resets_at': 10**400},
        }), encoding='utf-8')
        env = {**os.environ, 'XDG_CACHE_HOME': self.dir.name}
        proc = subprocess.run(
            [sys.executable, '-I', '-B', str(ROOT / 'mods/prodsovet/claude-statusline.py')],
            input=json.dumps(SESSION),
            text=True,
            capture_output=True,
            env=env,
            check=False,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(proc.stdout.strip(), 'Opus · 5h 23% · 7d 41%')
        saved = json.loads(cache_path.read_text(encoding='utf-8'))
        self.assertEqual(saved['five_hour'], {'used_percentage': 23.4, 'resets_at': 2000})
        self.assertEqual(saved['seven_day'], {'used_percentage': 41.0, 'resets_at': 500})

    def test_invalid_numbers_in_input_are_dropped(self):
        self.assertEqual(bridge.limits({
            'rate_limits': {
                'five_hour': {'used_percentage': 10**400, 'resets_at': 2000},
                'seven_day': {'used_percentage': float('nan'), 'resets_at': 2000},
            }
        }), {})
        self.assertEqual(bridge.limits({
            'rate_limits': {
                'five_hour': {'used_percentage': '42', 'resets_at': 2000},
                'seven_day': {'used_percentage': 15, 'resets_at': 10**400},
            }
        }), {'seven_day': {'used_percentage': 15.0, 'resets_at': None}})

    def test_deeply_nested_broken_cache_is_replaced(self):
        self.file.write_text('[' * 2000, encoding='utf-8')
        bridge.save({'five_hour': {'used_percentage': 19.0, 'resets_at': 2000}}, self.file, now=1000)
        saved = json.loads(self.file.read_text(encoding='utf-8'))
        self.assertEqual(saved, {'at': 1000, 'five_hour': {'used_percentage': 19.0, 'resets_at': 2000}})

    def test_no_token_off_macos(self):
        if sys.platform == 'darwin':
            self.skipTest('macOS keeps its Keychain source')
        source = (ROOT / 'mods/prodsovet/limits.py').read_text()
        self.assertIn("if sys.platform != 'darwin':\n        raise FileNotFoundError", source)


if __name__ == '__main__':
    unittest.main()
