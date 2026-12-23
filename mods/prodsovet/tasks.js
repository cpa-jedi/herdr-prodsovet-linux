import { appearance, fontSize, metric, radius, labelFont, style, L } from "./appearance.js";
// SPDX-License-Identifier: Apache-2.0
// ProdAdvice for Herdr: customized interface and behavior, 2026. See NOTICE.
// Tasks panel backed by BACKLOG.local.md at the focused project root (Git or a plain folder):
// quick capture into "## Новые", cycle new -> in progress -> done -> new,
// move completed tasks into "## Сделано", edit release tags, and preserve
// all untouched lines and line endings byte-for-byte via atomic CAS writes.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { spaces, panes, focused, exec, readTextFile, writeTextFile, watchFolder, theme, shared, setShared, window, appHome } from "herdr";
import { alpha, basename, join, native, openFile, samePath, safeTheme } from "./filesystem.js";

const FILENAME = "BACKLOG.local.md";
const COUNTS_KEY = "prodsovet.tasks.counts";
const MAIN_LIST = "local";
const LIST_FILE_RE = /^BACKLOG(?:\.([a-z0-9-]{1,32}))?\.local\.md$/;
const LIST_NAME_RE = /^[a-z0-9-]{1,32}$/;
const BACKLOGS_FILE = () => `${appHome()}/data/prodsovet/backlogs.json`;
const px = (name) => `mods/prodsovet/art/px/${name}.svg`;

const HEADING_RE = /^##[ \t]+(.+?)[ \t]*$/;
const FENCE_RE = /^[ \t]{0,3}(`{3,}|~{3,})/;
const TASK_LINE_RE = /^([ \t]*)(-\s*\[([ ~xX])\])([ \t]+)(.*)$/;
const LEGACY_WIP_RE = /^\(в работе(?:\s*,[^)]*|\s*)\)/i;
const RELEASE_SUFFIX_RE = / \(выпуск ([^)\r\n]+)\)$/;
const NOT_GIT_RE = /not a git repository|не найден git репозиторий|не является репозиторием git/i;

const KNOWN_SECTIONS = new Map([
  ["новые", "new"],
  ["потом", "later"],
  ["сделано", "done"],
]);

const sectionKind = (title) => KNOWN_SECTIONS.get(String(title ?? "").trim().toLowerCase()) ?? "other";
const emptyParsed = () => ({ sections: [], tasks: [], openCount: 0 });
const joinLines = (lines) => lines.map((l) => l.content + l.eol).join("");
export const detectEol = (text) => (String(text ?? "").includes("\r\n") ? "\r\n" : "\n");

const RESERVED_LIST_NAMES = new Set([MAIN_LIST, "main"]);
const isCustomListName = (name) => typeof name === "string" && !RESERVED_LIST_NAMES.has(name) && LIST_NAME_RE.test(name);
function listNameFromFile(file) {
  const m = LIST_FILE_RE.exec(String(file ?? ""));
  if (!m) return null;
  if (m[1] === undefined) return MAIN_LIST;
  return isCustomListName(m[1]) ? m[1] : null;
}
const fileNameForList = (name) => (name === MAIN_LIST ? FILENAME : `BACKLOG.${name}.local.md`);
function parseBacklogs(text) {
  const out = { version: 1, spaces: Object.create(null) };
  if (typeof text !== "string" || !text.trim()) return out;
  let raw;
  try { raw = JSON.parse(text); } catch { return out; }
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || raw.version !== 1) return out;
  if (!raw.spaces || typeof raw.spaces !== "object" || Array.isArray(raw.spaces)) return out;
  for (const [spaceId, name] of Object.entries(raw.spaces)) {
    if (spaceId && isCustomListName(name)) out.spaces[spaceId] = name;
  }
  return out;
}
function serializeBacklogs(data) {
  const spaces = Object.create(null);
  for (const id of Object.keys(data?.spaces ?? {}).sort()) {
    const name = data.spaces[id];
    if (isCustomListName(name)) spaces[id] = name;
  }
  return JSON.stringify({ version: 1, spaces }, null, 2) + "\n";
}
const selectedListFor = (data, spaceId) => (spaceId && isCustomListName(data?.spaces?.[spaceId]) ? data.spaces[spaceId] : MAIN_LIST);
function setSelectedList(data, spaceId, name) {
  const next = { version: 1, spaces: Object.assign(Object.create(null), data?.spaces ?? {}) };
  if (name === MAIN_LIST) delete next.spaces[spaceId];
  else next.spaces[spaceId] = name;
  return next;
}
function resolveOpenList(lists, selected) {
  if (selected !== MAIN_LIST && lists.includes(selected)) return { openName: selected, missing: null };
  if (selected !== MAIN_LIST) return { openName: MAIN_LIST, missing: selected };
  return { openName: MAIN_LIST, missing: null };
}
function listChoices(lists) {
  if (lists.some((name) => name !== MAIN_LIST) && !lists.includes(MAIN_LIST)) return [MAIN_LIST, ...lists];
  return lists;
}
async function ensureDataDir() {
  const dir = `${appHome()}/data/prodsovet`;
  try {
    if (window()?.platform === "windows") {
      await exec("powershell", ["-NoProfile", "-Command", "New-Item -ItemType Directory -Force -Path $args[0] | Out-Null", dir], { timeout: 8000 });
    } else {
      await exec("mkdir", ["-p", dir], { timeout: 8000 });
    }
  } catch { /* best effort */ }
}
async function listRootFiles(root, on) {
  let names = null;
  try {
    if (!on && window()?.platform === "windows") {
      const quoted = String(root).replace(/['‘’‚‛]/g, "$&$&");
      const r = await exec("powershell", ["-NoProfile", "-Command", "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); & { param($p) @(Get-ChildItem -LiteralPath $p -File | Where-Object { -not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) } | ForEach-Object { $_.Name }) } '" + quoted + "'"], { on, timeout: 15000 });
      if (r.code === 0) names = r.stdout.split(/\r?\n/);
    } else {
      const r = await exec("find", [root, "-maxdepth", "1", "-type", "f", "-name", "BACKLOG*.local.md"], { on, timeout: 15000 });
      if (r.code === 0) names = r.stdout.split(/\r?\n/).filter(Boolean).map((p) => basename(p));
    }
  } catch { /* fall back to the main list */ }
  if (!names) return [MAIN_LIST];
  let hasMain = false;
  const custom = new Set();
  for (const raw of names) {
    const name = listNameFromFile(raw);
    if (name === MAIN_LIST) hasMain = true;
    else if (name) custom.add(name);
  }
  const lists = [];
  if (hasMain) lists.push(MAIN_LIST);
  lists.push(...[...custom].sort());
  return lists;
}

function location() {
  const space = spaces().find((s) => s.active), f = focused();
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder || null, folder: space?.folder ?? null, on, space: space?.id ?? null };
}
const locationKey = (place = location()) => JSON.stringify([place.space, place.cwd, place.folder, place.on]);

// Split text into `{ content, eol }` entries so untouched lines rejoin byte-for-byte.
export function splitLines(text) {
  const s = String(text ?? "");
  const out = [];
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    if (ch === 13 && s.charCodeAt(i + 1) === 10) {
      out.push({ content: s.slice(start, i), eol: "\r\n" });
      i++;
      start = i + 1;
    } else if (ch === 10) {
      out.push({ content: s.slice(start, i), eol: "\n" });
      start = i + 1;
    }
  }
  if (start < s.length) out.push({ content: s.slice(start), eol: "" });
  return out;
}

function fenceStep(line, current) {
  const m = FENCE_RE.exec(line);
  if (!m) return current;
  const run = m[1];
  if (!current) return { ch: run[0], len: run.length };
  if (run[0] === current.ch && run.length >= current.len && line.slice(m[0].length).trim() === "") return null;
  return current;
}

// Single pass classifying headings, fenced code blocks, and unclosed fences.
function scanDocument(lines) {
  const rows = [];
  const sections = [];
  let fence = null;
  let curSection = null;
  let curKind = "other";
  let curTitle = "";

  for (let i = 0; i < lines.length; i++) {
    const content = lines[i].content;
    const nextFence = fenceStep(content, fence);
    if (nextFence !== fence) {
      fence = nextFence;
      rows.push({ inFence: true, isHeading: false, sectionKind: curKind, sectionTitle: curTitle });
      continue;
    }
    if (fence) {
      rows.push({ inFence: true, isHeading: false, sectionKind: curKind, sectionTitle: curTitle });
      continue;
    }
    const h = HEADING_RE.exec(content);
    if (h) {
      if (curSection) {
        curSection.endIdx = i;
        curSection.unclosedFence = false;
      }
      curTitle = h[1].trim();
      curKind = sectionKind(curTitle);
      curSection = { headIdx: i, endIdx: lines.length, kind: curKind, title: curTitle, unclosedFence: false };
      sections.push(curSection);
      rows.push({ inFence: false, isHeading: true, sectionKind: curKind, sectionTitle: curTitle });
      continue;
    }
    rows.push({ inFence: false, isHeading: false, sectionKind: curKind, sectionTitle: curTitle });
  }
  if (curSection) {
    curSection.endIdx = lines.length;
    curSection.unclosedFence = fence !== null;
  }
  return { rows, sections, endsInFence: fence !== null };
}

function sectionInsertIndex(lines, section) {
  let last = section.headIdx;
  for (let i = section.headIdx + 1; i < section.endIdx; i++) {
    if (lines[i].content.trim() !== "") last = i;
  }
  return last + 1;
}

function insertLineAt(lines, at, lineObj, eol, trailingAtEof) {
  if (at === lines.length) {
    if (lines.length > 0 && lines[at - 1].eol === "") lines[at - 1].eol = eol;
    lines.push({ content: lineObj.content, eol: trailingAtEof ? eol : "" });
    return;
  }
  lines.splice(at, 0, { content: lineObj.content, eol });
}

function appendSection(lines, heading, content, eol, hadTrailingEol) {
  if (lines.length > 0 && lines[lines.length - 1].eol === "") lines[lines.length - 1].eol = eol;
  if (lines.length > 0 && lines[lines.length - 1].content.trim() !== "") lines.push({ content: "", eol });
  lines.push({ content: heading, eol });
  lines.push({ content, eol: hadTrailingEol ? eol : "" });
}

function parseTaskLine(rawLine) {
  const m = TASK_LINE_RE.exec(rawLine);
  if (!m) return null;
  const [, indent, marker, box, gap, rest] = m;
  const trailMatch = /[ \t]*$/.exec(rest);
  const trailing = trailMatch ? trailMatch[0] : "";
  const core = trailing ? rest.slice(0, -trailing.length) : rest;
  if (!core.trim()) return null;

  let text = core;
  let release = null;
  const relMatch = RELEASE_SUFFIX_RE.exec(core);
  if (relMatch && relMatch[1].trim()) {
    release = relMatch[1].trim();
    text = core.slice(0, relMatch.index);
  }

  const lower = box.toLowerCase();
  const legacyWip = lower === " " && LEGACY_WIP_RE.test(text);
  const status = lower === "x" ? "done" : lower === "~" || legacyWip ? "wip" : "new";
  return { indent, marker, box, gap, core, text, release, trailing, status, legacyWip, rawLine };
}

function resolveTarget(text, lines, doc, target) {
  if (!target || typeof target !== "object") return null;
  if (typeof target.snapshot === "string" && target.snapshot !== text) return null;
  const line = lines[target.lineIndex];
  const row = doc.rows[target.lineIndex];
  if (!line || !row || row.inFence || row.isHeading) return null;
  if (line.content !== target.rawLine) return null;
  if (target.sectionKind !== undefined && row.sectionKind !== target.sectionKind) return null;
  if (target.sectionTitle !== undefined && row.sectionTitle !== target.sectionTitle) return null;
  const parsed = parseTaskLine(line.content);
  return parsed ? { line, row, parsed } : null;
}

const replaceBoxChar = (marker, statusChar) => marker.replace(/\[[ ~xX]\]/, `[${statusChar}]`);
const blockedFence = (text) => ({ conflict: false, blocked: true, reason: "unclosed-fence", changed: false, text });

export function nextStatus(status) {
  if (status === "new") return "wip";
  if (status === "wip") return "done";
  return "new";
}

export function createTemplate(projectName = "") {
  const title = String(projectName ?? "").trim();
  return `# Задачи${title ? ` ${title}` : ""}\n\n## Новые\n\n## Потом\n\n## Сделано\n`;
}

// Parse Markdown into display sections ordered: Новые, Потом, other headings, Сделано.
export function parseTasks(text) {
  const lines = splitLines(text);
  const doc = scanDocument(lines);
  const tasks = [];
  const otherBuckets = new Map();
  const buckets = Object.assign(Object.create(null), { new: [], later: [], done: [] });

  for (let i = 0; i < lines.length; i++) {
    const row = doc.rows[i];
    if (row.inFence || row.isHeading) continue;
    const parsed = parseTaskLine(lines[i].content);
    if (!parsed) continue;
    const task = { ...parsed, lineIndex: i, sectionKind: row.sectionKind, sectionTitle: row.sectionTitle };
    tasks.push(task);
    if (row.sectionKind === "other") {
      if (!otherBuckets.has(row.sectionTitle)) otherBuckets.set(row.sectionTitle, []);
      otherBuckets.get(row.sectionTitle).push(task);
    } else {
      buckets[row.sectionKind].push(task);
    }
  }

  const sections = [];
  if (buckets.new.length) sections.push({ id: "new", kind: "new", title: "", tasks: buckets.new });
  if (buckets.later.length) sections.push({ id: "later", kind: "later", title: "", tasks: buckets.later });
  for (const [title, list] of otherBuckets.entries()) {
    sections.push({ id: `other:${title}`, kind: "other", title, tasks: list });
  }
  if (buckets.done.length) sections.push({ id: "done", kind: "done", title: "", tasks: buckets.done });

  return { sections, tasks, openCount: tasks.filter((t) => t.status !== "done").length };
}

export function addTaskToText(text, taskText) {
  const clean = String(taskText ?? "").replace(/\r?\n/g, " ").trim();
  if (!clean) return { conflict: false, blocked: false, text, changed: false };
  const eol = detectEol(text);
  const newContent = `-[ ] ${clean}`;
  const lines = splitLines(text);
  if (!lines.length) {
    return { conflict: false, blocked: false, text: `## Новые${eol}${newContent}${eol}`, changed: true };
  }

  const doc = scanDocument(lines);
  const newSec = doc.sections.find((s) => s.kind === "new");
  if (newSec) {
    if (newSec.unclosedFence) return blockedFence(text);
    insertLineAt(lines, sectionInsertIndex(lines, newSec), { content: newContent }, eol, text.endsWith("\n"));
    return { conflict: false, blocked: false, text: joinLines(lines), changed: true };
  }

  if (doc.sections.length > 0) {
    const firstHead = doc.sections[0].headIdx;
    if (firstHead > 0 && lines[firstHead - 1].eol === "") lines[firstHead - 1].eol = eol;
    lines.splice(firstHead, 0,
      { content: "## Новые", eol },
      { content: newContent, eol },
      { content: "", eol },
    );
    return { conflict: false, blocked: false, text: joinLines(lines), changed: true };
  }

  if (doc.endsInFence) return blockedFence(text);
  appendSection(lines, "## Новые", newContent, eol, text.endsWith("\n"));
  return { conflict: false, blocked: false, text: joinLines(lines), changed: true };
}

export function setTaskStatusInText(text, target, status) {
  const lines = splitLines(text);
  const doc = scanDocument(lines);
  const resolved = resolveTarget(text, lines, doc, target);
  if (!resolved) return { conflict: true, blocked: false, changed: false, text };

  const { line, row, parsed } = resolved;
  const boxChar = status === "done" ? "x" : status === "wip" ? "~" : " ";
  const nextMarker = replaceBoxChar(parsed.marker, boxChar);
  let nextCore = parsed.core;
  if (status === "new" && LEGACY_WIP_RE.test(parsed.text)) {
    const stripped = parsed.text.replace(LEGACY_WIP_RE, "").replace(/^[ \t]+/, "");
    const suffix = parsed.release ? parsed.core.slice(parsed.text.length) : "";
    nextCore = stripped + suffix;
  }
  const updatedContent = `${parsed.indent}${nextMarker}${parsed.gap}${nextCore}${parsed.trailing}`;

  if (status === "done" && row.sectionKind !== "done") {
    const doneBefore = doc.sections.find((s) => s.kind === "done");
    if (doneBefore ? doneBefore.unclosedFence : doc.endsInFence) return blockedFence(text);
    const eol = detectEol(text);
    const hadTrailingEol = text.endsWith("\n");
    const [moved] = lines.splice(target.lineIndex, 1);
    moved.content = updatedContent;
    const afterDoc = scanDocument(lines);
    const doneSec = afterDoc.sections.find((s) => s.kind === "done");
    if (doneSec) {
      insertLineAt(lines, sectionInsertIndex(lines, doneSec), moved, eol, hadTrailingEol);
    } else {
      appendSection(lines, "## Сделано", updatedContent, eol, hadTrailingEol);
    }
  } else {
    line.content = updatedContent;
  }

  const out = joinLines(lines);
  return { conflict: false, blocked: false, changed: out !== text, text: out };
}

export function setTaskReleaseInText(text, target, rawTag) {
  const lines = splitLines(text);
  const doc = scanDocument(lines);
  const resolved = resolveTarget(text, lines, doc, target);
  if (!resolved) return { conflict: true, blocked: false, changed: false, text };

  const { line, parsed } = resolved;
  const tag = String(rawTag ?? "").replace(/[\r\n]/g, " ").replace(/[()]/g, "").trim();
  const nextCore = tag ? `${parsed.text} (выпуск ${tag})` : parsed.text;
  line.content = `${parsed.indent}${parsed.marker}${parsed.gap}${nextCore}${parsed.trailing}`;
  const out = joinLines(lines);
  return { conflict: false, blocked: false, changed: out !== text, text: out };
}

export class Tasks {
  init(_p, cx) {
    this.context = null;
    this.root = null;
    this.file = null;
    this.on = null;
    this.space = null;
    this.lists = [];
    this.selected = MAIN_LIST;
    this.openName = MAIN_LIST;
    this.missingList = null;
    this.backlogsSyncing = false;
    this.state = "loading"; // "loading" | "no-folder" | "not-git" | "missing" | "ready" | "error"
    this.rawText = null;
    this.parsed = emptyParsed();
    this.error = null;
    this.note = null;
    this.loading = false;
    this.busy = false;
    this.refreshPending = false;
    this.refreshQueued = false;
    this.closed = false;
    this.watcher = null;
    this.watched = null;
    this.folded = new Set(["done"]);
    this.editingRelease = null;
    this.editingTarget = null;
    this.releaseGen = 0;
    this.editingGen = 0;
    this.winActive = window()?.active ?? true;
    this.roots = new Map(); // location key -> root of a local project already opened here
    this.dirtyInputs = new Set();

    this.newInput = InputState.new({ placeholder: L("New task…", "Новая задача…") });
    this.newInput.on("submit", (_e, cx) => this.addTask(cx));
    this.releaseInput = InputState.new({ placeholder: L("Release tag (empty clears)", "Тег выпуска (пусто — убрать)") });
    this.listMenu = false;
    this.addingList = false;
    this.listInput = InputState.new({ placeholder: L("New list name", "Имя нового списка") });
    this.listInput.on("submit", (_e, cx) => this.createList(cx));

    this.refresh(cx);
    // Herdr does not re-render the block on project or focus switches, so poll
    // the location key and the per-space backlog selection.
    cx.timer.every(1000, (tcx) => {
      if (this.closed) return;
      // A throwing tick must not end the poll. "loading" with no load running is a dropped one.
      try {
        if (locationKey() !== this.context?.key || (this.state === "loading" && !this.loading)) this.refresh(tcx);
        else this.syncBacklogs(tcx);
      } catch { /* retried in a second */ }
    });
  }

  current(context) {
    return !this.closed && Boolean(context) && this.context === context && context.key === locationKey();
  }

  close() {
    this.closed = true;
    this.context = null;
    this.watcher?.cancel();
  }

  makeTarget(task, context = this.context, snapshot = this.rawText) {
    return {
      lineIndex: task.lineIndex,
      rawLine: task.rawLine,
      sectionKind: task.sectionKind,
      sectionTitle: task.sectionTitle,
      snapshot,
      file: this.file,
      context,
    };
  }

  publishCount(spaceId, count) {
    if (!spaceId) return;
    const prev = shared(COUNTS_KEY) ?? {};
    const cur = Object.hasOwn(prev, spaceId) ? prev[spaceId] : null;
    if (cur === count) return;
    const next = { ...prev };
    if (count === null) delete next[spaceId];
    else next[spaceId] = count;
    setShared(COUNTS_KEY, next);
  }

  setContent(text, spaceId) {
    this.state = "ready";
    this.error = null;
    this.rawText = text;
    this.parsed = parseTasks(text);
    this.publishCount(spaceId, this.parsed.openCount);
  }

  clearContent(state, spaceId, { error = null, note = null } = {}) {
    this.state = state;
    this.error = error;
    if (note !== null) this.note = note;
    this.rawText = null;
    this.parsed = emptyParsed();
    this.editingRelease = null;
    this.editingTarget = null;
    this.editingGen = 0;
    this.publishCount(spaceId, null);
  }

  setOpenState(context, { lists, selected, openName, missing, file, text = null, error = null }) {
    if (this.context !== context) return;
    if (file !== this.file) {
      this.editingRelease = null;
      this.editingTarget = null;
      this.editingGen = 0;
    }
    this.lists = lists;
    this.selected = selected;
    this.openName = openName;
    this.missingList = missing;
    this.file = file;
    if (error !== null) this.clearContent("error", context.space, { error });
    else if (text === null) this.clearContent("missing", context.space);
    else this.setContent(text, context.space);
  }

  async loadListState(context, lists, selected) {
    const resolved = resolveOpenList(lists, selected);
    const file = join(this.root, fileNameForList(resolved.openName));
    let text;
    try {
      text = await readTextFile(file, { on: this.on });
    } catch (e) {
      if (this.context === context) this.setOpenState(context, { lists, selected, openName: resolved.openName, missing: resolved.missing, file, error: String(e?.message ?? e) });
      return;
    }
    if (this.context !== context) return;
    if (text === null && resolved.openName !== MAIN_LIST) {
      // The selected list vanished between listing and reading: fall back to main with a note.
      const fallbackLists = lists.filter((name) => name !== resolved.openName);
      const fallbackResolved = resolveOpenList(fallbackLists, selected);
      const fallbackFile = join(this.root, fileNameForList(fallbackResolved.openName));
      let fallbackText;
      try {
        fallbackText = await readTextFile(fallbackFile, { on: this.on });
      } catch (e) {
        if (this.context === context) this.setOpenState(context, { lists: fallbackLists, selected, openName: fallbackResolved.openName, missing: fallbackResolved.missing, file: fallbackFile, error: String(e?.message ?? e) });
        return;
      }
      if (this.context !== context) return;
      this.setOpenState(context, { lists: fallbackLists, selected, openName: fallbackResolved.openName, missing: fallbackResolved.missing, file: fallbackFile, text: fallbackText });
      return;
    }
    this.setOpenState(context, { lists, selected, openName: resolved.openName, missing: resolved.missing, file, text });
  }

  async fallbackToMain(context, missingName) {
    const lists = (await listRootFiles(this.root, this.on)).filter((name) => name !== missingName);
    if (this.context !== context) return;
    await this.loadListState(context, lists, this.selected);
  }

  drainPending(context, cx) {
    if (!this.refreshPending || !this.current(context)) return;
    this.refreshPending = false;
    this.refresh(cx, true);
  }

  // Defer refresh triggered by render() into a microtask so render never touches
  // watchers, processes, files, shared state, timers, or synchronous notify().
  scheduleRefresh(cx) {
    if (this.refreshQueued || !cx?.spawn) return;
    this.refreshQueued = true;
    cx.spawn(async (acx) => {
      await Promise.resolve();
      this.refreshQueued = false;
      if (this.closed) return;
      this.refresh(acx, true, { skipBacklogs: true });
    });
  }

  watch(root, context, cx) {
    if (this.on || this.watched === root || !cx?.spawn) return;
    this.watcher?.cancel();
    this.watched = root;
    cx.spawn(async (acx) => {
      try {
        while (this.current(context) && this.watched === root) {
          this.watcher = watchFolder(root);
          const paths = await this.watcher;
          if (!this.current(context)) return;
          if (!paths?.some((p) => samePath(p, root) || samePath(p, this.file) || listNameFromFile(basename(p)) !== null)) continue;
          if (this.busy || this.loading) this.refreshPending = true;
          else this.scheduleRefresh(acx);
        }
      } catch { /* Focus changes trigger the next refresh when folder watching is unavailable. */ } finally {
        if (this.context === context && this.watched === root) this.watched = null;
      }
    });
  }

  resetContext(place, nextKey) {
    this.watcher?.cancel();
    this.watched = null;
    this.context = { key: nextKey, space: place.space, cwd: place.cwd, folder: place.folder, on: place.on };
    this.root = null;
    this.file = null;
    this.on = place.on;
    this.space = place.space;
    this.lists = [];
    this.selected = MAIN_LIST;
    this.openName = MAIN_LIST;
    this.missingList = null;
    this.rawText = null;
    this.parsed = emptyParsed();
    this.error = null;
    this.note = null;
    this.loading = false;
    this.busy = false;
    this.refreshPending = false;
    this.editingRelease = null;
    this.editingTarget = null;
    this.editingGen = 0;
    this.listMenu = false;
    this.addingList = false;
    this.state = place.cwd ? "loading" : "no-folder";
    for (const input of [this.newInput, this.releaseInput, this.listInput]) this.clearInput(input);
  }

  // Herdr may refuse set_value outside an event handler: retry on the next event.
  clearInput(input) {
    try { input.set_value(""); this.dirtyInputs.delete(input); } catch { this.dirtyInputs.add(input); }
  }

  flushInputs() {
    for (const input of this.dirtyInputs) this.clearInput(input);
  }

  // The Refresh button also forgets where the project root is.
  rescan(cx) {
    this.roots.delete(this.context?.key);
    if (!this.loading && !this.busy) this.root = null;
    this.refresh(cx);
  }

  async readBacklogs() {
    try {
      return parseBacklogs(await readTextFile(BACKLOGS_FILE()));
    } catch {
      return parseBacklogs(null);
    }
  }

  async writeSelection(spaceId, name) {
    for (let attempt = 0; attempt < 5; attempt++) {
      let raw = null;
      try { raw = await readTextFile(BACKLOGS_FILE()); } catch { raw = null; }
      const data = parseBacklogs(raw);
      if (selectedListFor(data, spaceId) === name) return true;
      const next = serializeBacklogs(setSelectedList(data, spaceId, name));
      let check = null;
      try { check = await readTextFile(BACKLOGS_FILE()); } catch { check = null; }
      if (check !== raw) continue;
      if (raw === null) await ensureDataDir();
      try {
        await writeTextFile(BACKLOGS_FILE(), next, raw);
        return true;
      } catch { /* CAS conflict or unwritable */ }
    }
    return false;
  }

  async hasGitEntry(dir, on) {
    const target = join(dir, ".git");
    try {
      if (!on && window()?.platform === "windows") {
        const r = await exec("powershell", ["-NoProfile", "-Command", "if (Test-Path -LiteralPath $args[0]) { exit 0 } else { exit 1 }", target], { timeout: 8000 });
        return r.code === 0;
      }
      const r = await exec("test", ["-e", target], { on, timeout: 8000 });
      return r.code === 0;
    } catch {
      return false;
    }
  }

  async resolveRoot(place, context) {
    const common = await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: place.cwd, on: place.on, timeout: 15000 });
    if (!this.current(context)) return undefined;
    const commonOut = (common.stdout ?? "").trim();
    if (!(common.code === 0 && commonOut)) {
      if (!NOT_GIT_RE.test(common.stderr ?? "")) return null;
      return native(context.folder || place.cwd);
    }
    const wt = await exec("git", ["worktree", "list", "--porcelain"], { cwd: place.cwd, on: place.on, timeout: 15000 });
    if (!this.current(context)) return undefined;
    if (wt.code !== 0) return null;
    const line = (wt.stdout ?? "").split(/\r?\n/).find((row) => row.startsWith("worktree "));
    const first = line ? line.slice("worktree ".length).trim() : "";
    if (!first) return null;
    if (await this.hasGitEntry(first, place.on)) {
      if (!this.current(context)) return undefined;
      return native(first);
    }
    const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd: place.cwd, on: place.on, timeout: 15000 });
    if (!this.current(context)) return undefined;
    if (top.code === 0 && top.stdout.trim()) return native(top.stdout.trim());
    return null;
  }

  syncBacklogs(cx) {
    if (this.closed || this.backlogsSyncing || !this.context || !this.root) return;
    const context = this.context;
    this.backlogsSyncing = true;
    cx.spawn(async (acx) => {
      try {
        const data = await this.readBacklogs();
        if (this.closed || !this.current(context)) return;
        const selected = selectedListFor(data, context.space);
        if (selected === this.selected) return;
        this.selected = selected;
        if (this.loading || this.busy) { this.refreshPending = true; return; }
        this.refresh(acx, true, { skipBacklogs: true });
      } finally {
        this.backlogsSyncing = false;
      }
    });
  }

  selectList(name, cx) {
    if (!this.root || this.busy || this.loading || !this.current(this.context)) return;
    if (name !== MAIN_LIST && !isCustomListName(name)) return;
    if (name !== MAIN_LIST && !this.lists.includes(name)) return;
    const context = this.context;
    if (!context.space) return;
    this.busy = true;
    this.note = null;
    this.editingRelease = null;
    this.editingTarget = null;
    this.editingGen = 0;
    cx?.notify?.();
    cx.spawn(async (acx) => {
      try {
        const ok = await this.writeSelection(context.space, name);
        if (!this.current(context)) return;
        if (!ok) {
          this.note = L("Could not save the backlog selection.", "Не удалось сохранить выбор списка.");
          return;
        }
        const lists = await listRootFiles(this.root, this.on);
        if (!this.current(context)) return;
        await this.loadListState(context, lists, name);
      } catch (e) {
        if (this.current(context)) this.clearContent("error", context.space, { error: String(e?.message ?? e) });
      } finally {
        if (this.context === context) this.busy = false;
        acx?.notify?.();
        this.drainPending(context, acx);
      }
    });
  }

  // Returns a note when the new file could not be hidden from Git, otherwise null.
  async excludeFromGit(root, name) {
    try {
      const r = await exec("git", ["rev-parse", "--path-format=absolute", "--git-path", "info/exclude"], { cwd: root, timeout: 15000 });
      if (r.code !== 0 && NOT_GIT_RE.test(r.stderr ?? "")) return null;
      if (r.code !== 0 || !r.stdout.trim()) throw new Error(r.stderr);
      const file = native(r.stdout.trim());
      const text = await readTextFile(file);
      if (splitLines(text).some((line) => line.content === name)) return null;
      const eol = detectEol(text);
      const head = text && !text.endsWith("\n") ? text + eol : text ?? "";
      await writeTextFile(file, head + name + eol, text);
      return null;
    } catch {
      return L(`Created, but could not add ${name} to info/exclude.`, `Файл создан, но не удалось добавить ${name} в info/exclude.`);
    }
  }

  createList(cx) {
    const context = this.context, root = this.root;
    if (!this.addingList || !root || this.on || this.busy || this.loading || !context?.space || !this.current(context)) return;
    const name = this.listInput.value().trim();
    if (!isCustomListName(name)) {
      this.note = L("Name: a-z, 0-9 or hyphen, up to 32, not main/local.", "Имя: a-z, 0-9 или дефис, до 32 знаков, не main/local.");
      cx?.notify?.();
      return;
    }
    const fileName = fileNameForList(name);
    this.busy = true;
    this.note = null;
    cx?.notify?.();
    cx.spawn(async (acx) => {
      let created = false, warning = null;
      try {
        await writeTextFile(join(root, fileName), createTemplate(basename(root)), null);
        created = true;
        warning = await this.excludeFromGit(root, fileName);
      } catch {
        if (this.current(context)) this.note = L(`${fileName} was not created: it may already exist.`, `Файл ${fileName} не создан: возможно, он уже есть.`);
      }
      if (this.context !== context) return;
      this.busy = false;
      if (created && this.current(context)) {
        this.addingList = false;
        this.clearInput(this.listInput);
        this.lists = [...this.lists, name];
        this.selectList(name, acx);
        this.note = warning;
      }
      acx?.notify?.();
      if (!this.busy) this.drainPending(context, acx);
    });
  }

  refresh(cx, quiet = false, { skipBacklogs = false } = {}) {
    if (this.closed) return;
    const place = location(), nextKey = locationKey(place);
    const reset = nextKey !== this.context?.key;
    if (reset) {
      this.resetContext(place, nextKey);
      this.root = this.roots.get(nextKey) ?? null;
    }
    const context = this.context;
    if (!place.cwd) {
      this.clearContent("no-folder", place.space);
      if (!quiet || reset) cx?.notify?.();
      return;
    }
    if (this.loading || this.busy) {
      this.refreshPending = true;
      return;
    }
    this.loading = true;
    this.refreshPending = false;
    if (!quiet || reset) cx?.notify?.();
    const readSelection = !skipBacklogs || reset || !this.root;
    cx.spawn(async (acx) => {
      try {
        if (!this.root) {
          const root = await this.resolveRoot(place, context);
          if (!this.current(context)) return;
          if (root === undefined) return;
          if (root === null) {
            this.file = null;
            this.clearContent("not-git", context.space);
            return;
          }
          this.root = root;
          if (!place.on) this.roots.set(context.key, root);
          this.on = place.on;
          this.space = context.space;
        }
        if (readSelection) {
          const data = await this.readBacklogs();
          if (!this.current(context)) return;
          this.selected = selectedListFor(data, context.space);
        }
        const lists = await listRootFiles(this.root, place.on);
        if (!this.current(context)) return;
        // Arm the watcher before reading so edits during the read are queued.
        this.watch(this.root, context, acx);
        await this.loadListState(context, lists, this.selected);
      } catch (e) {
        if (this.current(context)) this.clearContent("error", context.space, { error: String(e?.message ?? e) });
      } finally {
        if (this.context === context) this.loading = false;
        acx?.notify?.();
        this.drainPending(context, acx);
      }
    });
  }

  createFile(cx, context = this.context) {
    if (!this.file || this.on || this.loading || this.busy || this.state !== "missing" || !this.current(context)) return;
    const file = this.file, spaceId = context.space;
    const content = createTemplate(basename(this.root));
    this.busy = true;
    this.note = null;
    cx?.notify?.();
    cx.spawn(async (acx) => {
      try {
        await writeTextFile(file, content, null);
        if (!this.current(context)) return;
        this.setContent(content, spaceId);
        if (!this.lists.includes(MAIN_LIST)) this.lists = [MAIN_LIST, ...this.lists];
      } catch (e) {
        if (this.current(context)) {
          this.note = String(e?.message ?? e);
          this.refreshPending = true;
        }
      } finally {
        if (this.context === context) this.busy = false;
        acx?.notify?.();
        this.drainPending(context, acx);
      }
    });
  }

  mutate(cx, applyFn, { onSuccess = null, retryOnCas = false, context = this.context } = {}) {
    if (!this.file || this.on || this.loading || this.busy || this.state !== "ready" || !this.current(context)) return;
    const file = this.file, spaceId = context.space;
    this.busy = true;
    this.note = null;
    cx?.notify?.();
    cx.spawn(async (acx) => {
      try {
        const attempts = retryOnCas ? 2 : 1;
        for (let attempt = 0; attempt < attempts; attempt++) {
          const fresh = await readTextFile(file, { on: null });
          if (!this.current(context)) return;
          if (fresh === null) {
            if (this.openName !== MAIN_LIST) {
              await this.fallbackToMain(context, this.openName);
              return;
            }
            const label = basename(file);
            this.clearContent("missing", spaceId, {
              note: L(`${label} was removed or exceeds 1 MB.`, `Файл ${label} удалён или больше 1 МБ.`),
            });
            return;
          }
          const res = applyFn(fresh);
          if (res.blocked) {
            const label = basename(file);
            this.setContent(fresh, spaceId);
            this.note = L(`Cannot insert: unclosed code block in ${label}.`, `Нельзя вставить: незакрытый блок кода в ${label}.`);
            return;
          }
          if (res.conflict) {
            this.setContent(fresh, spaceId);
            this.editingRelease = null;
            this.editingTarget = null;
            this.editingGen = 0;
            this.note = L("Task changed externally — reloaded.", "Строка изменилась извне — файл перечитан.");
            return;
          }
          if (!res.changed) {
            this.setContent(fresh, spaceId);
            onSuccess?.();
            return;
          }
          try {
            await writeTextFile(file, res.text, fresh);
          } catch {
            if (retryOnCas && attempt + 1 < attempts) continue;
            const latest = await readTextFile(file, { on: null }).catch(() => null);
            if (!this.current(context)) return;
            this.editingRelease = null;
            this.editingTarget = null;
            this.editingGen = 0;
            if (latest !== null) {
              this.setContent(latest, spaceId);
              this.note = L("File changed concurrently — reloaded.", "Файл изменился параллельно — перечитан.");
            } else if (this.openName !== MAIN_LIST) {
              await this.fallbackToMain(context, this.openName);
            } else {
              this.clearContent("missing", spaceId);
              this.note = L("File changed concurrently — reloaded.", "Файл изменился параллельно — перечитан.");
            }
            return;
          }
          if (!this.current(context)) return;
          this.setContent(res.text, spaceId);
          onSuccess?.();
          return;
        }
      } catch (e) {
        if (this.current(context)) this.note = String(e?.message ?? e);
      } finally {
        if (this.context === context) this.busy = false;
        acx?.notify?.();
        this.drainPending(context, acx);
      }
    });
  }

  addTask(cx) {
    // A field not cleared on a project switch may hold the other project's text.
    if (this.dirtyInputs.has(this.newInput)) return this.flushInputs();
    const value = this.newInput.value().trim();
    if (!value) return;
    this.mutate(cx, (fresh) => addTaskToText(fresh, value), {
      retryOnCas: true,
      onSuccess: () => { this.clearInput(this.newInput); },
    });
  }

  cycleTask(task, cx, target = this.makeTarget(task)) {
    if (!this.current(target.context)) return;
    if (target.file !== this.file || (typeof target.snapshot === "string" && target.snapshot !== this.rawText)) {
      this.note = L("Task changed externally — reloaded.", "Строка изменилась извне — файл перечитан.");
      cx?.notify?.();
      return;
    }
    if (this.loading || this.busy) return;
    const next = nextStatus(task.status);
    this.mutate(cx, (fresh) => setTaskStatusInText(fresh, target, next), {
      context: target.context,
      onSuccess: () => {
        if (this.editingRelease === task.lineIndex) {
          this.editingRelease = null;
          this.editingTarget = null;
          this.editingGen = 0;
        }
      },
    });
  }

  openReleaseEditor(task, cx, target = this.makeTarget(task)) {
    if (this.on || this.busy || this.loading || !this.current(target.context)) return;
    if (target.file !== this.file || (typeof target.snapshot === "string" && target.snapshot !== this.rawText)) {
      this.note = L("Task changed externally — reloaded.", "Строка изменилась извне — файл перечитан.");
      cx?.notify?.();
      return;
    }
    if (this.editingRelease === task.lineIndex) {
      this.editingRelease = null;
      this.editingTarget = null;
      this.editingGen = 0;
      cx?.notify?.();
      return;
    }
    const gen = ++this.releaseGen;
    this.editingRelease = task.lineIndex;
    this.editingTarget = target;
    this.editingGen = gen;
    this.releaseInput.set_value(task.release ?? "");
    this.releaseInput.on("submit", (_e, ecx) => this.saveReleaseFor(target, gen, ecx));
    cx?.timer?.after?.(20, () => this.releaseInput.focus());
    cx?.notify?.();
  }

  cancelRelease(target, gen, cx) {
    if (gen !== this.editingGen || this.editingTarget !== target) return;
    this.editingRelease = null;
    this.editingTarget = null;
    this.editingGen = 0;
    cx?.notify?.();
  }

  saveReleaseFor(target, gen, cx) {
    if (!target || gen !== this.editingGen || this.editingTarget !== target) return;
    if (!this.current(target.context) || target.file !== this.file) return;
    const value = this.releaseInput.value();
    this.mutate(cx, (fresh) => setTaskReleaseInText(fresh, target, value), {
      context: target.context,
      onSuccess: () => {
        if (this.editingGen === gen) {
          this.editingRelease = null;
          this.editingTarget = null;
          this.editingGen = 0;
        }
      },
    });
  }

  saveRelease(cx) {
    this.saveReleaseFor(this.editingTarget, this.editingGen, cx);
  }

  // ── drawing ──

  button(t, id, glyph, fallback, hint, fn, enabled = true) {
    return div().id(id).h(25).min_w(24).px(5).flex().items_center().justify_center().rounded(radius(5))
      .text_color(enabled ? t.muted : t.dim).tooltip(hint)
      .when(enabled, (e) => e.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(fn))
      .child(style("agency") === true ? svg(px(glyph)).size(15) : fallback);
  }

  field(t, el) {
    return div().w_full().min_w(0).px(8).py(5).rounded(radius(6)).border_1().border_color(t.input).bg(t.background)
      .on_mouse_down("left", (_e, cx) => { this.flushInputs(); cx.stop_propagation(); }).child(el);
  }

  statusIcon(t, status) {
    if (status === "done") {
      return div().size(12).flex_none().flex().items_center().justify_center().rounded(radius(2))
        .bg(alpha(t.done, "24")).border_1().border_color(t.done)
        .child(svg(px("check")).size(9).text_color(t.done));
    }
    if (status === "wip") {
      return div().size(12).flex_none().flex().items_center().justify_center().rounded(radius(2))
        .bg(alpha(t.working, "24")).border_1().border_color(t.working)
        .child(div().size(4).rounded(radius(2)).bg(t.working));
    }
    return div().size(12).flex_none().rounded(radius(2)).border_1().border_color(t.dim);
  }

  menuItem(t, id, label, checked, fn) {
    return h_flex().id(id).flex_none().h(22).px(6).gap(6).items_center().min_w(0).rounded(radius(4)).cursor_pointer()
      .text_size(fontSize("files.meta")).text_color(checked ? t.accent : t.foreground).hover((s) => s.bg(t.hover)).on_click(fn)
      .child(div().w(12).flex_none().child(checked ? "✓" : ""))
      .child(div().min_w(0).truncate().child(label));
  }

  sectionTitle(sec) {
    if (sec.kind === "new") return labelFont() ? L("NEW", "НОВЫЕ") : L("New", "Новые");
    if (sec.kind === "later") return labelFont() ? L("LATER", "ПОТОМ") : L("Later", "Потом");
    if (sec.kind === "done") return labelFont() ? L("DONE", "СДЕЛАНО") : L("Done", "Сделано");
    return sec.title || (labelFont() ? L("OTHER", "ПРОЧЕЕ") : L("Other", "Прочее"));
  }

  taskRow(t, task, ctxSnap, rawSnap) {
    const canEdit = !this.on;
    const isDone = task.status === "done";
    const target = this.makeTarget(task, ctxSnap, rawSnap);
    const editing = this.editingRelease === task.lineIndex && this.editingTarget?.file === target.file;
    const editorTarget = this.editingTarget;
    const editorGen = this.editingGen;
    const nextHint = task.status === "new"
      ? L("Mark in progress", "Отметить «в работе»")
      : task.status === "wip"
        ? L("Mark done", "Отметить «готово»")
        : L("Reopen task", "Вернуть в новые");
    const row = h_flex().id(`task-row-${task.lineIndex}`).min_h(metric("files.row")).py(2).px(4).gap(6).flex_none().min_w(0).overflow_hidden().items_center().rounded(radius(5))
      .hover((s) => s.bg(t.hover))
      .child(div().id(`task-toggle-${task.lineIndex}`).size(20).flex_none().flex().items_center().justify_center().rounded(radius(4))
        .tooltip(canEdit ? nextHint : L("Read-only on remote machine", "Только чтение на удалённой машине"))
        .when(canEdit && !this.busy, (e) => e.cursor_pointer().hover((s) => s.bg(t.selected)).on_click((_e, cx) => this.cycleTask(task, cx, target)))
        .when(this.busy, (e) => e.opacity(0.5))
        .child(this.statusIcon(t, task.status)))
      .child(div().flex_1().min_w(0).truncate().text_size(fontSize("files.body"))
        .text_color(isDone ? t.dim : t.foreground)
        .tooltip(task.core)
        .child(isDone ? (task.text || task.core) : task.core))
      .when(isDone && (Boolean(task.release) || canEdit), (e) => e.child(
        div().id(`task-release-${task.lineIndex}`).flex_none().max_w(96).h(18).px(5).flex().items_center().rounded(radius(4))
          .border_1().border_color(task.release ? alpha(t.done, "55") : t.border)
          .bg(task.release ? alpha(t.done, "14") : t.background)
          .text_size(fontSize("files.badge")).text_color(task.release ? t.done : t.dim)
          .tooltip(task.release ? `${task.release}` : L("Set release tag", "Указать выпуск"))
          .when(canEdit && !this.busy, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.openReleaseEditor(task, cx, target)))
          .child(div().min_w(0).truncate().child(task.release || L("release", "выпуск")))));

    if (!editing) return [row];
    return [
      row,
      h_flex().id(`task-release-editor-${task.lineIndex}`).flex_none().min_w(0).pl(26).pr(4).pb(4).gap(4).items_center()
        .on_key_down((e, cx) => {
          if (e.key === "escape" && this.current(ctxSnap)) {
            this.cancelRelease(editorTarget, editorGen, cx);
            cx.stop_propagation();
            cx.notify();
          }
        })
        .child(div().flex_1().min_w(0).child(this.field(t, Input.new(this.releaseInput).h(18).text_size(fontSize("files.meta")).text_color(t.foreground))))
        .child(div().id(`task-release-save-${task.lineIndex}`).h(24).px(6).flex_none().flex().items_center().rounded(radius(4))
          .border_1().border_color(t.border).text_size(fontSize("files.meta")).text_color(t.foreground)
          .when(!this.busy, (e) => e.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.saveReleaseFor(editorTarget, editorGen, cx)))
          .child("↵"))
        .child(div().id(`task-release-cancel-${task.lineIndex}`).h(24).px(6).flex_none().flex().items_center().rounded(radius(4))
          .text_size(fontSize("files.meta")).text_color(t.dim).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => this.cancelRelease(editorTarget, editorGen, cx))
          .child("×")),
    ];
  }

  sectionsView(t, ctxSnap, rawSnap) {
    const rows = [];
    if (!this.parsed.sections.length) {
      rows.push(div().p(8).text_size(fontSize("files.hint")).text_color(t.dim)
        .child(L("No tasks yet.", "Задач пока нет.")));
      return rows;
    }
    for (const sec of this.parsed.sections) {
      const open = !this.folded.has(sec.id);
      rows.push(h_flex().id(`tasks-sec-${sec.id}`).h(24).flex_none().min_w(0).px(6).gap(6).items_center().cursor_pointer()
        .text_size(fontSize("files.meta")).text_color(t.dim).when(Boolean(labelFont()), (e) => e.font_family(labelFont()))
        .hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => { open ? this.folded.add(sec.id) : this.folded.delete(sec.id); cx.notify(); })
        .child(div().min_w(0).truncate().child(this.sectionTitle(sec)))
        .child(div().flex_none().child(String(sec.tasks.length)))
        .child(div().flex_1().min_w(0))
        .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none()));
      if (open) {
        for (const task of sec.tasks) rows.push(...this.taskRow(t, task, ctxSnap, rawSnap));
      }
    }
    return rows;
  }

  render(cx) {
    const active = window()?.active ?? true;
    const keyChanged = locationKey() !== this.context?.key;
    const regainsFocus = active && this.winActive === false;
    this.winActive = active;
    if (cx && (keyChanged || regainsFocus)) this.scheduleRefresh(cx);

    const ctxSnap = this.context;
    const rawSnap = this.rawText;
    const fileSnap = this.file;
    const onSnap = this.on;
    const listsSnap = listChoices(this.lists);
    const openNameSnap = this.openName;
    const missingSnap = this.missingList;
    const fileLabel = fileSnap ? basename(fileSnap) : FILENAME;
    const showLists = Boolean(fileSnap) && (!onSnap || listsSnap.length > 1);
    const listLabel = (name) => (name === MAIN_LIST ? L("main", "основной") : name);
    const t = safeTheme(theme());
    const head = (text) => div().font_weight(appearance().weights.semibold).when(Boolean(labelFont()), (el) => el.font_family(labelFont())).child(text);
    const message = this.state === "no-folder"
      ? L("No project folder selected.", "Папка проекта не выбрана.")
      : this.state === "not-git"
        ? L("Not a git repository.", "Не git-репозиторий.")
        : this.state === "error"
          ? this.error
          : this.state === "loading" && !this.rawText
            ? L("Loading tasks…", "Загружаю задачи…")
            : null;
    const ready = this.state === "ready";
    const missing = this.state === "missing";
    const canEdit = !this.on;

    return v_flex().id("tasks").size_full().min_h(0).min_w(0).rounded(radius(10)).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(fontSize("files.body"))
      .on_mouse_down("left", () => this.flushInputs())
      .child(h_flex().h(metric("files.toolbar")).flex_none().min_w(0).px(10).gap(4).items_center().border_b(1).border_color(t.border)
        .child(head(labelFont() ? L("TASKS", "БЭКЛОГ") : L("Tasks", "Бэклог")))
        .when(ready, (el) => el.child(div().id("tasks-count").flex_none().px(5).py(1).rounded(radius(4)).border_1().border_color(t.border)
          .text_size(fontSize("files.badge")).text_color(this.parsed.openCount > 0 ? t.muted : t.dim)
          .when(Boolean(labelFont()), (e) => e.font_family(labelFont()))
          .child(String(this.parsed.openCount))))
        .child(div().flex_1().min_w(0).truncate().px(4).text_size(fontSize("files.meta")).text_color(t.dim).child(this.root ? basename(this.root) : ""))
        .when(this.loading || this.busy, (el) => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.dim).spin(900)))
        .when(ready && Boolean(fileSnap), (el) => el.child(this.button(t, "tasks-open", "file", "↗", L(`Open ${fileLabel}`, `Открыть ${fileLabel}`), () => {
          if (this.current(ctxSnap)) openFile(fileSnap, onSnap, ctxSnap.space);
        })))
        .child(this.button(t, "tasks-refresh", "refresh", "↻", L("Refresh", "Обновить"), (_e, cx) => this.rescan(cx))))
      .when(showLists, (el) => el.child(h_flex().id("tasks-lists").flex_none().min_w(0).px(10).py(4).items_center().border_b(1).border_color(t.border)
        .child(h_flex().id("tasks-lists-button").min_w(0).h(20).px(6).gap(4).items_center().rounded(radius(4)).border_1().border_color(t.border)
          .text_size(fontSize("files.badge")).text_color(t.foreground).tooltip(fileLabel).cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => {
            if (!this.current(ctxSnap)) return this.refresh(cx);
            this.listMenu = !this.listMenu && !this.addingList;
            this.addingList = false;
            this.note = null;
            cx.notify();
          })
          .child(div().min_w(0).truncate().child(listLabel(openNameSnap)))
          .child(div().flex_none().text_color(t.dim).child("▾")))))
      .when(showLists && this.listMenu, (el) => el.child(v_flex().id("tasks-lists-menu").flex_none().min_w(0).px(10).py(4).gap(1).border_b(1).border_color(t.border)
        .children(listsSnap.map((name) => this.menuItem(t, `tasks-list-item-${name}`, listLabel(name), name === openNameSnap, (_e, cx) => {
          if (!this.current(ctxSnap)) return this.refresh(cx);
          this.listMenu = false;
          if (name !== openNameSnap) this.selectList(name, cx);
          cx.notify();
        })))
        .when(!onSnap, (menu) => menu.child(this.menuItem(t, "tasks-lists-add", L("New list…", "Новый список…"), false, (_e, cx) => {
          if (!this.current(ctxSnap)) return this.refresh(cx);
          this.listMenu = false;
          this.addingList = true;
          this.note = null;
          this.clearInput(this.listInput);
          cx.timer?.after?.(20, () => this.listInput.focus());
          cx.notify();
        })))))
      .when(this.addingList && !onSnap && Boolean(fileSnap), (el) => el.child(div().id("tasks-list-new").flex_none().p(6).border_b(1).border_color(t.border)
        .child(this.field(t, Input.new(this.listInput).h(20).text_size(12).text_color(t.foreground)))))
      .when(ready && canEdit, (el) => el.child(div().flex_none().p(6).border_b(1).border_color(t.border)
        .child(this.field(t, Input.new(this.newInput).h(20).text_size(12).text_color(t.foreground)))))
      .child(v_flex().id("tasks-list").flex_1().min_h(0).min_w(0).overflow_y_scrollbar().p(6).gap(1)
        .when(Boolean(missingSnap), (el) => el.child(div().id("tasks-list-note").mx(4).mb(6).px(8).py(6).rounded(radius(6)).bg(alpha(t.blocked, "18")).text_size(fontSize("files.meta")).text_color(t.blocked)
          .child(L(`List ${missingSnap} was not found, showing main`, `Список ${missingSnap} не найден, показан основной`))))
        .when(Boolean(this.note), (el) => el.child(div().id("tasks-note").mx(4).mb(6).px(8).py(6).rounded(radius(6)).bg(alpha(t.blocked, "18")).text_size(fontSize("files.meta")).text_color(t.blocked).child(this.note)))
        .when(ready && !canEdit, (el) => el.child(div().mx(4).mb(6).text_size(fontSize("files.meta")).text_color(t.dim).child(L("Read-only on remote machine.", "На удалённой машине доступно только чтение."))))
        .when(Boolean(message), (el) => el.child(div().p(8).text_size(fontSize("files.hint")).text_color(this.state === "error" ? t.blocked : t.dim).child(message)))
        .when(missing, (el) => el.child(v_flex().p(8).gap(8).items_start()
          .child(div().text_size(fontSize("files.hint")).text_color(t.dim).child(L(`${fileLabel} was not found in this project.`, `В проекте нет файла ${fileLabel}.`)))
          .when(canEdit, (e) => e.child(div().id("tasks-create").h(28).px(10).flex().items_center().rounded(radius(6))
            .bg(this.busy ? t.raised : t.solid).text_color(this.busy ? t.dim : t.solid_foreground)
            .text_size(fontSize("files.meta")).font_weight(appearance().weights.semibold)
            .when(!this.busy, (b) => b.cursor_pointer().hover((s) => s.opacity(0.88)).on_click((_e, cx) => this.createFile(cx, ctxSnap)))
            .child(L(`Create ${fileLabel}`, `Создать ${fileLabel}`))))
          .when(!canEdit, (e) => e.child(div().text_size(fontSize("files.meta")).text_color(t.dim).child(L("Creating files on remote machines is unavailable.", "Создание файла на удалённой машине недоступно."))))))
        .when(ready, (el) => el.children(this.sectionsView(t, ctxSnap, rawSnap))));
  }
}
