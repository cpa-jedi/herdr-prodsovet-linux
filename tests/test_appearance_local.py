"""appearance.local.json: personal sizes laid over a profile, applied by the
installer after install and update, without blocking the next update."""
import contextlib
import importlib.util
import io
import json
from pathlib import Path
import re
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


def load(name, file):
    spec = importlib.util.spec_from_file_location(name, ROOT / file)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


installer = load('installer_local', 'install.py')
sync = load('sync_local', 'sync_appearance.py')
LOCAL = {'PA-Advanced': {'text': {'status': {'body': 13}}, 'blocks': {'status': 26}}}


def status_block(layout):
    found = []
    def walk(node):
        if isinstance(node, dict):
            if node.get('id') == 'status':
                found.append(node)
            for v in node.values():
                walk(v)
        elif isinstance(node, list):
            for v in node:
                walk(v)
    walk(layout)
    return found[0]


def status_body(helper, profile):
    """text.status.body of `profile` in a generated appearance.js."""
    start = helper.index(f'"{profile}"')
    text = helper[start:]
    section = text[text.index('"text"'):]
    status = section[section.index('"status": {'):]
    return int(re.search(r'"body":\s*(\d+)', status).group(1))


class AppearanceLocal(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.home = Path(self.tmp.name).resolve() / 'app'
        self.home.mkdir()
        (self.home / 'appearance.local.json').write_text(json.dumps(LOCAL))
        self.out = contextlib.redirect_stdout(io.StringIO())
        self.out.__enter__()

    def tearDown(self):
        self.out.__exit__(None, None, None)
        self.tmp.cleanup()

    def layout(self):
        return json.loads((self.home / 'layouts/PA-Advanced.json').read_text())

    def test_install_applies_it_and_update_is_not_blocked(self):
        installer.install(self.home, apply=True)
        helper = (self.home / 'mods/prodsovet/appearance.js').read_text()
        self.assertEqual(status_body(helper, 'PA-Advanced'), 13)
        self.assertEqual(status_body(helper, 'PA-Light'), sync.validate(json.loads((ROOT / 'appearance_profiles.json').read_text()))['PA-Light']['text']['status']['body'])
        self.assertEqual(status_block(self.layout())['size'], {'px': 26})
        # The next update sees no hand edit and keeps the personal look.
        installer.update(self.home, apply=True)
        self.assertEqual(status_body((self.home / 'mods/find/appearance.js').read_text(), 'PA-Advanced'), 13)
        self.assertEqual(status_block(self.layout())['size'], {'px': 26})

    def fonts(self, name):
        layout = json.loads((self.home / f'layouts/{name}.json').read_text())
        return {k: layout[k] for k in ('font', 'font_size', 'ui_font') if k in layout}

    def editor(self):
        helper = (self.home / 'mods/file-tab/appearance.js').read_text()
        return re.findall(r'"editor": (null|"[^"]*")', helper)

    def test_the_package_look_leaves_fonts_to_settings(self):
        installer.install(self.home, apply=True)
        for name in ('PA-Light', 'PA-Advanced'):
            self.assertEqual(self.fonts(name), {})
        self.assertEqual(self.editor(), ['null', 'null'])

    def test_a_font_set_in_the_local_file_wins_even_when_it_is_the_default(self):
        fonts = {'terminal': 'JetBrains Mono', 'terminalSize': 20, 'editor': 'JetBrains Mono'}
        (self.home / 'appearance.local.json').write_text(json.dumps({'PA-Advanced': {'fonts': fonts}}))
        installer.install(self.home, apply=True)
        self.assertEqual(self.fonts('PA-Advanced'), {'font': 'JetBrains Mono', 'font_size': 20})
        self.assertEqual(self.editor(), ['null', '"JetBrains Mono"'])
        self.assertEqual(sync.apply(self.home, self.home / 'appearance_profiles.json'), [])

    def test_an_installed_bound_layout_is_released_and_keeps_its_theme(self):
        installer.install(self.home, apply=True)
        # What an earlier release installed: fonts in the layout, recorded as the package's own.
        path = self.home / 'layouts/PA-Advanced.json'
        bound = dict(self.layout(), font='JetBrains Mono', font_size=14, ui_font='Avenir Next')
        path.write_text(json.dumps(bound))
        receipt_path = self.home / installer.RECEIPT
        receipt = json.loads(receipt_path.read_text())
        receipt['files']['layouts/PA-Advanced.json'] = installer.digest(path.read_bytes())
        receipt_path.write_text(json.dumps(receipt))
        path.write_text(json.dumps(dict(bound, theme='graphite')))
        installer.update(self.home, apply=True)
        sync.apply(self.home, self.home / 'appearance_profiles.json')
        self.assertEqual(self.fonts('PA-Advanced'), {})
        self.assertEqual(self.layout()['theme'], 'graphite')

    def test_layouts_keep_the_package_digest(self):
        installer.install(self.home, apply=True)
        receipt = json.loads((self.home / installer.RECEIPT).read_text())
        package = installer.digest((ROOT / 'layouts/PA-Advanced.json').read_bytes())
        self.assertEqual(receipt['files']['layouts/PA-Advanced.json'], package)
        self.assertNotEqual(receipt['files']['mods/prodsovet/appearance.js'],
                            installer.digest((ROOT / 'mods/prodsovet/appearance.js').read_bytes()))

    def test_a_typo_is_refused_and_the_package_look_stays(self):
        (self.home / 'appearance.local.json').write_text(json.dumps({'PA-Advanced': {'text': {'statuss': {'body': 13}}}}))
        installer.install(self.home, apply=True)
        self.assertEqual((self.home / 'mods/prodsovet/appearance.js').read_bytes(), (ROOT / 'mods/prodsovet/appearance.js').read_bytes())
        with self.assertRaisesRegex(ValueError, 'unknown field PA-Advanced.text.statuss'):
            sync.plan(self.home, self.home / 'appearance_profiles.json')

    def test_wrong_type_and_unknown_block(self):
        base = {'text': {'status': {'body': 10}}}
        with self.assertRaisesRegex(ValueError, 'wrong type'):
            sync.overlay(base, {'text': {'status': {'body': '13'}}}, 'P')
        (self.home / 'appearance.local.json').write_text(json.dumps({'PA-Advanced': {'blocks': {'nowhere': 30}}}))
        installer.install(self.home, apply=True)
        with self.assertRaisesRegex(ValueError, 'no sized block nowhere'):
            sync.plan(self.home, self.home / 'appearance_profiles.json')


if __name__ == '__main__':
    unittest.main()
