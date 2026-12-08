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


if __name__ == '__main__':
    unittest.main()
