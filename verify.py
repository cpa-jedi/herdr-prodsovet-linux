#!/usr/bin/env python3
"""Portable package checks and regression tests. Native checks are a separate step."""
import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parent
read = lambda path: path.read_text(encoding='utf-8')
manifest = json.loads(read(ROOT / 'manifest.json'))
for path in ROOT.rglob('*.json'):
    if '.git' not in path.parts:
        json.loads(read(path))
# Both key files bind the same commands in the same sections.
mac_keys, windows_keys, linux_keys = (json.loads(read(ROOT / name)) for name in ('keys.json', 'keys.windows.json', 'keys.linux.json'))
assert {s: sorted(set(b.values())) for s, b in mac_keys.items()} == {s: sorted(set(b.values())) for s, b in windows_keys.items()}, 'keys.json and keys.windows.json bind different commands'
assert {s: sorted(set(b.values())) for s, b in linux_keys.items()} == {s: sorted(set(b.values())) for s, b in windows_keys.items()}, 'keys.linux.json and keys.windows.json bind different commands'
canonical = read(ROOT / 'mods/my-files/filesystem.js')
for mod in ('file-tab', 'find', 'prodsovet', 'session_fork'):
    assert read(ROOT / f'mods/{mod}/filesystem.js').split('\n', 1)[1] == canonical, mod + ': shared API copy drifted'
helpers = [read(ROOT / 'mods' / name / 'appearance.js') for name in manifest['mods']]
assert len(set(helpers)) == 1, 'Appearance helper copies drifted'
subprocess.run([sys.executable, '-B', str(ROOT / 'sync_appearance.py'), '--check'], check=True)
# Herdr stops a render() after 50 ms; more theme tiles than this and Settings shows "interrupted".
assert len(list((ROOT / 'themes').glob('*.json'))) <= 12, 'More than 12 themes in themes/: put extra ones in extras/themes/'
for path in ROOT.rglob('*'):
    if not path.is_file() or '.git' in path.parts or '__pycache__' in path.parts:
        continue
    assert not path.is_symlink(), f'Unexpected symlink: {path}'
    assert path.name not in {'shared.json','view.json','settings.json','limits.local.json','auth.json'}, f'Private state: {path}'
    if path.suffix in {'.py','.js','.mjs','.json','.md','.html','.svg'}:
        raw = path.read_bytes()
        # Herdr and the installer's digests expect LF files (see .gitattributes).
        assert b'\r\n' not in raw, f'CRLF line endings: {path}'
        text = raw.decode('utf-8')
        # Match actual local user paths, not test fixtures or this scanner's pattern.
        assert not re.search(r'/Users/' + r'daniel(?:/|\b)', text), f'Personal path: {path}'
        assert not re.search(r'(?:gh[pousr]_[A-Za-z0-9]{30,}|sk-ant-[A-Za-z0-9_-]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)', text), f'Credential-shaped data: {path}'
        if path.suffix == '.js':
            for ref in re.findall(r'from [\'"](\.[^\'"]+)[\'"]', text):
                dest = (path.parent / ref).resolve()
                assert path.parent.resolve() in dest.parents and dest.is_file(), f'Invalid import: {path}: {ref}'
# Disallow hardcoded color literals in mod JS files outside generated theme palettes and explicit legacy migration constants.
COLOR_LITERAL_RE = re.compile(r'(?:#[0-9a-fA-F]{3,8}\b|\brgba?\s*\(|\bhsla?\s*\()')
NAMED_COLOR_CALL_RE = re.compile(r'\.(?:bg|text_color|border_color)\(\s*["\'](?:white|black|red|green|blue|gray|grey|transparent|yellow|orange|cyan|magenta|purple)["\']')
COLOR_ALLOWLIST = {
    # Legacy hardcoded layout-palette colors recognized only to clear/reset old layouts back to theme tokens.
    'mods/prodsovet/palette.js': {'OLD_ACCENTS', 'OLD_SELECTIONS', 'OWN_BACKGROUNDS'},
}
for mod in manifest['mods']:
    for js_path in sorted((ROOT / 'mods' / mod).rglob('*.js')):
        if js_path.name == 'appearance.js':
            continue
        rel = js_path.relative_to(ROOT).as_posix()
        allowed_syms = COLOR_ALLOWLIST.get(rel, set())
        for lineno, line in enumerate(read(js_path).splitlines(), 1):
            m = COLOR_LITERAL_RE.search(line) or NAMED_COLOR_CALL_RE.search(line)
            if not m:
                continue
            if any(sym in line for sym in allowed_syms):
                continue
            raise AssertionError(f'Hardcoded color literal in {rel}:{lineno}: {m.group(0)}')
print('Package structure, JSON, module copies and privacy scan: PASS', flush=True)
subprocess.run([sys.executable, '-B', '-m', 'unittest', 'discover', '-s', 'tests', '-p', 'test_*.py'], cwd=ROOT, check=True)
for name in ('test_herdr_files.mjs', 'test_herdr_files_windows.mjs', 'test_herdr_files_ui.mjs', 'test_appearance.mjs', 'test_theme_matrix.mjs', 'test_commit_suggestion.mjs', 'test_projects.mjs', 'test_project_skills.mjs', 'test_tab_drag.mjs', 'test_session_names.mjs', 'test_roles.mjs', 'test_agent_launch.mjs', 'test_waiting.mjs', 'test_limits_ui.mjs', 'test_prompt_preview.mjs', 'test_permission_actions.mjs', 'test_archive.mjs', 'test_md_blocks.mjs', 'test_issues.mjs', 'test_tasks_panel.mjs', 'test_afk.mjs', 'test_file_tab_linux.mjs', 'test_image_preview.mjs', 'test_wayland_linux.mjs'):
    subprocess.run(['node','--experimental-vm-modules',str(ROOT/'tests'/name)], cwd=ROOT, check=True)
print('All package checks passed.')
