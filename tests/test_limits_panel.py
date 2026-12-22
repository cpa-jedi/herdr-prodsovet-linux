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

    def test_codex_heavy_sessions_threshold_disable_activity_and_fields(self):
        from datetime import timezone
        now = datetime(2026, 12, 22, 12, 0, tzinfo=timezone.utc).timestamp()

        def iso(ts):
            return datetime.fromtimestamp(ts, tz=timezone.utc).isoformat().replace('+00:00', 'Z')

        sessions_dir = self.root / 'sessions' / '2026' / '12' / '22'
        sessions_dir.mkdir(parents=True)
        fake_home = '/home/dev'

        # 1) Active heavy session with sensitive prompt text (must never be read or returned).
        s_heavy = sessions_dir / 's1.jsonl'
        s_heavy.write_text('\n'.join([
            json.dumps({'timestamp': iso(now - 3600), 'type': 'session_meta', 'payload': {'id': 'uuid-heavy', 'cwd': f'{fake_home}/work/alpha'}}),
            json.dumps({'timestamp': iso(now - 300), 'type': 'response_item', 'payload': {'text': 'SECRET_CHAT_TEXT'}}),
            json.dumps({'timestamp': iso(now - 180), 'type': 'event_msg', 'payload': {
                'type': 'token_count',
                'info': {'total_token_usage': {'input_tokens': 16_500_000}},
            }}),
        ]) + '\n', encoding='utf-8')
        os.utime(s_heavy, (now - 10, now - 10))

        # 2) Active session just below threshold (4,999,999) -> excluded.
        s_below = sessions_dir / 's2.jsonl'
        s_below.write_text('\n'.join([
            json.dumps({'timestamp': iso(now - 600), 'type': 'session_meta', 'payload': {'id': 'uuid-below', 'cwd': f'{fake_home}/work/beta'}}),
            json.dumps({'timestamp': iso(now - 60), 'type': 'event_msg', 'payload': {
                'type': 'token_count',
                'info': {'total_token_usage': {'input_tokens': 4_999_999}},
            }}),
        ]) + '\n', encoding='utf-8')
        os.utime(s_below, (now - 10, now - 10))

        # 3) Heavy session idle for 16 minutes (even with fresh mtime) -> excluded.
        s_idle = sessions_dir / 's3.jsonl'
        s_idle.write_text('\n'.join([
            json.dumps({'timestamp': iso(now - 7200), 'type': 'session_meta', 'payload': {'id': 'uuid-idle', 'cwd': f'{fake_home}/work/gamma'}}),
            json.dumps({'timestamp': iso(now - 16 * 60), 'type': 'event_msg', 'payload': {
                'type': 'token_count',
                'info': {'total_token_usage': {'input_tokens': 12_000_000}},
            }}),
        ]) + '\n', encoding='utf-8')
        os.utime(s_idle, (now - 10, now - 10))

        # 4) Active session right on 15-minute boundary and using only last_token_usage spanning before cutoff.
        s_last = sessions_dir / 's4.jsonl'
        s_last.write_text('\n'.join([
            json.dumps({'timestamp': iso(now - 4000), 'type': 'session_meta', 'payload': {'cwd': f'{fake_home}/work/delta'}}),
            json.dumps({'timestamp': iso(now - 2000), 'type': 'event_msg', 'payload': {
                'type': 'token_count',
                'info': {'last_token_usage': {'input_tokens': 3_000_000}},
            }}),
            json.dumps({'timestamp': iso(now - 15 * 60), 'type': 'event_msg', 'payload': {
                'type': 'token_count',
                'info': {'last_token_usage': {'input_tokens': 2_000_000}},
            }}),
        ]) + '\n', encoding='utf-8')
        os.utime(s_last, (now - 10, now - 10))

        found, started_ms = limits.codex_heavy_sessions_with_meta(now=now, warn_tokens=5_000_000, codex_home=self.root, home=fake_home)
        self.assertEqual(len(found), 2)
        self.assertEqual(set(found[0].keys()), {'cwd', 'tokens', 'since', 'session'})
        self.assertEqual(found[0]['cwd'], '~/work/alpha')
        self.assertEqual(found[0]['tokens'], 16_500_000)
        self.assertEqual(found[0]['session'], 'uuid-heavy')
        self.assertEqual(found[0]['since'], datetime.fromtimestamp(now - 3600).strftime('%H:%M'))
        self.assertEqual(started_ms['uuid-heavy'], int(round((now - 3600) * 1000.0)))
        self.assertEqual(started_ms['s4'], int(round((now - 4000) * 1000.0)))
        self.assertEqual(found[1]['cwd'], '~/work/delta')
        self.assertEqual(found[1]['tokens'], 5_000_000)
        self.assertEqual(found[1]['session'], 's4')
        self.assertNotIn('SECRET_CHAT_TEXT', json.dumps(found))

        # warn_tokens=0 disables guard.
        self.assertEqual(limits.codex_heavy_sessions(now=now, warn_tokens=0, codex_home=self.root, home=fake_home), [])

        # Config validation.
        self.assertEqual(limits.codex_warn_tokens_from_config({}), 5_000_000)
        self.assertEqual(limits.codex_warn_tokens_from_config({'codexSessionWarnTokens': 0}), 0)
        self.assertEqual(limits.codex_warn_tokens_from_config({'codexSessionWarnTokens': 2_000_000}), 2_000_000)
        self.assertEqual(limits.codex_warn_tokens_from_config({'codexSessionWarnTokens': -1}), 5_000_000)
        self.assertEqual(limits.codex_warn_tokens_from_config({'codexSessionWarnTokens': True}), 5_000_000)
        self.assertEqual(limits.codex_warn_tokens_from_config({'codexSessionWarnTokens': 'bad'}), 5_000_000)

        # Panel CLI includes codexHeavy and codexHeavyStartedMs only when codex enabled and warn_tokens > 0.
        folder = self.root / 'mod2'
        folder.mkdir()
        script = folder / 'limits.py'
        (folder / 'limits.local.json').write_text('{"codex": true}\n', encoding='utf-8')
        panel_cfg = self.root / 'panel-heavy.json'
        panel_cfg.write_text(json.dumps({'version': 1, 'agents': ['codex'], 'codexSessionWarnTokens': 5_000_000, 'providers': []}), encoding='utf-8')
        with patch.object(limits, '__file__', str(script)), \
             patch.object(limits, 'HOME', fake_home), \
             patch.object(limits, 'codex', return_value={'5h': {'used': 50, 'minutes': 300, 'resets': None}}), \
             patch.object(limits, 'codex_heavy_sessions_with_meta', return_value=(found, started_ms)) as mock_heavy, \
             contextlib.redirect_stdout(io.StringIO()) as out:
            limits.main(['--panel-config', str(panel_cfg)])
        payload = json.loads(out.getvalue())
        self.assertEqual(payload['codexHeavy'], found)
        self.assertEqual(payload['codexHeavyStartedMs'], started_ms)
        mock_heavy.assert_called_once()

        panel_cfg_off = self.root / 'panel-off.json'
        panel_cfg_off.write_text(json.dumps({'version': 1, 'agents': ['codex'], 'codexSessionWarnTokens': 0, 'providers': []}), encoding='utf-8')
        with patch.object(limits, '__file__', str(script)), \
             patch.object(limits, 'codex', return_value={'5h': {'used': 50, 'minutes': 300, 'resets': None}}), \
             patch.object(limits, 'codex_heavy_sessions_with_meta', side_effect=AssertionError('must not run when 0')), \
             contextlib.redirect_stdout(io.StringIO()) as out_off:
            limits.main(['--panel-config', str(panel_cfg_off)])
        payload_off = json.loads(out_off.getvalue())
        self.assertEqual(payload_off['codexHeavy'], [])
        self.assertEqual(payload_off['codexHeavyStartedMs'], {})


if __name__ == '__main__':
    unittest.main()
