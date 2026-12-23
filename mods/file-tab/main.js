import { appearance, fontSize, metric, radius, L, style } from "./appearance.js";
// SPDX-License-Identifier: Apache-2.0
// ProdAdvice for Herdr: customized interface and behavior, 2026. See NOTICE.
// A file as its own tab, next to the terminal tabs.
// Opened by find and my-files: run("tab.new", { name, mod: "file-tab", props: { file, on } }).
// Edit and Cmd+S to save; double-click the name to rename the file; "Открыть в" sends it to Obsidian or VS Code.
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, InputState, Input, TextView, set_theme } from "gpui-base";
import { props, exec, appHome, watchFolder, readTextFile, writeTextFile, theme, settings, focused, spaces, panes, run, notify, shared, setShared, nextCommand } from "herdr";

import { operation, isLocked, activeDocuments, workspace, fileGlyph, basename, parent, samePath, native, isWindowsPath, tilde, onMac, onLinux, python, openExternal, shortcut, safeTheme } from "./filesystem.js";
import { MdPreview } from "./md-preview.js";

const LANG = { ts: "js", tsx: "js", mjs: "js", cjs: "js", jsx: "js", js: "js", json: "json", jsonc: "json", md: "markdown", markdown: "markdown", py: "python", sh: "bash", zsh: "bash", yml: "yaml", yaml: "yaml", toml: "yaml", html: "html", css: "css", rs: "rust", go: "go", vue: "html", svelte: "html" };
export const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "ico"]);
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
export const MAX_IMAGE_CACHE_LINKS = 50;
const MAX_IMAGE_CACHE_AGE_SEC = 24 * 60 * 60;
const IMAGE_CACHE_DIR = "data/md-preview";
const IMAGE_LINK_RE = /^ft-[0-9a-f]{16}\.(?:png|jpe?g|gif|webp|svg|ico)$/;
const PRUNE_CACHE_SCRIPT = [
  "import os, re, sys, time",
  "cache, limit, max_age = sys.argv[1], int(sys.argv[2]), float(sys.argv[3])",
  "keep = set(sys.argv[4:])",
  "pat = re.compile(r'^ft-[0-9a-f]{16}\\.(?:png|jpe?g|gif|webp|svg|ico)$')",
  "if not os.path.isdir(cache): sys.exit(0)",
  "now = time.time()",
  "unused = []",
  "for name in os.listdir(cache):",
  "    if not pat.match(name) or name in keep: continue",
  "    p = os.path.join(cache, name)",
  "    if not os.path.islink(p): continue",
  "    mt = os.lstat(p).st_mtime_ns",
  "    if now - mt / 1e9 > max_age: os.unlink(p)",
  "    else: unused.append((mt, p))",
  "unused.sort(reverse=True)",
  "for _, p in unused[limit:]: os.unlink(p)",
].join("\n");
const IMAGE_PAD_X = 32;
const IMAGE_FRAME_BORDER = 2;
const IMAGE_PAD_Y = 32;
const IMAGE_GAP_Y = 12;
const IMAGE_CAPTION_H = 50;
const extOfPath = (p) => (p?.includes(".") ? p.split(".").pop() : "txt").toLowerCase();
export const isImageExt = (ext) => IMAGE_EXTS.has(String(ext ?? "").toLowerCase());
export function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return "";
  if (n < 1024) return L(`${n} B`, `${n} Б`);
  if (n < 1024 * 1024) return L(`${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`, `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} КБ`);
  return L(`${(n / (1024 * 1024)).toFixed(1)} MB`, `${(n / (1024 * 1024)).toFixed(1)} МБ`);
}
export function fitImageSize(natW, natH, maxW, maxH) {
  if (!(natW > 0) || !(natH > 0) || !(maxW > 0) || !(maxH > 0)) return null;
  const scale = Math.min(1, maxW / natW, maxH / natH);
  const w = Math.floor(natW * scale), h = Math.floor(natH * scale);
  return w >= 1 && h >= 1 ? { w, h } : null;
}
function imageHash(s) {
  let h1 = 2166136261, h2 = 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ (c + i), 2246822519);
  }
  return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
}
function imageLinkName(file, ext = extOfPath(file)) {
  const e = String(ext ?? "").toLowerCase();
  return file && isImageExt(e) ? `ft-${imageHash(file)}.${e}` : null;
}
function activeImageLinkNames(extra = []) {
  const names = new Set();
  for (const d of Object.values(activeDocuments())) {
    if (!d || d.on || d.removed || !d.file) continue;
    const name = imageLinkName(d.file);
    if (name) names.add(name);
  }
  for (const name of extra) {
    if (name && IMAGE_LINK_RE.test(name)) names.add(name);
  }
  return names;
}
async function removeUnusedImageLink(name, keep) {
  if (!name || !IMAGE_LINK_RE.test(name) || keep.has(name)) return;
  await exec("rm", ["-f", "--", `${appHome()}/${IMAGE_CACHE_DIR}/${name}`]).catch(() => null);
}
async function pruneImageCache(keep, limit = MAX_IMAGE_CACHE_LINKS, maxAgeSec = MAX_IMAGE_CACHE_AGE_SEC) {
  const cache = `${appHome()}/${IMAGE_CACHE_DIR}`;
  await python(["-I", "-B", "-c", PRUNE_CACHE_SCRIPT, cache, String(limit), String(maxAgeSec), ...keep], { timeout: 10000 }).catch(() => null);
}
function parseStatOutput(stdout) {
  const parts = String(stdout ?? "").trim().split(/\s+/);
  if (parts.length < 2) return null;
  const mode = parseInt(parts[0], 16), size = Number(parts[1]);
  if (!Number.isFinite(mode) || !Number.isFinite(size) || size < 0) return null;
  return { isFile: (mode & 0xf000) === 0x8000, size: Math.floor(size) };
}
const base = (p) => isWindowsPath(p) ? basename(p) : p.split("/").pop();

// The editor paints its selection with Base's "accent" at ~39% opacity, and Herdr maps
// accent to the theme's hover color, so on dark themes the selection is invisible.
// Pick an accent that, at that opacity over the background, lands on the theme's "selection".
const SEL_ALPHA = 0.39;
const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
function selectionAccent(t) {
  if (!/^#[0-9a-f]{6}/i.test(t.selection ?? "") || !/^#[0-9a-f]{6}/i.test(t.background ?? "")) return null;
  const bg = hex(t.background), sel = hex(t.selection);
  return "#" + bg.map((b, i) => Math.max(0, Math.min(255, Math.round(b + (sel[i] - b) / SEL_ALPHA))).toString(16).padStart(2, "0")).join("");
}
// `desktop`: the app's .desktop ids on Linux (deb/rpm, Flatpak, Snap).
const OPEN_IN = [
  { id: "code", label: "VS Code", app: "Visual Studio Code", bundle: "com.microsoft.VSCode", icon: "mods/file-tab/code.svg",
    desktop: ["code.desktop", "visual-studio-code.desktop", "com.visualstudio.code.desktop", "code_code.desktop", "code-oss.desktop"] },
  { id: "obsidian", label: "Obsidian", app: "Obsidian", bundle: "md.obsidian", icon: "mods/file-tab/notes.svg",
    desktop: ["obsidian.desktop", "md.obsidian.Obsidian.desktop", "obsidian_obsidian.desktop"] },
];
// The real app icons are not shipped: each is read from the app installed on
// this Mac and converted once to a PNG in this mod's folder (app-icons/). On
// Linux app-icon.py copies the PNG its .desktop entry names from the icon theme.
// Without the app (or on failure) the neutral badge stays.
const APP_ICONS = "mods/file-tab/app-icons";
const ICON_SCRIPT = `set -e
app=$(mdfind "kMDItemCFBundleIdentifier == '$1'" 2>/dev/null | head -n 1)
[ -d "$app" ] || app="/Applications/$2.app"
[ -d "$app" ] || exit 3
icon=$(/usr/libexec/PlistBuddy -c "Print :CFBundleIconFile" "$app/Contents/Info.plist")
case "$icon" in *.icns) ;; *) icon="$icon.icns" ;; esac
src="$app/Contents/Resources/$icon"
[ -f "$src" ] || exit 4
mkdir -p "$(dirname "$3")"
[ "$3" -nt "$src" ] || sips -s format png -Z 64 "$src" --out "$3" >/dev/null`;
let appIcons = null;
function loadAppIcons() {
  if (onLinux()) {
    appIcons ??= Promise.all(OPEN_IN.map(async (a) => {
      const rel = `${APP_ICONS}/${a.id}.png`;
      const r = await python([`${appHome()}/mods/file-tab/app-icon.py`, `${appHome()}/${rel}`, ...a.desktop], { timeout: 15000 }).catch(() => null);
      let found = false;
      try { found = r?.code === 0 && JSON.parse(r.stdout).icon === true; } catch {}
      return [a.id, found ? rel : null];
    })).then(Object.fromEntries);
    return appIcons;
  }
  // Converting app icons needs macOS tools; on Windows the neutral badges stay.
  if (!onMac()) return Promise.resolve({});
  appIcons ??= Promise.all(OPEN_IN.map(async (a) => {
    const rel = `${APP_ICONS}/${a.id}.png`;
    const r = await exec("sh", ["-c", ICON_SCRIPT, "app-icon", a.bundle, a.app, `${appHome()}/${rel}`], { timeout: 15000 }).catch(() => null);
    return [a.id, r?.code === 0 ? rel : null];
  })).then(Object.fromEntries);
  return appIcons;
}

export default class FileTab extends View {
  init(p, cx) {
    const pr = { ...(p ?? {}), ...(props() ?? {}) };
    this.file = pr.file; this.on = pr.on ?? null;
    this.appIcons = null;
    this.pr = pr;
    const allSpaces = spaces();
    this.tab = this.resolveTab(pr);
    this.space = pr.space || allSpaces.find(s => s.tabs.some(t => t.id === this.tab))?.id || focused()?.space;
    const document = (shared("files.documents") ?? {})[this.tab];
    if (document && document.on === this.on) { this.file = document.file; this.removed = document.removed; }
    else this.file = localStorage.getItem("file") || this.file;
    localStorage.setItem("tab", this.tab ?? "");
    workspace(this.space);
    this.h = cx.focus_handle();
    this.code = null; this.original = null; this.image = null; this.previewSize = null; this.loadGen = 0; this.reloadPending = false; this.preview = Boolean(pr.preview); this.renaming = null; this.openMenu = Boolean(pr.menu);
    this.ext = extOfPath(this.file);
    this.register();
    if (!this.tab) this.retryTab(cx);
    if (!this.file) { this.error = L("No file path", "Нет пути к файлу"); return; }
    this.load(cx);
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        const name = c?.name ?? c?.command ?? c;
        if (name === "save") await this.save(cx);
        else if (name === "focus") this.h.focus();
        cx.notify();
      }
    });    // Last, so the file's own load stays the first task.
    cx.spawn(async (cx) => { this.appIcons = await loadAppIcons(); cx.notify(); });
  }

  // The tab this editor lives in: its own pane is a file-tab pane in that tab.
  resolveTab(pr) {
    const allSpaces = spaces(), allPanes = panes();
    const validTab = id => allSpaces.some(s => (!pr.space || s.id === pr.space) && s.tabs.some(t => t.id === id)) && allPanes.some(p => p.tab === id && p.mod === "file-tab");
    const remembered = localStorage.getItem("tab");
    const previous = (shared("file-tab.open") ?? {})[pr.file];
    // A tab another file's editor already owns is never taken: a new file tab
    // can mount while the previous file's tab still has the focus.
    const docs = shared("files.documents") ?? {};
    const free = id => !docs[id] || (docs[id].file === pr.file && (docs[id].on ?? null) === this.on);
    const candidates = allSpaces.flatMap(s => s.tabs.filter(t => t.name === base(pr.file) && validTab(t.id) && free(t.id) && (!pr.space || s.id === pr.space)));
    const focusedTab = validTab(focused()?.tab) && free(focused().tab) ? focused().tab : null;
    return (validTab(remembered) ? remembered : candidates.length === 1 ? candidates[0].id : pr.space && focusedTab ? focusedTab : validTab(previous) && !docs[previous] ? previous : focusedTab) || null;
  }

  // Herdr can start this copy before panes() lists its new pane (seen on
  // Windows). Without a tab the document is never registered, so renames,
  // moves and Trash would not reach this editor. Look again for a few seconds.
  retryTab(cx, tries = 0) {
    cx.timer.after(200, (cx) => {
      if (this.tab || this.closed) return;
      const tab = this.resolveTab(this.pr);
      if (!tab) { if (tries < 25) this.retryTab(cx, tries + 1); return; }
      this.tab = tab;
      this.space = this.pr.space || spaces().find(s => s.tabs.some(t => t.id === tab))?.id || this.space;
      localStorage.setItem("tab", tab);
      this.register();
      cx.notify();
    });
  }

  // file -> tab id, so opening the same file again just shows its tab
  register(old) {
    const map = { ...(shared("file-tab.open") ?? {}) };
    if (old) delete map[old];
    if (this.file && this.tab) map[this.file] = this.tab;
    setShared("file-tab.open", map);
    this.publish();
  }

  publish() {
    if (!this.tab) return;
    const all = activeDocuments(), old = all[this.tab];
    const next = { file: this.file, on: this.on, space: this.space, dirty: this.dirty(), saving: Boolean(this.saving), removed: Boolean(this.removed) };
    if (JSON.stringify(old) !== JSON.stringify(next)) setShared("files.documents", { ...all, [this.tab]: next });
    localStorage.setItem("file", this.file);
  }

  snapshot() {
    this.publish();
    if (this.dirty()) localStorage.setItem("draft", JSON.stringify({ file: this.file, original: this.original, text: this.code.value() }));
    else localStorage.removeItem("draft");
  }

  syncDocument() {
    const document = (shared("files.documents") ?? {})[this.tab];
    if (!document || document.on !== this.on) return;
    this.removed = Boolean(document.removed);
    if (document.file !== this.file) {
      const prevIsImage = this.canPreviewImage();
      this.file = document.file;
      this.ext = extOfPath(this.file);
      localStorage.setItem("file", this.file);
      const nextIsImage = this.canPreviewImage();
      if (!this.removed && (!this.code || (prevIsImage !== nextIsImage && !this.dirty() && !this.saving))) {
        this.reloadPending = true;
      }
    }
  }

  scheduleReload(cx) {
    if (!this.reloadPending || this.closed || this.removed) return;
    this.reloadPending = false;
    const gen = this.loadGen = (this.loadGen ?? 0) + 1;
    cx.spawn(async (cx) => {
      await Promise.resolve();
      if (this.closed || this.removed || gen !== this.loadGen) return;
      await this.runLoad(cx, gen);
    });
  }

  canPreviewImage() {
    return !this.on && isImageExt(this.ext) && (onMac() || onLinux()) && Boolean(this.file) && !isWindowsPath(this.file);
  }

  async probeImageSize(dest) {
    if (onMac()) {
      const r = await exec("sips", ["-g", "pixelWidth", "-g", "pixelHeight", dest]).catch(() => null);
      const mw = r?.stdout?.match(/pixelWidth:\s*(\d+)/), mh = r?.stdout?.match(/pixelHeight:\s*(\d+)/);
      if (mw && mh && +mw[1] > 0 && +mh[1] > 0) return { w: +mw[1], h: +mh[1] };
    }
    const r = await python([`${appHome()}/mods/file-tab/image-size.py`, dest], { timeout: 15000 }).catch(() => null);
    try {
      const s = JSON.parse(r?.stdout ?? "");
      if (s?.w > 0 && s?.h > 0) return { w: s.w, h: s.h };
    } catch {}
    return { w: null, h: null };
  }

  async loadImage(cx, file, gen, prevLink = null) {
    const stale = () => this.closed || this.removed || gen !== this.loadGen;
    const ext = this.ext;
    // Locale-independent hex mode + byte size without reading file contents.
    const statArgs = onMac() ? ["-L", "-f", "%Xp %z", "--", file] : ["-L", "-c", "%f %s", "--", file];
    const sr = await exec("stat", statArgs);
    this.syncDocument();
    if (stale()) return;
    if (file !== this.file) { this.load(cx); return; }
    const info = sr?.code === 0 ? parseStatOutput(sr.stdout) : null;
    if (!info || !info.isFile) {
      this.image = null;
      this.error = L("The file is missing or cannot be opened", "Файла нет или его не удалось открыть");
      if (prevLink) await removeUnusedImageLink(prevLink, activeImageLinkNames());
      this.publish();
      return;
    }
    if (info.size > MAX_IMAGE_BYTES) {
      this.image = { file, rel: null, size: info.size, w: null, h: null, tooLarge: true, empty: false, error: null };
      this.error = null;
      if (prevLink) await removeUnusedImageLink(prevLink, activeImageLinkNames());
      this.publish();
      return;
    }
    if (info.size === 0) {
      this.image = { file, rel: null, size: 0, w: null, h: null, tooLarge: false, empty: true, error: null };
      this.error = null;
      if (prevLink) await removeUnusedImageLink(prevLink, activeImageLinkNames());
      this.publish();
      return;
    }
    const cache = `${appHome()}/${IMAGE_CACHE_DIR}`;
    const name = imageLinkName(file, ext);
    const dest = `${cache}/${name}`;
    const mk = await exec("mkdir", ["-p", "--", cache]);
    if (stale()) return;
    const ln = mk?.code === 0 ? await exec("ln", ["-sf", "--", file, dest]) : mk;
    this.syncDocument();
    if (stale()) {
      if (ln?.code === 0) await removeUnusedImageLink(name, activeImageLinkNames([imageLinkName(this.file, this.ext)]));
      return;
    }
    if (file !== this.file) {
      await removeUnusedImageLink(name, activeImageLinkNames([imageLinkName(this.file, this.ext)]));
      this.load(cx);
      return;
    }
    if (ln?.code !== 0) {
      this.image = { file, rel: null, size: info.size, w: null, h: null, tooLarge: false, empty: false, error: L("Could not prepare image preview", "Не удалось подготовить превью картинки") };
      this.error = null;
      if (prevLink) await removeUnusedImageLink(prevLink, activeImageLinkNames());
      this.publish();
      return;
    }
    const dims = await this.probeImageSize(dest);
    this.syncDocument();
    if (stale()) return;
    if (file !== this.file) { this.load(cx); return; }
    this.image = { file, rel: `${IMAGE_CACHE_DIR}/${name}`, size: info.size, w: dims.w, h: dims.h, tooLarge: false, empty: false, error: null };
    this.error = null;
    this.publish();
    const keep = activeImageLinkNames([name]);
    if (prevLink && prevLink !== name) await removeUnusedImageLink(prevLink, keep);
    await pruneImageCache(keep);
  }

  async runLoad(cx, gen) {
    const stale = () => this.closed || this.removed || gen !== this.loadGen;
    try {
      const file = this.file;
      const prevLink = this.image?.rel ? this.image.rel.split("/").pop() : null;
      this.error = null;
      if (this.canPreviewImage()) {
        if (this.code) {
          const old = this.code;
          this.code = null; this.original = null; this.editable = false;
          this.disk?.watch?.cancel(); this.disk = null;
          old.release();
        }
        await this.loadImage(cx, file, gen, prevLink);
        if (!stale()) cx.notify();
        return;
      }
      this.image = null;
      if (prevLink) await removeUnusedImageLink(prevLink, activeImageLinkNames());
      const text = await readTextFile(file, { on: this.on });
      this.syncDocument();
      if (stale()) return;
      if (file !== this.file) { this.load(cx); return; }
      this.applySelection(cx);
      if (text === null) this.error = L("The file is missing or larger than 1 MB", "Файла нет или он больше 1 МБ");
      else if (text.includes("\0")) this.error = L("Binary file, cannot show as text", "Бинарный файл, текстом не показать");
      else {
        this.editable = !this.on; this.original = text;
        let draft;
        try { draft = JSON.parse(localStorage.getItem("draft") ?? "null"); } catch {}
        if (draft?.file === this.file) this.original = draft.original;
        const old = this.code;
        this.code = this.makeEditor(draft?.file === this.file ? draft.text : text);
        old?.release();
        this.publish();
        this.watchDisk(cx);
      }
    } catch (e) { if (!stale()) this.error = L(`Could not open: ${e}`, `Не открылся: ${e}`); }
    if (!stale()) cx.notify();
  }

  load(cx) {
    this.reloadPending = false;
    const gen = this.loadGen = (this.loadGen ?? 0) + 1;
    cx.spawn(async (cx) => { await this.runLoad(cx, gen); });
  }

  // One monitor per open document. Replacing it invalidates pending reads and timers.
  watchDisk(cx) {
    const file = this.removed || !this.code ? null : this.file;
    if (this.closed) return;
    if (this.disk?.file === file && !(this.disk.missed && !this.saving && !this.dirty())) return;
    this.disk?.watch?.cancel();
    this.disk = null;
    if (!file) return;
    const disk = this.disk = { file };
    const dir = parent(file);
    const current = () => this.disk === disk && !this.closed && !this.removed && this.file === file;
    const reload = async cx => {
      if (!current()) return;
      if (this.dirty() || this.saving) { disk.missed = true; return; }
      const editor = this.code, original = this.original;
      const text = await readTextFile(file, { on: this.on }).catch(() => null);
      if (!current()) return;
      if (editor !== this.code || this.original !== original || this.dirty() || this.saving) {
        disk.missed = true;
        cx.notify();
        return;
      }
      if (text === null || text === original || text.includes("\0")) return;
      this.original = text;
      this.code = this.makeEditor(text);
      editor.release();
      this.publish();
      cx.notify();
    };
    const monitor = async cx => {
      // Arm the next watch before reading, so edits during a slow read are delivered.
      let refresh = true;
      while (current()) {
        let batch;
        if (!this.on) {
          try {
            disk.watch = watchFolder(dir);
            batch = disk.watch.catch(() => null);
          } catch { /* Retry after the fallback interval. */ }
        }
        if (refresh) await reload(cx);
        const paths = batch && await batch;
        if (!current()) return;
        if (!paths?.length) {
          cx.timer.after(5000, cx => { if (current()) cx.spawn(monitor); });
          return;
        }
        refresh = paths.some(path => samePath(path, file) || samePath(path, dir));
      }
    };
    cx.spawn(monitor);
  }

  editorOptions() {
    const t = safeTheme(theme());
    return {
      language: LANG[this.ext] ?? this.ext, readonly: !this.editable, soft_wrap: true,
      line_numbers: !["md", "markdown", "txt"].includes(this.ext),
      font_family: appearance().fonts.editor, font_size: fontSize("fileTab.editor"),
      syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 },
    };
  }

  makeEditor(value) {
    const options = this.editorOptions();
    const editor = EditorState.new({ ...options, value });
    editor.on("change", (_e, cx) => { this.snapshot(); cx.notify(); });
    this.editorStyle = JSON.stringify(options);
    return editor;
  }

  refreshEditorStyle(cx) {
    if (!this.code || this.saving || this.restyleQueued || JSON.stringify(this.editorOptions()) === this.editorStyle) return;
    this.restyleQueued = true;
    cx.spawn(async cx => {
      try {
        // Native editor style is fixed on creation. Rebuild only when styling
        // actually differs, retaining the text, original snapshot and dirty flag.
        await exec("true", []);
        if (this.closed || !this.code || this.saving) return;
        const old = this.code;
        this.code = this.makeEditor(old.value());
        old.release();
        this.snapshot();
      } finally { this.restyleQueued = false; cx.notify(); }
    });
  }

  // set_theme is only legal in an event handler or a task right after a host call.
  // Herdr resets Base tokens on its own (opening tabs, etc.) and cx.theme() can lag behind,
  // so a press or Shift in the editor re-applies it unconditionally (force).
  applySelection(cx, force) {
    const t = safeTheme(theme()), accent = selectionAccent(t);
    this.selKey = `${t.background}/${t.selection}`;
    if (!accent) return;
    try {
      const th = cx.theme();
      if (!force && th.colors.accent === accent) return;
      set_theme({ appearance: th.appearance, tokens: { colors: { ...th.colors, accent }, spacing: th.spacing, radius: th.radius } });
    } catch (e) { console.log("file-tab: selection color not applied", e); }
  }

  dirty() { return Boolean(this.code && this.editable && this.code.value() !== this.original); }

  async save(cx) {
    this.syncDocument();
    if (this.removed || isLocked(this.file)) { notify({ title: L("Not saved", "Не сохранено"), body: this.removed ? L("The file is in the Trash", "Файл находится в корзине") : L("Wait for the file operation", "Дождитесь файловой операции"), level: "warning" }); return; }
    if (!this.dirty() || this.saving) return;
    const text = this.code.value();
    this.saving = true; this.publish(); cx.notify();
    try { await writeTextFile(this.file, text, this.original); this.original = text; this.saveError = null; }
    catch (e) { this.saveError = L("The file changed on disk, not saved", "Файл изменился на диске, не сохранено"); }
    this.saving = false; this.snapshot(); cx.notify();
  }

  startRename(cx) {
    if (this.on) return notify({ title: L("File on another machine", "Файл на другой машине"), body: L("Only a local file can be renamed", "Переименовать можно только локальный файл"), level: "warning" });
    this.renaming = InputState.new({ value: base(this.file) });
    this.renaming.on("submit", (_e, cx) => this.rename(cx));
    this.renaming.focus();
    cx.notify();
  }

  async rename(cx) {
    const name = this.renaming?.value();
    this.renaming?.release(); this.renaming = null;
    if (!name || name === base(this.file)) return cx.notify();
    try {
      const prev = this.file;
      this.syncDocument();
      await operation({ action: "rename", path: this.file, on: this.on }, name);
      this.syncDocument(); this.publish();
      if (this.file !== prev && this.reloadPending) this.load(cx);
    } catch (e) { notify({ title: L("Not renamed", "Не переименован"), body: String(e.message ?? e), level: "error" }); }
    cx.notify();
  }

  async openDefault() {
    try { await openExternal(this.file); }
    catch (e) { notify({ title: L("Could not open in app", "Не открылось в приложении"), body: String(e.message ?? e), level: "error" }); }
  }

  async openIn(a) {
    let r;
    if (!onMac()) {
      // Both apps register a link handler on Windows and Linux (xdg-open):
      // vscode://file/C:/x.md or vscode://file/home/x.md, obsidian://open?path=...
      const link = a.id === "obsidian" ? `obsidian://open?path=${encodeURIComponent(this.file)}` : `vscode://file/${encodeURI(native(this.file).replace(/\\/g, "/").replace(/^\/+/, ""))}`;
      try { await openExternal(link); }
      catch (e) { notify({ title: L(`Could not open in ${a.label}`, `Не открылось в ${a.label}`), body: String(e.message ?? e), level: "error" }); }
      return;
    }
    if (a.id === "obsidian") r = await exec("open", [`obsidian://open?path=${encodeURIComponent(this.file)}`]);
    else r = await exec("open", ["-a", a.app, this.file]);
    if (r.code !== 0) notify({ title: L(`Could not open in ${a.label}`, `Не открылось в ${a.label}`), body: r.stderr.trim(), level: "error" });
  }

  async close() {
    this.closed = true;
    this.disk?.watch?.cancel();
    this.syncDocument();
    if (panes().some(p => p.tab === this.tab && p.mod === "file-tab")) {
      // Hot reload or application quit: retain the path and unsaved buffer.
      this.snapshot();
    } else {
      const link = this.image?.rel ? this.image.rel.split("/").pop() : imageLinkName(this.file, this.ext);
      const docs = activeDocuments(); delete docs[this.tab]; setShared("files.documents", docs);
      const map = { ...(shared("file-tab.open") ?? {}) };
      if (map[this.file] === this.tab) { delete map[this.file]; setShared("file-tab.open", map); }
      if (link) await removeUnusedImageLink(link, activeImageLinkNames());
    }
  }

  renderImage(t, btn) {
    const img = this.image;
    const stale = img.file !== this.file;
    const outerW = Math.max(0, (this.previewSize?.width ?? 820) - IMAGE_PAD_X);
    const availW = Math.floor(outerW - IMAGE_FRAME_BORDER);
    const availH = Math.floor((this.previewSize?.height ?? 620) - IMAGE_PAD_Y - IMAGE_GAP_Y - IMAGE_FRAME_BORDER - IMAGE_CAPTION_H);
    const hasRoom = availW >= 1 && availH >= 1;
    const fit = !stale && hasRoom && img.w > 0 && img.h > 0 ? fitImageSize(img.w, img.h, availW, availH) : null;
    const meta = [
      this.file ? base(this.file) : "",
      stale ? "" : formatBytes(img.size),
      !stale && img.w > 0 && img.h > 0 ? `${img.w} × ${img.h}` : "",
    ].filter(Boolean).join(" · ");
    let content = null;
    if (stale) {
      content = div().id("ft-image-loading").text_size(fontSize("fileTab.body")).text_color(t.dim).child(L("Opening…", "Открываю…"));
    } else if (img.tooLarge) {
      content = div().id("ft-image-large").text_size(fontSize("fileTab.body")).text_color(t.dim)
        .child(L("Image is larger than 20 MB, preview is skipped", "Картинка больше 20 МБ, превью не загружено"));
    } else if (img.empty) {
      content = div().id("ft-image-empty").text_size(fontSize("fileTab.body")).text_color(t.dim)
        .child(L("Empty image file", "Пустой файл картинки"));
    } else if (img.error || !img.rel) {
      content = div().id("ft-image-error").text_size(fontSize("fileTab.body")).text_color(t.blocked)
        .child(img.error ?? L("Could not preview image", "Не удалось показать картинку"));
    } else if (hasRoom && (fit || !(img.w > 0 && img.h > 0))) {
      const el = fit
        ? image(img.rel).w(fit.w).h(fit.h).flex_none().rounded(radius(6))
        : image(img.rel).max_w(availW).max_h(availH).rounded(radius(6));
      content = div().id("ft-image-frame").flex_none().rounded(radius(6)).border_1().border_color(t.border).overflow_hidden().child(el);
    }
    return v_flex().id("ft-image").flex_1().min_h(0).w_full().items_center().justify_center().p(16).gap(12)
      .on_size_change((size, cx) => {
        const zoom = settings()?.zoom > 0 ? settings().zoom : 1;
        const w = Math.max(0, (size?.width ?? 0) / zoom);
        const h = Math.max(0, (size?.height ?? 0) / zoom);
        if (!this.previewSize || Math.abs(this.previewSize.width - w) >= 1 || Math.abs(this.previewSize.height - h) >= 1) {
          this.previewSize = { width: w, height: h };
          cx.notify();
        }
      })
      .when(Boolean(content), (el) => el.child(content))
      .child(h_flex().max_w(outerW).gap(10).items_center().justify_center()
        .child(div().id("ft-image-meta").min_w(0).truncate().text_size(fontSize("fileTab.meta")).text_color(t.dim).child(meta))
        .when(!this.removed, (el) => el.child(btn("ft-open-app", L("Open in app", "Открыть в приложении"), () => { this.openDefault(); }, false).flex_none().border_1().border_color(t.border).bg(t.chrome))));
  }

  // Markdown preview. On macOS and Linux the pictures are drawn too (relative paths, ~/, file://, https://).
  markdownPreview(cx) {
    const text = this.code.value();
    if (!(onMac(this.on) || onLinux(this.on)) || isWindowsPath(this.file)) return TextView.markdown("ft-md-view", text);
    const dir = this.file.slice(0, this.file.lastIndexOf("/")) || "/";
    if (!this.mdp || this.mdp.dir !== dir) this.mdp = new MdPreview(dir, this.on);
    return this.mdp.render(text, cx);
  }

  render(cx) {
    this.syncDocument();
    this.scheduleReload(cx);
    this.watchDisk(cx);
    this.refreshEditorStyle(cx);
    const t = safeTheme(theme()), md = ["md", "markdown"].includes(this.ext);
    // theme switched (light/dark, another theme): re-derive the selection color
    if (this.code && this.selKey !== `${t.background}/${t.selection}`) {
      this.selKey = `${t.background}/${t.selection}`;
      cx.spawn(async (cx) => { await exec("true", []); this.applySelection(cx); cx.notify(); });
    }
    const btn = (id, label, on, active) => div().id(id).px(8).py(3).rounded(radius(6)).text_size(fontSize("fileTab.action")).cursor_pointer()
      .text_color(active ? t.foreground : t.muted).when(active, (el) => el.bg(t.selected))
      .when(style("agency"), (el) => el.font_family(appearance().fonts.mono))
      .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(on).child(label);
    const rawDir = this.file ? parent(this.file) : "";
    const dir = !rawDir ? "" : this.on ? (isWindowsPath(rawDir) ? tilde(rawDir) : rawDir.replace(/^\/(?:Users|home)\/[^/]+/, "~")) : (tilde(rawDir) ?? "");

    return v_flex().id("file-tab").relative().track_focus(this.h).size_full().min_h(0).bg(t.background).text_color(t.foreground).text_size(fontSize("fileTab.body"))
      .on_key_down((e, cx) => {
        if (e.key === "escape" && this.openMenu) { this.openMenu = false; cx.stop_propagation(); cx.notify(); return; }
        if (e.key === "escape" && this.renaming) { this.renaming.release(); this.renaming = null; cx.stop_propagation(); cx.notify(); }
      })
      .child(h_flex().h(metric("fileTab.toolbar")).flex_none().px(14).gap(8).items_center().border_b(1).border_color(t.border).bg(t.chrome)
        .child((() => { const g = fileGlyph(t, this.file ? base(this.file) : "", false); return svg(g.path).size(g.size).flex_none().text_color(g.color === t.muted ? t.dim : g.color); })())
        .child(this.renaming
          ? h_flex().w(320).h(metric("fileTab.input")).px(8).rounded(radius(6)).border_1().border_color(t.accent).bg(t.background).items_center()
              .child(Input.new(this.renaming).flex_1().h_full().text_size(fontSize("fileTab.body")).text_color(t.foreground))
          : div().id("ft-name").when(Boolean(this.file) && !this.removed, el => el.drag_paths([this.file], { on: this.on })).flex_none().max_w(360).truncate().font_weight(appearance().weights.semibold).cursor_pointer().rounded(radius(5)).px(4)
              .hover((s) => s.bg(t.hover)).on_click((e, cx) => { if (e.click_count >= 2) this.startRename(cx); })
              .child((this.dirty() ? "● " : "") + (this.file ? base(this.file) : "")))
        .child(div().flex_1().min_w(0).truncate().text_size(fontSize("fileTab.meta")).text_color(t.dim).child((this.on ? `${this.on}:` : "") + dir))
        .when(Boolean(this.saveError), (el) => el.child(div().text_size(fontSize("fileTab.meta")).text_color(t.blocked).child(this.saveError)))
        .when(md && Boolean(this.code), (el) => el
          .child(btn("ft-edit", L("Text", "Текст"), (_e, cx) => { this.preview = false; cx.notify(); }, !this.preview))
          .child(btn("ft-prev", L("Preview", "Превью"), (_e, cx) => { this.preview = true; cx.notify(); }, this.preview)))
        .when(Boolean(this.code) && this.editable && !this.removed, (el) => el.child(btn("ft-save", this.saving ? L("Saving…", "Сохраняю…") : this.dirty() ? L(`Save ${shortcut("⌘S", "Ctrl+S")}`, `Сохранить ${shortcut("⌘S", "Ctrl+S")}`) : L("Saved", "Сохранено"), (_e, cx) => this.save(cx), this.dirty())))
        .when(Boolean(this.code) && !this.editable, (el) => el.child(div().text_size(fontSize("fileTab.hint")).text_color(t.dim).child(L("read only", "только чтение"))))
        .when(!this.on, (el) => el.child(btn("ft-open", L("Open in ▾", "Открыть в ▾"), (_e, cx) => { this.openMenu = !this.openMenu; cx.notify(); }, this.openMenu))))
      .when(Boolean(this.removed), el => el.child(div().px(14).py(8).text_color(t.blocked).child(L("The file was moved to the Trash. The tab keeps its contents for viewing.", "Файл перемещён в корзину. Содержимое вкладки сохранено для просмотра."))))
      .child(this.code
        ? (this.preview
          ? div().id("ft-md").flex_1().min_h(0).overflow_y_scrollbar().px(28).py(18).child(this.markdownPreview(cx))
          : div().id("ft-editor").flex_1().min_h(0).px(6)
              .on_mouse_down("left", (_e, cx) => this.applySelection(cx, true))
              .on_modifiers_changed((e, cx) => { if (e.modifiers?.shift) this.applySelection(cx, true); })
              .child(Editor.new(this.code).size_full()))
        : this.image
          ? this.renderImage(t, btn)
          : div().p(16).text_color(this.error ? t.blocked : t.dim).child(this.error ?? L("Opening…", "Открываю…")))
      // the "Открыть в" dropdown: a small box under the button, over the text
      .when(this.openMenu && !this.on, (el) => el.child(
        v_flex().id("ft-menu").absolute().top(38).right(12).w(170).p(4).gap(2)
          .rounded(radius(9)).border_1().border_color(t.border).bg(t.popover).shadow_lg()
          .on_mouse_down_out((_e, cx) => { this.openMenu = false; cx.notify(); })
          .children(OPEN_IN.map((a) => h_flex().id(`ft-in-${a.id}`).h(metric("fileTab.menuRow")).px(8).gap(9).items_center().rounded(radius(6)).cursor_pointer()
            .text_size(fontSize("fileTab.body")).text_color(t.foreground).hover((s) => s.bg(t.hover))
            .on_click((_e, cx) => { this.openMenu = false; this.openIn(a); cx.notify(); })
            .child(this.appIcons?.[a.id] ? image(this.appIcons[a.id]).size(18).flex_none() : svg(a.icon).size(18).flex_none())
            .child(a.label)))));
  }
}
