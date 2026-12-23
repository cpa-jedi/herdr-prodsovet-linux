#!/usr/bin/env python3
"""Read Claude Code skill lists and atomically update skillOverrides in settings.local.json.

JSON request in argv[1]; never interprets a shell string, never reads credentials,
never follows symlinks outside the allowed directory trees, and returns only skill
names and skillOverrides.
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
NAME_LINE_RE = re.compile(r'^name[ \t]*:[ \t]*(.*)$')
TRAILING_COMMENT_RE = re.compile(r'[ \t]+#.*$')
BLOCK_SCALARS = {'|', '>', '|-', '>-', '|+', '>+'}
O_NOFOLLOW = getattr(os, 'O_NOFOLLOW', 0)


def _reject_json_constant(token):
    raise ValueError(f'Invalid JSON constant: {token}')


def _is_within_real(target, root_real):
    try:
        target_real = os.path.normcase(os.path.realpath(target))
        root_norm = os.path.normcase(root_real)
        return os.path.commonpath([root_norm, target_real]) == root_norm
    except ValueError:
        return False


def _has_symlink_component(base, *parts):
    cur = base
    for part in parts:
        cur = os.path.join(cur, part)
        if os.path.islink(cur):
            return True
    return False


def _open_regular_nofollow(file_path, max_bytes):
    flags = os.O_RDONLY | O_NOFOLLOW
    if hasattr(os, 'O_BINARY'):
        flags |= os.O_BINARY
    fd = os.open(file_path, flags)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode):
            return None, 'not-regular', info.st_size
        if max_bytes is not None and info.st_size > max_bytes:
            return None, 'too-large', info.st_size
        chunks = []
        total = 0
        limit = (max_bytes + 1) if max_bytes is not None else None
        while True:
            want = 65536 if limit is None else min(65536, limit - total)
            if want <= 0:
                break
            chunk = os.read(fd, want)
            if not chunk:
                break
            chunks.append(chunk)
            total += len(chunk)
        data = b''.join(chunks)
        if max_bytes is not None and len(data) > max_bytes:
            return None, 'too-large', len(data)
        return data, None, len(data)
    finally:
        os.close(fd)


def _read_skill_prefix(file_path, max_bytes):
    flags = os.O_RDONLY | O_NOFOLLOW
    if hasattr(os, 'O_BINARY'):
        flags |= os.O_BINARY
    fd = os.open(file_path, flags)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode):
            return None
        chunks = []
        total = 0
        while total < max_bytes:
            chunk = os.read(fd, min(65536, max_bytes - total))
            if not chunk:
                break
            chunks.append(chunk)
            total += len(chunk)
        return b''.join(chunks)
    finally:
        os.close(fd)


def parse_frontmatter_name(raw_bytes, fallback_dir):
    fallback = fallback_dir.strip() if isinstance(fallback_dir, str) else ''
    if not raw_bytes:
        return fallback
    text = raw_bytes.decode('utf-8', errors='replace')
    if text.startswith('\ufeff'):
        text = text[1:]
    match = FRONTMATTER_RE.match(text)
    if not match:
        return fallback
    for line in match.group(1).splitlines():
        m = NAME_LINE_RE.match(line)
        if not m:
            continue
        val = m.group(1).strip()
        if not val:
            return fallback
        if val[0] in ('"', "'"):
            quote = val[0]
            end = val.find(quote, 1)
            if end > 1 and re.sub(r'^#.*$', '', val[end + 1:].strip()) == '':
                val = val[1:end].strip()
            else:
                return fallback
        else:
            val = TRAILING_COMMENT_RE.sub('', val).strip()
            if val in BLOCK_SCALARS:
                return fallback
        if not val or '\r' in val or '\n' in val or '\0' in val:
            return fallback
        return val
    return fallback


def scan_skills(base_dir, scope):
    items = []
    if not base_dir or not os.path.isdir(base_dir):
        return items
    if _has_symlink_component(base_dir, '.claude', 'skills'):
        return items
    base_real = os.path.realpath(base_dir)
    skills_dir = os.path.join(base_dir, '.claude', 'skills')
    if not os.path.isdir(skills_dir):
        return items
    skills_real = os.path.realpath(skills_dir)
    if not _is_within_real(skills_real, base_real):
        return items
    try:
        entries = list(os.scandir(skills_dir))
    except OSError:
        return items
    for entry in sorted(entries, key=lambda e: e.name):
        if entry.name.startswith('.'):
            continue
        try:
            if entry.is_symlink() or not entry.is_dir(follow_symlinks=False):
                continue
        except OSError:
            continue
        if not _is_within_real(entry.path, skills_real):
            continue
        skill_md = os.path.join(entry.path, 'SKILL.md')
        try:
            if os.path.islink(skill_md):
                continue
            info = os.lstat(skill_md)
            if not stat.S_ISREG(info.st_mode):
                continue
            if not _is_within_real(skill_md, skills_real):
                continue
            raw = _read_skill_prefix(skill_md, MAX_SKILL_BYTES)
            if raw is None:
                continue
        except OSError:
            continue
        name = parse_frontmatter_name(raw, entry.name)
        if not name:
            continue
        items.append({
            'name': name,
            'dir': entry.name,
            'scope': scope,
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
    if _has_symlink_component(project_root, '.claude', 'settings.local.json'):
        return None, 'symlink', 'settings.local.json is a symlink; refusing to modify it.'
    if not os.path.exists(settings_file):
        return None, None, None
    project_real = os.path.realpath(project_root)
    if not _is_within_real(claude_dir, project_real) or not _is_within_real(settings_file, project_real):
        return None, 'symlink', 'settings.local.json escapes project folder; refusing to modify it.'
    try:
        raw, err, _size = _open_regular_nofollow(settings_file, MAX_SETTINGS_BYTES)
        if err == 'not-regular':
            return None, 'unreadable', 'settings.local.json is not a regular file.'
        if err == 'too-large':
            return None, 'unreadable', 'settings.local.json exceeds 1 MiB limit.'
        return raw.decode('utf-8'), None, None
    except OSError as exc:
        if exc.errno == 40:  # ELOOP on O_NOFOLLOW
            return None, 'symlink', 'settings.local.json is a symlink; refusing to modify it.'
        return None, 'unreadable', str(exc)
    except UnicodeDecodeError as exc:
        return None, 'unreadable', str(exc)


def parse_settings(text):
    if text is None:
        return 'missing', {}, None
    if not text.strip():
        return 'corrupt', None, 'invalid-json'
    try:
        data = json.loads(text, parse_constant=_reject_json_constant)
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
        user_skills = scan_skills(os.path.normpath(home), 'user')
    project_skills = scan_skills(project_root, 'project')
    settings_text, settings_error, settings_message = read_settings(project_root)
    if settings_error:
        return {
            'ok': True,
            'projectRoot': project_root,
            'userSkills': user_skills,
            'projectSkills': project_skills,
            'settingsStatus': 'error',
            'skillOverrides': {},
            'settingsError': settings_error,
            'settingsMessage': settings_message,
        }
    status, data, parse_err = parse_settings(settings_text)
    if status == 'corrupt':
        return {
            'ok': True,
            'projectRoot': project_root,
            'userSkills': user_skills,
            'projectSkills': project_skills,
            'settingsStatus': 'corrupt',
            'skillOverrides': {},
            'settingsError': parse_err,
            'settingsMessage': f'settings.local.json is invalid ({parse_err}).',
        }
    overrides = dict(data.get('skillOverrides', {})) if 'skillOverrides' in data else {}
    return {
        'ok': True,
        'projectRoot': project_root,
        'userSkills': user_skills,
        'projectSkills': project_skills,
        'settingsStatus': status,
        'skillOverrides': overrides,
        'settingsError': None,
        'settingsMessage': None,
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
        return {'ok': True, 'changed': False, 'skillOverrides': {}}
    if not modified:
        return {'ok': True, 'changed': False, 'skillOverrides': next_overrides}

    try:
        next_text = json.dumps(next_data, indent=2, ensure_ascii=False, allow_nan=False) + '\n'
    except ValueError as exc:
        return {'ok': False, 'error': 'corrupt', 'message': f'Invalid JSON value: {exc}'}
    if len(next_text.encode('utf-8')) > MAX_SETTINGS_BYTES:
        return {'ok': False, 'error': 'too-large', 'message': 'settings.local.json would exceed 1 MiB limit.'}

    existing_mode = None
    if os.path.exists(settings_file):
        try:
            existing_mode = stat.S_IMODE(os.lstat(settings_file).st_mode)
        except OSError:
            existing_mode = None

    os.makedirs(claude_dir, exist_ok=True)
    # Re-check symlink and containment right after ensuring directory exists.
    project_real = os.path.realpath(project_root)
    if _has_symlink_component(project_root, '.claude', 'settings.local.json') or not _is_within_real(claude_dir, project_real):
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

    return {'ok': True, 'changed': True, 'skillOverrides': next_overrides}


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
        print(json.dumps(result, ensure_ascii=False, allow_nan=False))
        if not result.get('ok'):
            sys.exit(1)
    except Exception as error:
        print(json.dumps({'ok': False, 'error': 'error', 'message': str(error)}, ensure_ascii=False))
        sys.exit(1)
