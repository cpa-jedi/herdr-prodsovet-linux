"""Windows and Linux system actions for the ProdAdvice mods: clipboard text,
opening a file or link, showing a file in the file manager. JSON request in
argv[1], one JSON line out. Never runs a shell string.
Windows uses the Windows API directly. Linux uses Herdr's built-in clipboard
and open_url for https:// links; system.py opens local files and app links via
xdg-open (with gio open fallback), reveals items via the freedesktop
FileManager1 D-Bus interface (Nautilus, Nemo, Dolphin, Caja, Thunar), and keeps
wl-clipboard/xclip/xsel only as a fallback when no persistent mod view exists.
macOS does these with pbcopy, pbpaste and open, so nothing here runs there."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

CF_UNICODETEXT = 13
GMEM_MOVEABLE = 0x0002
# Opening these would run them rather than show them.
RUNNABLE = {'.exe', '.com', '.bat', '.cmd', '.vbs', '.vbe', '.js', '.jse', '.wsf', '.wsh', '.ps1', '.psm1',
            '.msi', '.msp', '.msc', '.scr', '.cpl', '.hta', '.pif', '.lnk', '.url', '.reg', '.appref-ms',
            '.application', '.jar', '.py', '.pyw'}
LINKS = ('http://', 'https://', 'vscode://', 'obsidian://')


def api():
    import ctypes
    from ctypes import wintypes
    user32 = ctypes.WinDLL('user32', use_last_error=True)
    kernel32 = ctypes.WinDLL('kernel32', use_last_error=True)
    user32.OpenClipboard.argtypes = [wintypes.HWND]
    user32.OpenClipboard.restype = wintypes.BOOL
    user32.CloseClipboard.restype = wintypes.BOOL
    user32.EmptyClipboard.restype = wintypes.BOOL
    user32.IsClipboardFormatAvailable.argtypes = [wintypes.UINT]
    user32.IsClipboardFormatAvailable.restype = wintypes.BOOL
    user32.GetClipboardData.argtypes = [wintypes.UINT]
    user32.GetClipboardData.restype = wintypes.HANDLE
    user32.SetClipboardData.argtypes = [wintypes.UINT, wintypes.HANDLE]
    user32.SetClipboardData.restype = wintypes.HANDLE
    kernel32.GlobalAlloc.argtypes = [wintypes.UINT, ctypes.c_size_t]
    kernel32.GlobalAlloc.restype = wintypes.HGLOBAL
    kernel32.GlobalLock.argtypes = [wintypes.HGLOBAL]
    kernel32.GlobalLock.restype = ctypes.c_void_p
    kernel32.GlobalUnlock.argtypes = [wintypes.HGLOBAL]
    kernel32.GlobalUnlock.restype = wintypes.BOOL
    kernel32.GlobalFree.argtypes = [wintypes.HGLOBAL]
    kernel32.GlobalFree.restype = wintypes.HGLOBAL
    return ctypes, user32, kernel32


class Clipboard:
    """Another program may hold the clipboard for a moment: retry briefly."""

    def __enter__(self):
        self.ctypes, self.user32, self.kernel32 = api()
        for _ in range(50):
            if self.user32.OpenClipboard(None):
                return self
            time.sleep(0.02)
        raise ValueError('Буфер обмена занят другой программой')

    def __exit__(self, *_):
        self.user32.CloseClipboard()


def clipboard_get():
    with Clipboard() as c:
        if not c.user32.IsClipboardFormatAvailable(CF_UNICODETEXT):
            return None
        handle = c.user32.GetClipboardData(CF_UNICODETEXT)
        if not handle:
            return None
        pointer = c.kernel32.GlobalLock(handle)
        if not pointer:
            return None
        try:
            return c.ctypes.wstring_at(pointer)
        finally:
            c.kernel32.GlobalUnlock(handle)


def clipboard_set(text):
    if not isinstance(text, str):
        raise ValueError('Нужен текст')
    data = text.encode('utf-16-le') + b'\0\0'
    with Clipboard() as c:
        handle = c.kernel32.GlobalAlloc(GMEM_MOVEABLE, len(data))
        if not handle:
            raise ValueError('Не хватило памяти для буфера обмена')
        pointer = c.kernel32.GlobalLock(handle)
        if not pointer:
            c.kernel32.GlobalFree(handle)
            raise ValueError('Не удалось записать буфер обмена')
        c.ctypes.memmove(pointer, data, len(data))
        c.kernel32.GlobalUnlock(handle)
        c.user32.EmptyClipboard()
        # On success the clipboard owns the memory; free it only on failure.
        if not c.user32.SetClipboardData(CF_UNICODETEXT, handle):
            c.kernel32.GlobalFree(handle)
            raise ValueError('Не удалось записать буфер обмена')


def local_path(value):
    if not isinstance(value, str) or '\0' in value or not os.path.isabs(value):
        raise ValueError('Нужен абсолютный путь')
    path = os.path.normpath(value)
    if not os.path.lexists(path):
        raise ValueError('Файл не найден')
    return path


def open_target(target):
    if not isinstance(target, str) or '\0' in target:
        raise ValueError('Нечего открывать')
    if target.lower().startswith(LINKS):
        os.startfile(target)
        return
    path = local_path(target)
    if not os.path.isdir(path) and os.path.splitext(path)[1].lower() in RUNNABLE:
        raise ValueError('Программы и скрипты не запускаются отсюда. Используйте «Показать в Проводнике».')
    os.startfile(path)


def reveal(value):
    """Explorer with the item selected (an open window of that folder is reused)."""
    import ctypes
    path = local_path(value)
    ole32 = ctypes.WinDLL('ole32')
    shell32 = ctypes.WinDLL('shell32')
    shell32.ILCreateFromPathW.argtypes = [ctypes.c_wchar_p]
    shell32.ILCreateFromPathW.restype = ctypes.c_void_p
    shell32.SHOpenFolderAndSelectItems.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_void_p, ctypes.c_uint]
    shell32.SHOpenFolderAndSelectItems.restype = ctypes.c_long
    shell32.ILFree.argtypes = [ctypes.c_void_p]
    ole32.CoInitialize(None)
    item = shell32.ILCreateFromPathW(path)
    if not item:
        raise ValueError('Проводник не нашёл этот путь')
    try:
        result = shell32.SHOpenFolderAndSelectItems(item, 0, None, 0)
    finally:
        shell32.ILFree(item)
    if result != 0:
        raise ValueError(f'Проводник не открылся (код {result & 0xFFFFFFFF:#x})')


# ── Linux ──
# Opening these with xdg-open could run them (a .desktop launcher, an AppImage,
# a script with a handler) rather than show them.
LINUX_RUNNABLE = {'.desktop', '.appimage', '.run', '.bin', '.sh', '.bash', '.zsh', '.fish', '.csh', '.ksh',
                  '.py', '.pyw', '.pl', '.rb', '.php', '.jar', '.exe', '.msi', '.bat', '.cmd', '.ps1',
                  '.deb', '.rpm', '.snap', '.flatpak', '.flatpakref', '.flatpakrepo'}
NO_CLIPBOARD = 'Нужна программа для буфера обмена: sudo apt install xclip (X11) или wl-clipboard (Wayland)'


def clipboard_programs(write):
    """Commands for the session's clipboard, the session's own kind first."""
    wayland = [['wl-copy'] if write else ['wl-paste', '--no-newline']]
    x11 = [['xclip', '-selection', 'clipboard', '-in' if write else '-out'],
           ['xsel', '--clipboard', '--input' if write else '--output']]
    order = wayland + x11 if os.environ.get('WAYLAND_DISPLAY') else x11 + wayland
    return [c for c in order if shutil.which(c[0])]


def linux_clipboard_get():
    for command in clipboard_programs(False):
        try:
            r = subprocess.run(command, stdin=subprocess.DEVNULL, capture_output=True, timeout=5)
        except (OSError, subprocess.TimeoutExpired):
            continue
        if r.returncode == 0:
            return r.stdout.decode('utf-8', 'replace')
    return None


def linux_clipboard_set(text):
    if not isinstance(text, str):
        raise ValueError('Нужен текст')
    commands = clipboard_programs(True)
    if not commands:
        raise ValueError(NO_CLIPBOARD)
    for command in commands:
        # xclip, xsel and wl-copy stay behind to serve the clipboard: give them
        # no pipe to hold, or this script would wait for them.
        try:
            r = subprocess.run(command, input=text.encode('utf-8'), stdout=subprocess.DEVNULL,
                               stderr=subprocess.DEVNULL, timeout=5)
        except (OSError, subprocess.TimeoutExpired):
            continue
        if r.returncode == 0:
            return
    raise ValueError('Не удалось записать буфер обмена')


def linux_launch(item):
    """Opens a file, folder or allowed URI via xdg-open, falling back to gio open."""
    if shutil.which('xdg-open'):
        try:
            proc = subprocess.Popen(
                ['xdg-open', item],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                start_new_session=True,
            )
            try:
                if proc.wait(timeout=2) == 0:
                    return
            except subprocess.TimeoutExpired:
                return
        except OSError:
            pass
    elif not shutil.which('gio'):
        raise ValueError('Нужен xdg-open или gio: sudo apt install xdg-utils libglib2.0-bin')
    if shutil.which('gio'):
        r = subprocess.run(['gio', 'open', item], stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=5)
        if r.returncode == 0:
            return
        detail = (r.stderr or r.stdout or '').strip()
        raise ValueError(detail or f'Не удалось открыть ({r.returncode})')
    raise ValueError('Не удалось открыть через xdg-open; установите gio (libglib2.0-bin)')


def linux_open(target):
    if not isinstance(target, str) or '\0' in target:
        raise ValueError('Нечего открывать')
    if target.lower().startswith(LINKS):
        linux_launch(target)
        return
    path = local_path(target)
    if not os.path.isdir(path) and (os.path.splitext(path)[1].lower() in LINUX_RUNNABLE or os.access(path, os.X_OK)):
        raise ValueError('Программы и скрипты не запускаются отсюда. Используйте «Показать в папке».')
    linux_launch(path)


def linux_reveal(value):
    """The file manager with the item selected, through the freedesktop
    FileManager1 interface; without it, the folder that holds the item."""
    path = local_path(value)
    if shutil.which('dbus-send'):
        r = subprocess.run(['dbus-send', '--session', '--print-reply', '--dest=org.freedesktop.FileManager1',
                            '--type=method_call', '/org/freedesktop/FileManager1',
                            'org.freedesktop.FileManager1.ShowItems', 'array:string:' + Path(path).as_uri(), 'string:'],
                           stdin=subprocess.DEVNULL, capture_output=True, timeout=10)
        if r.returncode == 0:
            return
    linux_launch(path if os.path.isdir(path) else os.path.dirname(path))


def restore_token_path():
    base = os.environ.get('XDG_RUNTIME_DIR')
    if base and os.path.isdir(base) and os.access(base, os.W_OK):
        return Path(base) / 'herdr-clipboard-restore.id'
    uid = os.getuid() if hasattr(os, 'getuid') else 'user'
    return Path(tempfile.gettempdir()) / f'herdr-clipboard-restore-{uid}.id'


def write_restore_token(req_id):
    path = restore_token_path()
    if path.is_symlink():
        return None
    try:
        flags = os.O_WRONLY | os.O_CREAT | os.O_TRUNC | getattr(os, 'O_NOFOLLOW', 0)
        fd = os.open(path, flags, 0o600)
        try:
            os.write(fd, req_id.encode('utf-8'))
        finally:
            os.close(fd)
        return path
    except OSError:
        return None


def is_restore_token_current(path, req_id):
    if not path or path.is_symlink():
        return False
    try:
        flags = os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0)
        fd = os.open(path, flags)
        try:
            return os.read(fd, 128).decode('utf-8', 'replace') == req_id
        finally:
            os.close(fd)
    except OSError:
        return False


def run(request):
    linux = sys.platform.startswith('linux')
    action = request.get('action')
    if action == 'clipboard-get':
        return {'text': linux_clipboard_get() if linux else clipboard_get()}
    if action == 'clipboard-set':
        delay = request.get('delay') or 0
        if not isinstance(delay, (int, float)) or not 0 <= delay <= 10:
            raise ValueError('Неверная задержка')
        expected = request.get('expected')
        req_id = request.get('id')
        token_path = write_restore_token(str(req_id)) if (linux and req_id and delay > 0) else None
        time.sleep(delay)
        if linux and expected is not None:
            if req_id and token_path and not is_restore_token_current(token_path, str(req_id)):
                return {}
            if not clipboard_programs(True) or linux_clipboard_get() != expected:
                return {}
        (linux_clipboard_set if linux else clipboard_set)(request.get('text'))
        return {}
    if action == 'open':
        (linux_open if linux else open_target)(request.get('target'))
        return {}
    if action == 'reveal':
        (linux_reveal if linux else reveal)(request.get('path'))
        return {}
    raise ValueError('Неизвестное действие')


def main():
    # The answer carries Russian text; Herdr reads it as UTF-8.
    sys.stdout.reconfigure(encoding='utf-8')
    try:
        if sys.platform != 'win32' and not sys.platform.startswith('linux'):
            raise ValueError('system.py нужен только на Windows и Linux')
        print(json.dumps(run(json.loads(sys.argv[1])), ensure_ascii=False))
    except Exception as error:
        print(json.dumps({'error': str(error)}, ensure_ascii=False))
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
