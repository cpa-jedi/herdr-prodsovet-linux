// Generated from mods/my-files/filesystem.js; keep copies identical.
// Shared workspace context and disk operations for the personal Herdr mods.
import { spaces, panes, focused, home, shared, setShared, exec, appHome, run, openOverlay, window } from "herdr";
import { L, style } from "./appearance.js";

// ── Platform ──
// macOS keeps its own programs (pbcopy, open, trash). On Windows the same
// actions go through mods/my-files/system.py and file-ops.py. On Linux
// clipboard and https:// links use Herdr's built-in API (when a view context
// is passed), while file ops, Trash, reveal and local/app open use file-ops.py
// and system.py. Commands on another machine (`on`) are Unix commands, as before.
export const onWindows = (on = null) => !on && window()?.platform === "windows";
export const onMac = (on = null) => !on && window()?.platform === "macos";
export const onLinux = (on = null) => !on && window()?.platform === "linux";
const viaSystem = () => onWindows() || onLinux();
// A shortcut as people read it on this platform: shortcut("⌘⇧O", "Ctrl+Shift+S").
export const shortcut = (mac, pc) => onMac() ? mac : pc;
export const thisComputer = () => onMac() ? L("THIS MAC", "ЭТОТ MAC") : L("THIS PC", "ЭТОТ ПК");

// ── Paths ──
// Unix paths use "/". A Windows path (C:\x, \\server\share\x) may use either
// separator; helpers return it with "\" and an upper-case drive letter, the
// way Herdr reports folders on Windows, and compare it without case.
const WINDOWS_PATH = /^(?:[A-Za-z]:(?:[\\/]|$)|[\\/]{2}[^\\/]+[\\/][^\\/]+)/;
export const isWindowsPath = p => typeof p === "string" && WINDOWS_PATH.test(p);
const windowsRoot = p => /^(?:[A-Za-z]:|\\\\[^\\]+\\[^\\]+)/.exec(p)[0] + "\\";
export function native(p) {
  if (!isWindowsPath(p)) return p;
  let s = p.replace(/\//g, "\\").replace(/^[a-z]:/, d => d.toUpperCase());
  s = s.slice(0, 2) + s.slice(2).replace(/\\{2,}/g, "\\");
  const root = windowsRoot(s);
  return s.length <= root.length ? root : s.replace(/\\+$/, "");
}
const folded = p => native(p).toLowerCase();
export const samePath = (a, b) => isWindowsPath(a) || isWindowsPath(b) ? Boolean(a && b) && folded(a) === folded(b) : a === b;
export const isAbsolute = p => typeof p === "string" && (p.startsWith("/") || isWindowsPath(p));
export function basename(p) {
  if (!isWindowsPath(p)) return p?.split("/").filter(Boolean).pop() || "/";
  const s = native(p), root = windowsRoot(s);
  return s.length <= root.length ? root : s.slice(s.lastIndexOf("\\") + 1);
}
export function parent(p) {
  if (!isWindowsPath(p)) return p?.slice(0, p.lastIndexOf("/")) || "/";
  const s = native(p), root = windowsRoot(s), at = s.lastIndexOf("\\");
  return at < root.length ? root : s.slice(0, at);
}
// `name` may be a relative path with "/" (tree keys, ripgrep output).
export function join(p, name) {
  if (!isWindowsPath(p)) return `${p === "/" ? "" : p}/${name}`;
  const s = native(p), rest = String(name).replace(/\//g, "\\");
  return s.endsWith("\\") ? s + rest : `${s}\\${rest}`;
}
export function within(p, root) {
  if (!isWindowsPath(p) && !isWindowsPath(root)) return p === root || p.startsWith(root === "/" ? "/" : root + "/");
  if (!p || !root) return false;
  const a = folded(p), b = folded(root);
  return a === b || a.startsWith(b.endsWith("\\") ? b : b + "\\");
}
// "~" for the home folder in labels.
export function tilde(p) {
  const h = home();
  if (!isWindowsPath(p)) return p === h ? "~" : p?.startsWith(h + "/") ? "~" + p.slice(h.length) : p;
  return samePath(p, h) ? "~" : within(p, h) ? "~" + native(p).slice(native(h).length) : native(p);
}

// ── Programs ──
// Python 3: `python3` on macOS and other machines. On Windows `python3` is
// often the Microsoft Store stub, so the py launcher (or python) is used, in
// UTF-8 mode: the JSON these scripts print carries Russian text.
let windowsPython = null;
export async function python(args, options = {}) {
  if (!onWindows(options.on)) return exec("python3", args, options);
  if (!windowsPython) {
    for (const candidate of [["py", "-3"], ["python"]]) {
      const r = await exec(candidate[0], [...candidate.slice(1), "-c", "import sys; print(sys.version_info[0])"], { timeout: 15000 }).catch(() => null);
      if (r?.code === 0 && r.stdout.trim() === "3") { windowsPython = [...candidate, "-X", "utf8"]; break; }
    }
    if (!windowsPython) throw new Error(L("Python 3 is required: install it from python.org", "Нужен Python 3: установите его с python.org"));
  }
  return exec(windowsPython[0], [...windowsPython.slice(1), ...args], options);
}
async function system(request) {
  const r = await python([`${appHome()}/mods/my-files/system.py`, JSON.stringify(request)], { timeout: 30000 });
  let value;
  try { value = JSON.parse(r.stdout); } catch { throw new Error(r.stderr || L("The system action failed", "Системное действие не выполнено")); }
  if (r.code || value.error) throw new Error(value.error || r.stderr);
  return value;
}
// Clipboard text. `delay` (seconds) writes it later without holding a timer.
const CLIPBOARD_RESTORE_KEY = "clipboard.restore";
const CLIPBOARD_RESTORE_MS = 700;
const CLIPBOARD_RESTORE_MAX_AGE_MS = 5000;
let restoreSeq = 0;
let handledRestoreId = null;

function nextRestoreId() {
  return `${Date.now()}-${++restoreSeq}-${Math.random().toString(36).slice(2, 8)}`;
}

function hasBlock(node, pred) {
  if (!node || typeof node !== "object") return false;
  if (pred(node)) return true;
  return Array.isArray(node.children) && node.children.some(c => hasBlock(c, pred));
}

export function hasPersistentRestoreHost(tree) {
  return hasBlock(tree, n => n?.content?.mod === "prodsovet" && n?.content?.props?.role === "status")
    || hasBlock(tree, n => n?.content?.mod === "my-files");
}

function resolveOriginalClipboard(currentClip) {
  const prev = shared(CLIPBOARD_RESTORE_KEY);
  const now = Date.now();
  if (prev && prev.id && prev.expected === currentClip && now - (prev.at ?? 0) <= CLIPBOARD_RESTORE_MAX_AGE_MS) {
    return prev.restore ?? null;
  }
  return currentClip ?? null;
}

function completeClipboardRestore(id, cx) {
  const cur = shared(CLIPBOARD_RESTORE_KEY);
  if (!cur || cur.id !== id) return;
  setShared(CLIPBOARD_RESTORE_KEY, null);
  if (cur.restore && cur.restore !== cur.expected && cx?.read_from_clipboard?.() === cur.expected) {
    cx.write_to_clipboard(cur.restore);
  }
}

function scheduleClipboardRestore(expected, restore, ready, cx, persistent) {
  const id = nextRestoreId();
  if (restore === expected) {
    // No restore write needed, but still invalidate any previous pending paste timer.
    if (shared(CLIPBOARD_RESTORE_KEY)) setShared(CLIPBOARD_RESTORE_KEY, null);
    handledRestoreId = id;
    return;
  }
  const req = { id, expected, restore: restore || null, at: Date.now() + CLIPBOARD_RESTORE_MS };
  if (!ready && cx?.timer?.after) {
    // Non-popup views stay alive across the delay; claim this id so a mounted
    // root render does not duplicate the timer, and restore only if still current.
    setShared(CLIPBOARD_RESTORE_KEY, req);
    handledRestoreId = id;
    cx.timer.after(CLIPBOARD_RESTORE_MS, (timerCx) => completeClipboardRestore(id, timerCx));
    return;
  }
  if (persistent) {
    setShared(CLIPBOARD_RESTORE_KEY, req);
    return;
  }
  // Popup opened in a layout with no persistent mod view: do not leave a pending
  // request in shared (no live view will clear it), and fall back to system.py's
  // conditional delayed write (reads, compares against `expected`, checks request
  // currency, and skips if no external clipboard tool exists).
  if (shared(CLIPBOARD_RESTORE_KEY)) setShared(CLIPBOARD_RESTORE_KEY, null);
  if (req.restore) {
    system({
      action: "clipboard-set",
      text: req.restore,
      expected,
      id,
      delay: CLIPBOARD_RESTORE_MS / 1000,
    }).catch(() => {});
  }
}

export function processClipboardRestore(cx) {
  const req = shared(CLIPBOARD_RESTORE_KEY);
  if (!req || !req.id || req.id === handledRestoreId) return;
  handledRestoreId = req.id;
  const age = Date.now() - (req.at ?? 0);
  if (age > CLIPBOARD_RESTORE_MAX_AGE_MS) {
    cx?.timer?.after?.(0, () => {
      if (shared(CLIPBOARD_RESTORE_KEY)?.id === req.id) setShared(CLIPBOARD_RESTORE_KEY, null);
    });
    return;
  }
  if (!cx?.timer?.after) return;
  const delay = Math.max(0, (req.at ?? 0) - Date.now());
  cx.timer.after(delay, (timerCx) => completeClipboardRestore(req.id, timerCx));
}

export async function copyText(text, delay = 0, cx = null) {
  if (onLinux() && cx?.write_to_clipboard) {
    const value = String(text);
    if (delay) {
      cx.timer?.after(Math.round(Number(delay) * 1000), (timerCx) => { timerCx.write_to_clipboard(value); });
      return;
    }
    if (shared(CLIPBOARD_RESTORE_KEY)) setShared(CLIPBOARD_RESTORE_KEY, null);
    cx.write_to_clipboard(value);
    return;
  }
  if (viaSystem()) return void await system({ action: "clipboard-set", text, delay });
  const r = await exec("sh", ["-c", `${delay ? `sleep ${Number(delay)}; ` : ""}printf %s "$1" | pbcopy`, "copy", text]);
  if (r.code) throw new Error(r.stderr);
}
export async function readClipboard(cx = null) {
  if (onLinux() && cx?.read_from_clipboard) return cx.read_from_clipboard() ?? null;
  if (viaSystem()) return (await system({ action: "clipboard-get" }).catch(() => null))?.text ?? null;
  const r = await exec("pbpaste", []).catch(() => null);
  return r?.code === 0 ? r.stdout : null;
}
// Type text into an agent's terminal as a paste, then give the clipboard back.
// `ready` runs once the clipboard holds the text (a popup closes itself there):
// everything after it starts its programs at once, so a closed mod copy, which
// cancels what it still awaits, cannot stop the paste or the restore.
export async function pasteInto(terminal, text, ready, cx = null, options = {}) {
  if (onLinux() && cx?.read_from_clipboard && cx?.write_to_clipboard) {
    const value = String(text);
    const original = resolveOriginalClipboard(cx.read_from_clipboard());
    cx.write_to_clipboard(value);
    ready?.();
    run("pane.focus", { terminal });
    run("terminal.paste");
    scheduleClipboardRestore(value, original, ready, cx, Boolean(options?.persistent));
    return;
  }
  const old = await readClipboard(cx);
  await copyText(text, 0, cx);
  ready?.();
  run("pane.focus", { terminal });
  run("terminal.paste");
  if (old) copyText(old, 0.7, cx).catch(() => {});
}
// A local file in its default app, or a web/app link (https:, vscode:, obsidian:).
export async function openExternal(target, cx = null) {
  if (onLinux() && cx?.open_url && /^https?:\/\//i.test(target ?? "")) {
    cx.open_url(target);
    return;
  }
  if (viaSystem()) return void await system({ action: "open", target });
  const r = await exec("open", [target]);
  if (r.code) throw new Error(r.stderr);
}
export const revealLabel = () => onWindows() ? L("Show in Explorer", "Показать в Проводнике") : onLinux() ? L("Show in Folder", "Показать в папке") : L("Reveal in Finder", "Показать в Finder");
export const trashLabel = () => onWindows() ? L("Delete to Recycle Bin…", "В корзину…") : L("Move to Trash…", "В корзину…");

export const fileKey = (file, on = null, space = "") => JSON.stringify([on, space, file]);
function resolveSpaceRoot(s, curRoot, allPanes = null) {
  let cwd = curRoot;
  if (!cwd || (!s.machine && samePath(cwd, home()))) {
    // HOME is provisional until a terminal reaches a project. Once found,
    // keep that root stable across tab switches and later shell navigation.
    const all = allPanes ?? panes();
    const candidates = s.tabs.flatMap(t => all.filter(p => p.tab === t.id && p.terminal && p.cwd));
    const anchor = candidates.find(p => s.machine || !samePath(p.cwd, home()));
    cwd = anchor && s.folder && (s.machine || !samePath(s.folder, home())) && within(anchor.cwd, s.folder)
      ? s.folder : anchor?.cwd || s.folder || candidates[0]?.cwd || (!s.machine ? home() : null);
  }
  return cwd;
}
export function workspace(id, options = {}) {
  const spaceList = options.spaces ?? spaces();
  const s = spaceList.find(s => id ? s.id === id : s.active);
  if (!s) return { space: null, cwd: null, on: null };
  const roots = shared("files.workspace-roots") ?? {};
  const cwd = resolveSpaceRoot(s, roots[s.id], options.panes);
  if (options.persist !== false && cwd && cwd !== roots[s.id]) {
    setShared("files.workspace-roots", { ...roots, [s.id]: cwd });
  }
  return { space: s.id, cwd, on: s.machine ?? null };
}
export function syncWorkspaceRoots(spaceList = spaces(), allPanes = null) {
  const roots = shared("files.workspace-roots") ?? {};
  let next = null;
  let cachedPanes = allPanes;
  for (const s of spaceList) {
    const cur = (next ?? roots)[s.id];
    const needsPanes = !cur || (!s.machine && samePath(cur, home()));
    if (needsPanes && !cachedPanes) cachedPanes = panes();
    const cwd = resolveSpaceRoot(s, cur, cachedPanes);
    if (cwd && cwd !== cur) {
      if (!next) next = { ...roots };
      next[s.id] = cwd;
    }
  }
  if (next) setShared("files.workspace-roots", next);
  return next ?? roots;
}
export function hasPendingWorkspaceRoots(spaceList = spaces(), allPanes = null) {
  const roots = shared("files.workspace-roots") ?? {};
  let cachedPanes = allPanes;
  for (const s of spaceList) {
    const cur = roots[s.id];
    const needsPanes = !cur || (!s.machine && samePath(cur, home()));
    if (needsPanes && !cachedPanes) cachedPanes = panes();
    const cwd = resolveSpaceRoot(s, cur, cachedPanes);
    if (cwd && cwd !== cur) return true;
  }
  return false;
}
// What to call a space: its own name when someone named it; otherwise its
// project root (Herdr would name it after its first terminal's folder, which
// turns into "~" once that tab is a shell at home).
export function spaceLabel(s, options = {}) {
  if (!s || s.named) return s?.name ?? "";
  const root = workspace(s.id, options).cwd;
  if (!root) return s.name;
  return !s.machine && samePath(root, home()) ? "~" : basename(root) || s.name;
}
export function location(options = {}) {
  const w = workspace(undefined, options), browsed = (shared("files.browsed") ?? {})[w.space];
  return { ...w, cwd: browsed || w.cwd };
}
export function browse(cwd, space) {
  setShared("files.browsed", { ...(shared("files.browsed") ?? {}), [space]: cwd });
}
export function newTerminal(place = "tab", id, argv, name) {
  const w = workspace(id);
  if (place === "tab") run("tab.new", { ...(w.space ? { space: w.space } : {}), ...(w.cwd ? { folder: w.cwd } : {}), ...(argv ? { argv } : {}), ...(name ? { name } : {}) });
  else run("terminal.open", { folder: w.cwd, place });
}
export function openFile(file, on = null, space = workspace().space) {
  const live = new Set(spaces().flatMap(s => s.tabs.map(t => t.id)));
  const tab = Object.entries(shared("files.documents") ?? {}).find(([id, d]) => live.has(id) && d.file === file && d.on === on && d.space === space && !d.removed)?.[0];
  if (tab) return run("tab.select", { id: tab });
  run("tab.new", { space, folder: workspace(space).cwd, name: basename(file), mod: "file-tab", props: { file, on, space } });
}
// File icons: Herdr's line icons, or in agency profiles dot-matrix icons
// colored by kind like the page's dashboards. Paths are app-relative.
const KINDS = [
  ["code", /\.(js|mjs|cjs|ts|tsx|jsx|py|rs|go|sh|zsh|rb|swift|kt|java|c|h|cpp|css|scss|html|lua|sql)$/i],
  ["text", /\.(md|mdx|txt|rtf|org|canvas|base)$/i],
  ["data", /\.(json|jsonl|ya?ml|toml|csv|tsv|xml|ini|env|lock|plist)$/i],
  ["media", /\.(png|jpe?g|gif|webp|svg|ico|heic|mp4|mov|webm|mkv|mp3|wav|m4a|ogg|pdf)$/i],
];
const KIND_COLORS = { folder: "ansi4", code: "ansi6", text: "ansi5", data: "ansi3", media: "ansi1" };
export function fileKind(name, dir) {
  if (dir) return "folder";
  return KINDS.find(([, re]) => re.test(name ?? ""))?.[0] ?? "file";
}
export function kindColor(t, kind) {
  const st = safeTheme(t);
  const key = KIND_COLORS[kind];
  return (key && st[key]) || st.muted || st.foreground;
}
export function fileGlyph(t, name, dir) {
  if (!style("agency")) return { path: `mods/my-files/${dir ? "folder" : "file"}.svg`, color: t.muted, size: 14 };
  const kind = fileKind(name, dir);
  return { path: `mods/my-files/px-${kind}.svg`, color: kindColor(t, kind), size: 12 };
}
export function context(path, dir, on, space, action) {
  return { path, dir, on: on ?? null, space, action };
}
export function showMenu(target) {
  openOverlay({ mod: "my-files", kind: "popup", width: 268, height: 506, props: { role: "menu", target } });
}
export function showDialog(target, action) {
  openOverlay({ mod: "my-files", kind: "dialog", width: 500, height: 272, props: { role: "dialog", target: { ...target, action } } });
}
export async function localOperation(request) {
  const result = await python([`${appHome()}/mods/my-files/file-ops.py`, JSON.stringify(request)], { timeout: 600000 });
  let value;
  try { value = JSON.parse(result.stdout); } catch { throw new Error(result.stderr || L("The operation failed", "Не удалось выполнить операцию")); }
  if (result.code || value.error) throw new Error(value.error || result.stderr);
  return value;
}
export function activeDocuments() {
  const live = new Set(panes().filter(p => p.mod === "file-tab").map(p => p.tab));
  return Object.fromEntries(Object.entries(shared("files.documents") ?? {}).filter(([id]) => live.has(id)));
}
export function assertClean(path, on = null) {
  const dirty = Object.values(activeDocuments()).find(d => d.on === on && within(d.file, path) && (d.dirty || d.saving));
  if (dirty) throw new Error(L(`Save the open file first: ${basename(dirty.file)}`, `Сначала сохраните открытый файл: ${basename(dirty.file)}`));
}
export function isLocked(file) {
  const l = shared("files.operation");
  return Boolean(l && Date.now() - l.at < 610000 && within(file, l.path));
}
export async function operation(target, name) {
  if (target.on) throw new Error(L("File changes work only on this computer for now", "Изменение файлов пока доступно только на этом компьютере"));
  if (!onMac() && !onWindows() && !onLinux()) throw new Error(L("These operations are set up for macOS, Windows and Linux", "Эти операции настроены для macOS, Windows и Linux"));
  const action = target.action, destructive = ["rename", "move", "trash"].includes(action);
  const existing = shared("files.operation");
  if (existing && Date.now() - existing.at < 610000) throw new Error(L("Wait for the previous operation to finish", "Дождитесь завершения предыдущей операции"));
  if (destructive) assertClean(target.path);
  setShared("files.operation", { path: target.path, at: Date.now() });
  try {
    const result = await localOperation({ action, path: target.path, name, destination: target.destination });
    if (result.kind === "move" || result.kind === "trash") {
      const docs = activeDocuments();
      for (const [id, d] of Object.entries(docs)) {
        if (d.on || !within(d.file, result.old)) continue;
        docs[id] = result.kind === "trash" ? { ...d, removed: true } : { ...d, file: result.path + d.file.slice(result.old.length) };
        if (result.kind === "move") run("tab.rename", { id, name: basename(docs[id].file) });
      }
      setShared("files.documents", docs);
      // Keep current browser folders valid when their parent is moved or trashed.
      for (const key of ["files.browsed", "files.workspace-roots"]) {
        const map = { ...(shared(key) ?? {}) };
        for (const [id, p] of Object.entries(map)) {
          if (spaces().find(s => s.id === id)?.machine || !within(p, result.old)) continue;
          map[id] = result.kind === "trash" ? parent(result.old) : result.path + p.slice(result.old.length);
        }
        setShared(key, map);
      }
    }
    setShared("files.revision", (shared("files.revision") ?? 0) + 1);
    return result;
  } finally { setShared("files.operation", null); }
}
export function clipboard(target, cut) {
  setShared("files.clipboard", { path: target.path, on: target.on, cut });
}
export async function paste(target, name) {
  const source = shared("files.clipboard");
  if (!source) throw new Error(L("Copy or cut a file first", "Сначала скопируйте или вырежьте файл"));
  if (source.on !== target.on) throw new Error(L("Copying between machines is not supported yet", "Копирование между машинами пока не поддерживается"));
  const result = await operation({ ...source, action: source.cut ? "move" : "copy", destination: target.dir ? target.path : parent(target.path) }, name);
  if (source.cut) setShared("files.clipboard", null);
  return result;
}
export const copyPath = (path, cx = null) => copyText(path, 0, cx);
export async function reveal(path) {
  if (viaSystem()) return void await system({ action: "reveal", path });
  const r = await exec("open", ["-R", path]);
  if (r.code) throw new Error(r.stderr);
}

// Apply a two-digit hex alpha (e.g. "66") to #rgb, #rrggbb, #rgba, or #rrggbbaa.
export function alpha(color, hexAlpha) {
  if (typeof color !== "string") return color;
  const s = color.trim();
  if (!s.startsWith("#")) return color;
  const aMatch = typeof hexAlpha === "string" ? /^[0-9a-fA-F]{2}$/.exec(hexAlpha.trim()) : null;
  if (!aMatch) return color;
  const reqHex = aMatch[0].toLowerCase();
  const hex = s.slice(1);
  if (!/^[0-9a-fA-F]+$/.test(hex)) return color;
  if (hex.length === 3) {
    const [r, g, b] = hex;
    return `#${r}${r}${g}${g}${b}${b}${reqHex}`;
  }
  if (hex.length === 6) {
    return `#${hex.toLowerCase()}${reqHex}`;
  }
  if (hex.length === 4 || hex.length === 8) {
    const rrggbb = hex.length === 4
      ? `${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`
      : hex.slice(0, 6);
    const baseA = parseInt(hex.length === 4 ? hex[3] + hex[3] : hex.slice(6, 8), 16);
    const reqA = parseInt(reqHex, 16);
    const combined = Math.round((baseA * reqA) / 255).toString(16).padStart(2, "0");
    return `#${rrggbb.toLowerCase()}${combined}`;
  }
  return color;
}

const isHexColor = (c) => typeof c === "string" && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(c.trim());

function parseHexRgb(color, backdrop = null) {
  if (!isHexColor(color)) return null;
  const h = color.trim().slice(1);
  let r, g, b, a = 1;
  if (h.length === 3 || h.length === 4) {
    r = parseInt(h[0] + h[0], 16);
    g = parseInt(h[1] + h[1], 16);
    b = parseInt(h[2] + h[2], 16);
    if (h.length === 4) a = parseInt(h[3] + h[3], 16) / 255;
  } else {
    r = parseInt(h.slice(0, 2), 16);
    g = parseInt(h.slice(2, 4), 16);
    b = parseInt(h.slice(4, 6), 16);
    if (h.length === 8) a = parseInt(h.slice(6, 8), 16) / 255;
  }
  if (a < 1 && backdrop) {
    const bg = parseHexRgb(backdrop);
    if (bg) {
      r = r * a + bg.r * (1 - a);
      g = g * a + bg.g * (1 - a);
      b = b * a + bg.b * (1 - a);
    }
  }
  return { r, g, b, a };
}

function luminance({ r, g, b }) {
  const ch = (v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

function pickHighestContrast(bgColor, candidates, backdrop, fallback) {
  const bg = parseHexRgb(bgColor, backdrop);
  if (!bg) return fallback;
  const bgLum = luminance(bg);
  let best = fallback;
  let bestRatio = -1;
  for (const cand of candidates) {
    const rgb = parseHexRgb(cand, backdrop);
    if (!rgb) continue;
    const lum = luminance(rgb);
    const ratio = (bgLum > lum ? bgLum + 0.05 : lum + 0.05) / (bgLum > lum ? lum + 0.05 : bgLum + 0.05);
    if (ratio > bestRatio) {
      bestRatio = ratio;
      best = cand;
    }
  }
  return best;
}

// Pick the highest-contrast ink color from the active theme for a given background.
export function contrastText(t, bgColor) {
  const st = safeTheme(t);
  return pickHighestContrast(
    bgColor,
    [st.background, st.foreground, st.accent_foreground, st.solid_foreground, st.surface, st.raised, st.canvas, st.chrome, st.popover, st.input],
    st.background,
    st.accent_foreground ?? st.foreground ?? st.background,
  );
}

// Ensure every standard Herdr theme color field has a safe fallback derived from the theme itself.
export function safeTheme(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const pick = (...vals) => vals.find(isHexColor);
  const background = pick(src.background, src.surface, src.canvas, src.chrome, src.popover);
  const foreground = pick(src.foreground, src.muted, src.accent, src.dim);
  const surface = pick(src.surface, background);
  const canvas = pick(src.canvas, background);
  const chrome = pick(src.chrome, surface, background);
  const popover = pick(src.popover, surface, background);
  const raised = pick(src.raised, surface, background);
  const hover = pick(src.hover, raised, surface, background);
  const selected = pick(src.selected, hover, raised, surface);
  const border = pick(src.border, src.input, src.dim, src.muted, foreground);
  const input = pick(src.input, border, src.dim);
  const muted = pick(src.muted, src.dim, foreground);
  const dim = pick(src.dim, muted, foreground);
  const accent = pick(src.accent, foreground, background);
  const solid = pick(src.solid, accent, foreground);
  const selection = pick(src.selection, selected, hover);
  const working = pick(src.working, src.ansi3, src.ansi?.[3], accent, foreground);
  const blocked = pick(src.blocked, src.ansi1, src.ansi?.[1], accent, foreground);
  const done = pick(src.done, src.ansi2, src.ansi?.[2], accent, foreground);
  const idle = pick(src.idle, dim, muted);
  const unknown = pick(src.unknown, dim, muted);
  const out = {
    background, surface, canvas, chrome, popover, raised, hover, selected,
    border, input, foreground, muted, dim, accent, solid, selection,
    working, blocked, done, idle, unknown,
  };
  const ansiFallbacks = [
    background, blocked, done, working, accent, accent, done, foreground,
    dim, blocked, done, working, accent, accent, done, foreground,
  ];
  for (let i = 0; i < 16; i++) {
    const k = `ansi${i}`;
    out[k] = pick(src[k], src.ansi?.[i], ansiFallbacks[i]);
  }
  const inks = [background, foreground, surface, raised, input];
  out.accent_foreground = pick(src.accent_foreground) ?? pickHighestContrast(accent, inks, background, foreground ?? background);
  out.solid_foreground = pick(src.solid_foreground, src.accent_foreground) ?? pickHighestContrast(solid, inks, background, foreground ?? background);
  return out;
}
