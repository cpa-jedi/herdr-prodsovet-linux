"""Tests for hermes-local SQLite adapter and limits-panel provider registry."""
import contextlib
from datetime import datetime, timedelta
import importlib.util
import io
import json
import os
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]


def load_limits():
    spec = importlib.util.spec_from_file_location('limits', ROOT / 'mods/prodsovet/limits.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


limits = load_limits()


def make_synthetic_hermes_db(db_path: Path, rows):
    conn = sqlite3.connect(str(db_path))
    conn.executescript(
        """
        CREATE TABLE sessions (
            id TEXT PRIMARY KEY,
            started_at REAL NOT NULL,
            input_tokens INTEGER DEFAULT 0,
            output_tokens INTEGER DEFAULT 0,
            cache_read_tokens INTEGER DEFAULT 0,
            cache_write_tokens INTEGER DEFAULT 0,
            estimated_cost_usd REAL,
            actual_cost_usd REAL,
            api_call_count INTEGER DEFAULT 0,
            title TEXT
        );
        CREATE TABLE messages (
            id INTEGER PRIMARY KEY,
            session_id TEXT NOT NULL,
            role TEXT NOT NULL,
            content TEXT
        );
        """
    )
    for idx, r in enumerate(rows):
        conn.execute(
            """
            INSERT INTO sessions (
                id, started_at, input_tokens, output_tokens, cache_read_tokens,
                cache_write_tokens, estimated_cost_usd, actual_cost_usd, api_call_count, title
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                f'sess-{idx}',
                r['started_at'],
                r.get('in', 0),
                r.get('out', 0),
                r.get('cache_r', 0),
                r.get('cache_w', 0),
                r.get('est'),
                r.get('act'),
                r.get('calls', 1),
                'SENSITIVE_SESSION_TITLE',
            ),
        )
        conn.execute(
            "INSERT INTO messages (session_id, role, content) VALUES (?, 'user', 'SENSITIVE_USER_PROMPT')",
            (f'sess-{idx}',),
        )
    conn.commit()
    conn.close()


class HermesLocalAdapterTests(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.root = Path(self.dir.name)
        self.now_dt = datetime(2026, 6, 15, 14, 0, 0)
        self.now_ts = self.now_dt.timestamp()

    def tearDown(self):
        self.dir.cleanup()

    def test_aggregates_D_7D_30D_from_synthetic_sqlite(self):
        db_path = self.root / 'state.db'
        make_synthetic_hermes_db(db_path, [
            # Today (D)
            {'started_at': self.now_ts - 3600, 'in': 1000, 'out': 200, 'cache_r': 500, 'cache_w': 50, 'est': 0.15, 'calls': 3},
            {'started_at': self.now_ts - 600, 'in': 500, 'out': 100, 'cache_r': 0, 'cache_w': 0, 'est': None, 'act': 0.05, 'calls': 1},
            # 3 days ago (in 7D and 30D, not D)
            {'started_at': (self.now_dt - timedelta(days=3)).timestamp(), 'in': 2000, 'out': 400, 'cache_r': 1000, 'cache_w': 100, 'est': 0.30, 'calls': 4},
            # 20 days ago (in 30D only)
            {'started_at': (self.now_dt - timedelta(days=20)).timestamp(), 'in': 4000, 'out': 800, 'cache_r': 0, 'cache_w': 200, 'est': 0.60, 'calls': 5},
            # 45 days ago (excluded from 30D)
            {'started_at': (self.now_dt - timedelta(days=45)).timestamp(), 'in': 99999, 'out': 99999, 'cache_r': 99999, 'cache_w': 99999, 'est': 99.0, 'calls': 99},
            # Tomorrow (excluded)
            {'started_at': (self.now_dt + timedelta(days=2)).timestamp(), 'in': 88888, 'out': 0, 'est': 50.0, 'calls': 1},
        ])
        out = limits.hermes_local(db_path=db_path, now=self.now_ts)
        self.assertEqual(out['source'], 'local')
        self.assertNotIn('balance', out)

        self.assertEqual(out['D']['prompt_tokens'], 1500)
        self.assertEqual(out['D']['completion_tokens'], 300)
        self.assertEqual(out['D']['cache_read_tokens'], 500)
        self.assertEqual(out['D']['cache_creation_tokens'], 50)
        self.assertAlmostEqual(out['D']['cost'], 0.20, places=6)
        self.assertEqual(out['D']['requests'], 4)
        self.assertEqual(out['D']['sessions'], 2)

        self.assertEqual(out['7D']['prompt_tokens'], 3500)
        self.assertEqual(out['7D']['completion_tokens'], 700)
        self.assertAlmostEqual(out['7D']['cost'], 0.50, places=6)
        self.assertEqual(out['7D']['sessions'], 3)

        self.assertEqual(out['30D']['prompt_tokens'], 7500)
        self.assertEqual(out['30D']['completion_tokens'], 1500)
        self.assertEqual(out['30D']['cache_read_tokens'], 1500)
        self.assertEqual(out['30D']['cache_creation_tokens'], 350)
        self.assertAlmostEqual(out['30D']['cost'], 1.10, places=6)
        self.assertEqual(out['30D']['requests'], 13)
        self.assertEqual(out['30D']['sessions'], 4)

    def test_queries_only_numeric_columns_never_messages_or_titles(self):
        db_path = self.root / 'state.db'
        make_synthetic_hermes_db(db_path, [{'started_at': self.now_ts - 60, 'in': 10, 'out': 5, 'est': 0.01}])

        accessed = []
        orig_connect = limits.sqlite3.connect

        def guarded_connect(*args, **kwargs):
            conn = orig_connect(*args, **kwargs)
            def authorizer(action, arg1, arg2, _db, _trigger):
                if action == sqlite3.SQLITE_READ:
                    accessed.append((arg1, arg2))
                    if arg1 != 'sessions' or arg2 in {'title', 'id'}:
                        return sqlite3.SQLITE_DENY
                return sqlite3.SQLITE_OK
            conn.set_authorizer(authorizer)
            return conn

        with patch.object(limits.sqlite3, 'connect', side_effect=guarded_connect):
            out = limits.hermes_local(db_path=db_path, now=self.now_ts)
        self.assertEqual(out['D']['prompt_tokens'], 10)
        self.assertTrue(all(tbl == 'sessions' for tbl, _col in accessed))
        self.assertFalse(any(tbl == 'messages' or col == 'title' for tbl, col in accessed))

    def test_refuses_symlinked_database(self):
        if not hasattr(os, 'symlink'):
            self.skipTest('symlink not supported')
        real_db = self.root / 'real.db'
        make_synthetic_hermes_db(real_db, [{'started_at': self.now_ts - 60, 'in': 10, 'out': 5, 'est': 0.01}])
        link_db = self.root / 'link.db'
        try:
            link_db.symlink_to(real_db)
        except OSError:
            self.skipTest('symlink creation not permitted')
        with self.assertRaisesRegex(ValueError, 'symlink'):
            limits.hermes_local(db_path=link_db, now=self.now_ts)

    def test_panel_config_providers_order_disable_and_unknown_type(self):
        folder = self.root / 'mod'
        folder.mkdir()
        script = folder / 'limits.py'
        (folder / 'limits.local.json').write_text('{"claude": true, "codex": false, "antigravity": true}\n', encoding='utf-8')
        db_path = self.root / 'state.db'
        make_synthetic_hermes_db(db_path, [{'started_at': self.now_ts - 60, 'in': 321, 'out': 123, 'est': 0.42}])

        panel_cfg_path = self.root / 'limits-panel.json'
        panel_cfg_path.write_text(json.dumps({
            'version': 1,
            'agents': ['antigravity', 'claude'],
            'providers': [
                {'id': 'unknown-one', 'type': 'does-not-exist', 'enabled': True},
                {'id': 'cr-off', 'type': 'closerouter', 'name': 'Disabled CR', 'enabled': False},
                {'id': 'hermes-custom', 'type': 'hermes-local', 'name': 'My Hermes', 'enabled': True, 'path': str(db_path)},
                {'id': 'missing-hermes', 'type': 'hermes-local', 'enabled': True, 'path': str(self.root / 'absent.db')},
            ],
        }), encoding='utf-8')

        with patch.object(limits, '__file__', str(script)), \
             patch.object(limits, 'claude', return_value={'5h': {'used': 12, 'minutes': 300, 'resets': None}}), \
             patch.object(limits, 'codex', side_effect=AssertionError('codex disabled in limits.local.json')), \
             patch.object(limits, 'antigravity', return_value={'5h': {'used': 34, 'minutes': 300, 'resets': None}}), \
             patch.object(limits, 'closerouter', side_effect=AssertionError('disabled provider must not run')), \
             contextlib.redirect_stdout(io.StringIO()) as out:
            limits.main(['--panel-config', str(panel_cfg_path)])

        data = json.loads(out.getvalue())
        self.assertIn('claude', data)
        self.assertIn('antigravity', data)
        self.assertNotIn('codex', data)
        self.assertNotIn('unknown-one', data['providers'])
        self.assertNotIn('cr-off', data['providers'])
        self.assertIn('hermes-custom', data['providers'])
        self.assertGreaterEqual(data['providers']['hermes-custom']['30D']['prompt_tokens'], 0)
        self.assertEqual(data['providers']['missing-hermes'], {'error': 'FileNotFoundError'})

    def test_timestamp_seconds_vs_milliseconds_and_expired_reset(self):
        self.assertEqual(limits.parse_iso_timestamp(1797424800), 1797424800.0)
        self.assertEqual(limits.parse_iso_timestamp(1797424800000), 1797424800.0)
        self.assertIsNone(limits.parse_iso_timestamp(True))

        limits_file = self.root / 'claude-limits.json'
        now = 1797400000.0
        limits_file.write_text(json.dumps({
            'five_hour': {'used_percentage': 19.0, 'resets_at': int((now - 60) * 1000)},
            'seven_day': {'used_percentage': 3.0, 'resets_at': int((now + 3600) * 1000)},
        }), encoding='utf-8')
        parsed = limits.claude_status_line(limits_file, now=now)
        self.assertEqual(parsed['5h']['used'], 0.0)
        self.assertEqual(parsed['5h']['resets'], now - 60)
        self.assertEqual(parsed['7d']['used'], 3.0)
        self.assertEqual(parsed['7d']['resets'], now + 3600)


if __name__ == '__main__':
    unittest.main()
