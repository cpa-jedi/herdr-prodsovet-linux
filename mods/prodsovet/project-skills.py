#!/usr/bin/env python3
"""Read Claude Code skill lists and atomically update skillOverrides in settings.local.json.

JSON request in argv[1]; never interprets a shell string and never reads credentials.
"""
import json
import os
import re
import stat
import sys
import tempfile

MAX_SKILL_BYTES = 64 * 1024
MAX_SETTINGS_BYTES = 1024 * 1024
VALID_ACTIONS = {'on', 'user-invocable-only', 'off'}
FRONTMATTER_RE = re.compile(r'^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)')


def extract_frontmatter(raw_bytes):
    text = raw_bytes.decode('utf-8', errors='replace')
    if text.startswith('\ufeff'):
        text = text[1:]
    match = FRONTMATTER_RE.match(text)
    if not match:
        return ''
    return match.group(0)[:4096]


def scan_skills(skills_dir, scope):
    items = []
    if not skills_dir or not os.path.isdir(skills_dir):
        return items
    try:
        entries = list(os.scandir(skills_dir))
    except OSError:
        return items
    for entry in sorted(entries, key=lambda e: e.name):
        if entry.name.startswith('.'):
            continue
        try:
            if not entry.is_dir(follow_symlinks=True):
                continue
        except OSError:
            continue
        skill_md = os.path.join(entry.path, 'SKILL.md')
        try:
            if not os.path.isfile(skill_md):
                continue
            with open(skill_md, 'rb') as fh:
                raw = fh.read(MAX_SKILL_BYTES)
        except OSError:
            continue
        items.append({
            'dir': entry.name,
            'scope': scope,
            'frontmatter': extract_frontmatter(raw),
        })
    return items


def validate_abs_dir(value, label):
    if not isinstance(value, str) or not os.path.isabs(value) or '\0' in value:
        raise ValueError(f'{label}: expected absolute path')
    return os.path.normpath(value)


def settings_paths(project_root):
    claude_dir = os.path.join(project_root, '.claude')
    settings_file = os.path.join(claude_dir, 'settings.local.json')
    return claude_dir, settings_file


def read_settings(project_root):
    claude_dir, settings_file = settings_paths(project_root)
    if os.path.islink(claude_dir) or os.path.islink(settings_file):
        return None, 'symlink', 'settings.local.json is a symlink; refusing to modify it.'
    if not os.path.exists(settings_file):
        return None, None, None
    try:
        info = os.lstat(settings_file)
        if not stat.S_ISREG(info.st_mode):
            return None, 'unreadable', 'settings.local.json is not a regular file.'
        if info.st_size > MAX_SETTINGS_BYTES:
            return None, 'unreadable', 'settings.local.json exceeds 1 MiB limit.'
        with open(settings_file, 'rb') as fh:
            raw = fh.read(MAX_SETTINGS_BYTES + 1)
        if len(raw) > MAX_SETTINGS_BYTES:
            return None, 'unreadable', 'settings.local.json exceeds 1 MiB limit.'
        return raw.decode('utf-8'), None, None
    except (OSError, UnicodeDecodeError) as exc:
        return None, 'unreadable', str(exc)


def parse_settings(text):
    if text is None:
        return 'missing', {}, None
    if not text.strip():
        return 'corrupt', None, 'invalid-json'
    try:
        data = json.loads(text)
    except ValueError:
        return 'corrupt', None, 'invalid-json'
    if not isinstance(data, dict):
        return 'corrupt', None, 'invalid-root'
    if 'skillOverrides' in data and not isinstance(data['skillOverrides'], dict):
        return 'corrupt', None, 'invalid-skill-overrides'
    return 'ok', data, None


def load_action(req):
    home = req.get('home')
    project_root = validate_abs_dir(req.get('projectRoot'), 'projectRoot')
    user_skills = []
    if isinstance(home, str) and os.path.isabs(home) and '\0' not in home:
        user_skills = scan_skills(os.path.join(os.path.normpath(home), '.claude', 'skills'), 'user')
    project_skills = scan_skills(os.path.join(project_root, '.claude', 'skills'), 'project')
    settings_text, settings_error, settings_message = read_settings(project_root)
    return {
        'ok': True,
        'projectRoot': project_root,
        'userSkills': user_skills,
        'projectSkills': project_skills,
        'settingsText': settings_text,
        'settingsError': settings_error,
        'settingsMessage': settings_message,
    }


def write_action(req):
    project_root = validate_abs_dir(req.get('projectRoot'), 'projectRoot')
    if not os.path.isdir(project_root):
        return {'ok': False, 'error': 'missing-project', 'message': 'Project folder does not exist.'}
    changes = req.get('changes')
    if not isinstance(changes, dict):
        raise ValueError('changes must be an object')
    for name, mode in changes.items():
        if not isinstance(name, str) or not name.strip() or '\r' in name or '\n' in name or '\0' in name:
            raise ValueError(f'Invalid skill name: {name!r}')
        if mode not in VALID_ACTIONS:
            raise ValueError(f'Invalid skill override mode: {mode!r}')

    claude_dir, settings_file = settings_paths(project_root)
    raw_text, read_err, read_msg = read_settings(project_root)
    if read_err:
        return {'ok': False, 'error': read_err, 'message': read_msg}

    status, data, parse_err = parse_settings(raw_text)
    if status == 'corrupt':
        return {
            'ok': False,
            'error': 'corrupt',
            'message': f'settings.local.json is invalid ({parse_err}); file was left untouched.',
        }

    next_data = dict(data)
    next_overrides = dict(data.get('skillOverrides', {})) if 'skillOverrides' in data else {}
    modified = False

    for name, mode in changes.items():
        if mode == 'on':
            if name in next_overrides:
                del next_overrides[name]
                modified = True
        else:
            if next_overrides.get(name) != mode:
                next_overrides[name] = mode
                modified = True

    if not next_overrides:
        if 'skillOverrides' in next_data:
            del next_data['skillOverrides']
            modified = True
    else:
        next_data['skillOverrides'] = next_overrides

    if status == 'missing' and not next_data:
        return {'ok': True, 'changed': False, 'settingsText': None}
    if not modified:
        return {'ok': True, 'changed': False, 'settingsText': raw_text}

    next_text = json.dumps(next_data, indent=2, ensure_ascii=False) + '\n'
    if len(next_text.encode('utf-8')) > MAX_SETTINGS_BYTES:
        return {'ok': False, 'error': 'too-large', 'message': 'settings.local.json would exceed 1 MiB limit.'}

    existing_mode = None
    if os.path.exists(settings_file):
        try:
            existing_mode = stat.S_IMODE(os.lstat(settings_file).st_mode)
        except OSError:
            existing_mode = None

    os.makedirs(claude_dir, exist_ok=True)
    # Re-check symlink right after ensuring directory exists.
    if os.path.islink(claude_dir) or os.path.islink(settings_file):
        return {'ok': False, 'error': 'symlink', 'message': 'settings.local.json is a symlink; refusing to modify it.'}

    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile(
            mode='w',
            encoding='utf-8',
            newline='\n',
            dir=claude_dir,
            prefix='.settings.local.',
            suffix='.tmp',
            delete=False,
        ) as tmp:
            tmp_path = tmp.name
            tmp.write(next_text)
            tmp.flush()
            os.fsync(tmp.fileno())
        if os.name != 'nt' and existing_mode is not None:
            os.chmod(tmp_path, existing_mode)
        os.replace(tmp_path, settings_file)
        tmp_path = None
    except OSError as exc:
        return {'ok': False, 'error': 'write', 'message': str(exc)}
    finally:
        if tmp_path is not None:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass

    return {'ok': True, 'changed': True, 'settingsText': next_text}


def operate(req):
    action = req.get('action')
    if action == 'load':
        return load_action(req)
    if action == 'write':
        return write_action(req)
    raise ValueError(f'Unknown action: {action!r}')


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    try:
        payload = json.loads(sys.argv[1])
        result = operate(payload)
        print(json.dumps(result, ensure_ascii=False))
        if not result.get('ok'):
            sys.exit(1)
    except Exception as error:
        print(json.dumps({'ok': False, 'error': 'error', 'message': str(error)}, ensure_ascii=False))
        sys.exit(1)
