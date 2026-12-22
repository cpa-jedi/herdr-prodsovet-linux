"""CloseRouter spending: Hermes' key found the way Hermes finds it, rolling
periods summed from /usage by_day. No network: fetch is a stub."""
from datetime import date
import importlib.util
from pathlib import Path
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('closerouter', ROOT / 'mods/prodsovet/closerouter.py')
cr = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cr)

CONFIG = """model:
  provider: custom:CloseRouter
custom_providers:
  closerouter:
    name: CloseRouter
    base_url: https://api.closerouter.dev/v1
    key_env: CR_MAIN
  closerouter-anthropic:
    name: CloseRouter-Anthropic
    base_url: https://api.closerouter.dev/v1
    key_env: CR_ANTHROPIC
  other:
    name: Elsewhere
    base_url: https://example.invalid/v1
    key_env: OTHER_KEY
"""
TODAY = date(2026, 12, 8)
DAY = lambda d, cost, prompt=100: {'date': d, 'requests': 2, 'prompt_tokens': prompt, 'completion_tokens': 10,
                                   'cache_read_tokens': 5, 'cache_creation_tokens': 1, 'cost': cost}


class CloseRouter(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.home = Path(self.dir.name)
        (self.home / 'config.yaml').write_text(CONFIG)
        (self.home / '.env').write_text('CR_MAIN="test-main-key"\nexport CR_ANTHROPIC=test-anthropic-key\nOTHER_KEY=x\n')

    def tearDown(self):
        self.dir.cleanup()

    def test_providers_are_the_closerouter_blocks(self):
        self.assertEqual(cr.providers(CONFIG), [('CloseRouter', 'CR_MAIN'), ('CloseRouter-Anthropic', 'CR_ANTHROPIC')])

    def test_keys_from_environment_first_then_env_file(self):
        self.assertEqual(cr.keys(self.home, {}), [('CloseRouter', 'test-main-key'), ('CloseRouter-Anthropic', 'test-anthropic-key')])
        self.assertEqual(cr.keys(self.home, {'CR_MAIN': 'from-env'})[0], ('CloseRouter', 'from-env'))

    def test_no_provider_or_key_is_an_error(self):
        (self.home / '.env').write_text('')
        with self.assertRaises(FileNotFoundError):
            cr.usage(self.home, {}, fetch=lambda *a: self.fail('no request without a key'))

    def test_rolling_periods_and_balance(self):
        calls = []

        def fetch(path, key, params=None):
            calls.append((path, key, params))
            if path == '/credits':
                return {'data': {'total_credits': 3.5, 'total_usage': 14.8}}
            return {'data': {'by_day': [DAY('2026-11-01', 9.0), DAY('2026-11-10', 1.0), DAY('2026-12-02', 0.5),
                                        DAY('2026-12-07', 0.25), DAY('2026-12-08', 0.125, prompt=7)]}}

        result = cr.usage(self.home, {}, fetch=fetch, today=TODAY)
        self.assertEqual(result['balance'], 3.5)
        self.assertEqual(result['D']['cost'], 0.125)
        self.assertEqual(result['D']['prompt_tokens'], 7)
        self.assertEqual(result['7D']['cost'], 0.875)      # 12-02 .. 12-08
        self.assertEqual(result['30D']['cost'], 1.875)     # 11-09 .. 12-08: 11-01 is outside
        self.assertEqual(result['30D']['requests'], 8)
        # One key, the whole account, no per-key filter; the key never appears in the result.
        usage_call = next(c for c in calls if c[0] == '/usage')
        self.assertEqual(usage_call[1], 'test-main-key')
        self.assertEqual(usage_call[2]['start_date'], '2026-11-09')
        self.assertEqual(usage_call[2]['group_by'], 'day')
        self.assertNotIn('api_key_id', usage_call[2])
        self.assertNotIn('test-main-key', repr(result))

    def test_odd_rows_are_skipped(self):
        rows = [{'date': '2026-12-08', 'cost': True, 'prompt_tokens': 'x'}, {'cost': 1.0}]
        self.assertEqual(cr.periods(rows, TODAY)['D']['cost'], 0)

    def test_per_key_by_api_key_names_sort_hide_zero_and_no_full_id(self):
        calls = []
        by_range = {
            ('2026-12-08', '2026-12-08'): [
                {'api_key_id': 'key_pi_1111', 'cost': 0.12},
                {'api_key_id': 'key_hermes_2222', 'cost': 0.004},
                {'api_key_id': 'key_zero_9999', 'cost': 0.0},
            ],
            ('2026-12-02', '2026-12-08'): [
                {'api_key_id': 'key_pi_1111', 'cost': 0.12},
                {'api_key_id': 'key_hermes_2222', 'cost': 0.03},
            ],
            ('2026-11-09', '2026-12-08'): [
                {'api_key_id': 'key_pi_1111', 'cost': 0.12},
                {'api_key_id': 'key_hermes_2222', 'cost': 6.72},
                {'api_key_id': 'key_anon_abcd1234', 'cost': 1.25},
                {'api_key_id': 'key_titled_7777', 'cost': 0.5},
                {'api_key_id': 'key_zero_9999', 'cost': 0.0},
                {'api_key_id': 'key_bad_cost', 'cost': True},
                {'cost': 99.0},
            ],
        }

        def fetch(path, key, params=None):
            calls.append((path, key, dict(params or {})))
            if path == '/credits':
                return {'data': {'total_credits': 9.36}}
            if path == '/keys':
                return {'data': {'keys': [
                    {'id': 'key_hermes_2222', 'name': 'Hermes'},
                    {'id': 'key_pi_1111', 'name': '  ', 'label': 'Pi'},
                    {'id': 'key_titled_7777', 'title': 'CLI'},
                    {'id': 'key_anon_abcd1234'},
                ]}}
            if params and params.get('group_by') == 'api_key':
                return {'data': {'by_api_key': by_range[(params['start_date'], params['end_date'])]}}
            return {'data': {'by_day': [DAY('2026-12-08', 0.124)]}}

        result = cr.usage(self.home, {}, fetch=fetch, today=TODAY)
        self.assertEqual(result['balance'], 9.36)
        self.assertEqual(result['keys'], [
            {'name': 'Hermes', 'D': 0.004, '7D': 0.03, '30D': 6.72},
            {'name': '…1234', 'D': 0.0, '7D': 0.0, '30D': 1.25},
            {'name': 'CLI', 'D': 0.0, '7D': 0.0, '30D': 0.5},
            {'name': 'Pi', 'D': 0.12, '7D': 0.12, '30D': 0.12},
        ])
        for full_id in ('key_hermes_2222', 'key_pi_1111', 'key_anon_abcd1234', 'key_titled_7777', 'key_zero_9999'):
            self.assertNotIn(full_id, repr(result))
        self.assertNotIn('test-main-key', repr(result))
        day_call = next(c for c in calls if c[0] == '/usage' and c[2].get('group_by') == 'day')
        key_calls = [c for c in calls if c[0] == '/usage' and c[2].get('group_by') == 'api_key']
        self.assertEqual([(c[2]['start_date'], c[2]['end_date']) for c in key_calls], [
            ('2026-12-08', '2026-12-08'),
            ('2026-12-02', '2026-12-08'),
            ('2026-11-09', '2026-12-08'),
        ])
        for kc in key_calls:
            self.assertEqual(kc[2].get('timezone'), day_call[2].get('timezone'))

    def test_per_key_tolerant_shapes(self):
        for container in ('by_key', 'api_keys', 'rows', 'custom_items'):
            with self.subTest(container=container):
                def fetch(path, key, params=None):
                    if path == '/credits':
                        return {'data': {'total_credits': 1.0}}
                    if path == '/keys':
                        return [{'id': 'abc-9876', 'label': 'Worker'}]
                    if params and params.get('group_by') == 'api_key':
                        return {'data': {container: [{'api_key_id': 'abc-9876', 'cost': 0.25}]}}
                    return {'data': {'by_day': [DAY('2026-12-08', 0.25)]}}

                result = cr.usage(self.home, {}, fetch=fetch, today=TODAY)
                self.assertEqual(result['keys'], [{'name': 'Worker', 'D': 0.25, '7D': 0.25, '30D': 0.25}])

        # Unrecognized shape omits keys without breaking totals.
        def fetch_unknown(path, key, params=None):
            if path == '/credits':
                return {'data': {'total_credits': 2.0}}
            if params and params.get('group_by') == 'api_key':
                return {'data': {'unexpected': [{'foo': 'bar'}]}}
            return {'data': {'by_day': [DAY('2026-12-08', 0.5)]}}

        unknown = cr.usage(self.home, {}, fetch=fetch_unknown, today=TODAY)
        self.assertEqual(unknown['balance'], 2.0)
        self.assertEqual(unknown['D']['cost'], 0.5)
        self.assertNotIn('keys', unknown)

    def test_keys_or_api_key_usage_failure_keeps_totals(self):
        # /keys failure keeps totals and omits keys completely.
        def fetch_keys_fail(path, key, params=None):
            if path == '/credits':
                return {'data': {'total_credits': 4.0}}
            if path == '/keys':
                raise RuntimeError('keys down')
            if params and params.get('group_by') == 'api_key':
                return {'data': {'by_api_key': [{'api_key_id': 'k-00ab1234', 'cost': 0.75}]}}
            return {'data': {'by_day': [DAY('2026-12-08', 0.75)]}}

        r1 = cr.usage(self.home, {}, fetch=fetch_keys_fail, today=TODAY)
        self.assertEqual(r1['balance'], 4.0)
        self.assertEqual(r1['D']['cost'], 0.75)
        self.assertNotIn('keys', r1)

        # Unrecognized /keys shapes keep totals and omit keys completely.
        for bad_keys in (
            {'data': {'unexpected': [{'foo': 'bar'}]}},
            {'data': 'oops'},
            {},
            None,
            {'data': {'keys': [{'foo': 'bar'}]}},
        ):
            with self.subTest(bad_keys=bad_keys):
                def fetch_bad_keys(path, key, params=None, payload=bad_keys):
                    if path == '/credits':
                        return {'data': {'total_credits': 4.5}}
                    if path == '/keys':
                        return payload
                    if params and params.get('group_by') == 'api_key':
                        return {'data': {'by_api_key': [{'api_key_id': 'k-00ab1234', 'cost': 0.75}]}}
                    return {'data': {'by_day': [DAY('2026-12-08', 0.75)]}}

                rb = cr.usage(self.home, {}, fetch=fetch_bad_keys, today=TODAY)
                self.assertEqual(rb['balance'], 4.5)
                self.assertEqual(rb['D']['cost'], 0.75)
                self.assertNotIn('keys', rb)

        # /usage?group_by=api_key failure keeps totals and omits keys.
        def fetch_key_usage_fail(path, key, params=None):
            if path == '/credits':
                return {'data': {'total_credits': 5.0}}
            if params and params.get('group_by') == 'api_key':
                raise OSError('timeout')
            return {'data': {'by_day': [DAY('2026-12-08', 0.5)]}}

        r2 = cr.usage(self.home, {}, fetch=fetch_key_usage_fail, today=TODAY)
        self.assertEqual(r2['balance'], 5.0)
        self.assertEqual(r2['D']['cost'], 0.5)
        self.assertNotIn('keys', r2)

    def test_short_ids_and_unsafe_labels_are_masked(self):
        def fetch(path, key, params=None):
            if path == '/credits':
                return {'data': {'total_credits': 3.0}}
            if path == '/keys':
                return {'data': {'keys': [
                    {'id': '123'},
                    {'id': 'abcd', 'name': 'abcd'},
                    {'id': 'k_auth_1111', 'name': 'test-main-key'},
                    {'id': 'k_pref_2222', 'name': 'sk-proj-not-a-label'},
                    {'id': 'k_crpr_3333', 'name': 'cr-live-secret-name'},
                    {'id': 'k_long_4444', 'name': 'a' * 24},
                    {'id': 'k_other_5555', 'name': 'k_long_4444'},
                ]}}
            if params and params.get('group_by') == 'api_key':
                return {'data': {'by_api_key': [
                    {'api_key_id': '123', 'cost': 7.0},
                    {'api_key_id': 'abcd', 'cost': 6.0},
                    {'api_key_id': 'k_auth_1111', 'cost': 5.0},
                    {'api_key_id': 'k_pref_2222', 'cost': 4.0},
                    {'api_key_id': 'k_crpr_3333', 'cost': 3.0},
                    {'api_key_id': 'k_long_4444', 'cost': 2.0},
                    {'api_key_id': 'k_other_5555', 'cost': 1.0},
                ]}}
            return {'data': {'by_day': [DAY('2026-12-08', 28.0)]}}

        result = cr.usage(self.home, {}, fetch=fetch, today=TODAY)
        self.assertEqual([k['name'] for k in result['keys']], [
            'key 1', 'key 2', '…1111', '…2222', '…3333', '…4444', '…5555',
        ])
        for forbidden in ('123', 'abcd', 'test-main-key', 'sk-proj-not-a-label', 'cr-live-secret-name', 'a' * 24, 'k_long_4444', 'k_other_5555'):
            self.assertNotIn(forbidden, repr(result))

    def test_duplicate_rows_tiny_costs_invalid_costs_and_overflow(self):
        import json as _json

        def fetch(path, key, params=None):
            if path == '/credits':
                return {'data': {'total_credits': 8.0}}
            if path == '/keys':
                return {'data': {'keys': [
                    {'id': 'k_dup_1111', 'name': 'Worker'},
                    {'id': 'k_tiny_a_2222', 'name': 'TinyA'},
                    {'id': 'k_tiny_b_3333', 'name': 'TinyB'},
                    {'id': 'k_ovf_4444', 'name': 'Overflow'},
                    {'id': 'k_bad_5555', 'name': 'InvalidOnly'},
                ]}}
            if params and params.get('group_by') == 'api_key':
                return {'data': {'by_api_key': [
                    {'api_key_id': 'k_dup_1111', 'cost': 0.5},
                    {'api_key_id': 'k_dup_1111', 'cost': 0.75},
                    {'api_key_id': 'k_dup_1111', 'cost': float('nan')},
                    {'api_key_id': 'k_dup_1111', 'cost': float('inf')},
                    {'api_key_id': 'k_dup_1111', 'cost': float('-inf')},
                    {'api_key_id': 'k_dup_1111', 'cost': '1.5'},
                    {'api_key_id': 'k_dup_1111', 'cost': True},
                    {'api_key_id': 'k_tiny_b_3333', 'cost': 0.0000006},
                    {'api_key_id': 'k_tiny_a_2222', 'cost': 0.0000004},
                    {'api_key_id': 'k_ovf_4444', 'cost': 1e308},
                    {'api_key_id': 'k_ovf_4444', 'cost': 1e308},
                    {'api_key_id': 'k_bad_5555', 'cost': 'bad'},
                    {'api_key_id': 'k_bad_5555', 'cost': float('inf')},
                ]}}
            return {'data': {'by_day': [DAY('2026-12-08', 1.25)]}}

        result = cr.usage(self.home, {}, fetch=fetch, today=TODAY)
        self.assertEqual(result['balance'], 8.0)
        self.assertEqual(result['keys'], [
            {'name': 'Worker', 'D': 1.25, '7D': 1.25, '30D': 1.25},
            {'name': 'TinyB', 'D': 0.0000006, '7D': 0.0000006, '30D': 0.0000006},
            {'name': 'TinyA', 'D': 0.0000004, '7D': 0.0000004, '30D': 0.0000004},
        ])
        # Strict JSON serialization rejects NaN/Infinity.
        _json.dumps(result, allow_nan=False)


if __name__ == '__main__':
    unittest.main()
