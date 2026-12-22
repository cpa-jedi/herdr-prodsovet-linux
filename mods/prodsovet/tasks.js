import { appearance, fontSize, metric, radius, labelFont, style, L } from "./appearance.js";
// SPDX-License-Identifier: Apache-2.0
// ProdAdvice for Herdr: customized interface and behavior, 2026. See NOTICE.
// Tasks panel backed by BACKLOG.local.md at the focused Git project root:
// quick capture into "## Новые", cycle new -> in progress -> done -> new,
// move completed tasks into "## Сделано", edit release tags, and preserve
// all untouched lines and line endings byte-for-byte via atomic CAS writes.

import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { spaces, panes, focused, exec, readTextFile, writeTextFile, watchFolder, theme, shared, setShared, window } from "herdr";
import { alpha, basename, join, native, openFile, samePath, safeTheme } from "./filesystem.js";

const FILENAME = "BACKLOG.local.md";
const COUNTS_KEY = "prodsovet.tasks.counts";
const px = (name) => `mods/prodsovet/art/px/${name}.svg`;

const HEADING_RE = /^##[ \t]+(.+?)[ \t]*$/;
const FENCE_RE = /^[ \t]{0,3}(`{3,}|~{3,})/;
const TASK_LINE_RE = /^([ \t]*)(-\s*\[([ ~xX])\])([ \t]+)(.*)$/;
const LEGACY_WIP_RE = /^\(в работе(?:\s*,[^)]*|\s*)\)/i;
const RELEASE_SUFFIX_RE = / \(выпуск ([^)\r\n]+)\)$/;

const KNOWN_SECTIONS = {
  "новые": "new",
  "потом": "later",
  "сделано": "done",
};

function location() {
  const space = spaces().find((s) => s.active), f = focused();
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  const on = f?.pane === null ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null) : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder || null, on, space: space?.id ?? null };
}
const locationKey = (place = location()) => JSON.stringify([place.cwd, place.on]);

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

const joinLines = (lines) => lines.map((l) => l.content + l.eol).join("");
export const detectEol = (text) => (String(text ?? "").includes("\r\n") ? "\r\n" : "\n");

function fenceStep(line, current) {
  const m = FENCE_RE.exec(line);
  if (!m) return current;
  const run = m[1];
  if (!current) return { ch: run[0], len: run.length };
  if (run[0] === current.ch && run.length >= current.len && line.slice(m[0].length).trim() === "") return null;
  return current;
}

function sectionKind(title) {
  return KNOWN_SECTIONS[String(title ?? "").trim().toLowerCase()] ?? "other";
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

function findSectionRange(lines, kind) {
  let fence = null;
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    const nextFence = fenceStep(lines[i].content, fence);
    if (nextFence !== fence) { fence = nextFence; continue; }
    if (fence) continue;
    const h = HEADING_RE.exec(lines[i].content);
    if (!h) continue;
    if (start >= 0) return { headIdx: start, endIdx: i };
    if (sectionKind(h[1]) === kind) start = i;
  }
  return start >= 0 ? { headIdx: start, endIdx: lines.length } : null;
}

function firstHeadingIndex(lines) {
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    const nextFence = fenceStep(lines[i].content, fence);
    if (nextFence !== fence) { fence = nextFence; continue; }
    if (!fence && HEADING_RE.test(lines[i].content)) return i;
  }
  return -1;
}

function sectionInsertIndex(lines, range) {
  let last = range.headIdx;
  for (let i = range.headIdx + 1; i < range.endIdx; i++) {
    if (lines[i].content.trim() !== "") last = i;
  }
  return last + 1;
}

function replaceBoxChar(marker, statusChar) {
  return marker.replace(/\[[ ~xX]\]/, `[${statusChar}]`);
}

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
  const tasks = [];
  const otherBuckets = new Map();
  const buckets = { new: [], later: [], done: [] };
  let fence = null;
  let curKind = "other";
  let curTitle = "";

  for (let i = 0; i < lines.length; i++) {
    const content = lines[i].content;
    const nextFence = fenceStep(content, fence);
    if (nextFence !== fence) { fence = nextFence; continue; }
    if (fence) continue;

    const h = HEADING_RE.exec(content);
    if (h) {
      curTitle = h[1].trim();
      curKind = sectionKind(curTitle);
      continue;
    }

    const parsed = parseTaskLine(content);
    if (!parsed) continue;
    const task = { ...parsed, lineIndex: i, sectionKind: curKind, sectionTitle: curTitle };
    tasks.push(task);
    if (curKind === "other") {
      if (!otherBuckets.has(curTitle)) otherBuckets.set(curTitle, []);
      otherBuckets.get(curTitle).push(task);
    } else {
      buckets[curKind].push(task);
    }
  }

  const sections = [];
  if (buckets.new.length) sections.push({ id: "new", kind: "new", title: "", tasks: buckets.new });
  if (buckets.later.length) sections.push({ id: "later", kind: "later", title: "", tasks: buckets.later });
  for (const [title, list] of otherBuckets.entries()) {
    sections.push({ id: `other:${title}`, kind: "other", title, tasks: list });
  }
  if (buckets.done.length) sections.push({ id: "done", kind: "done", title: "", tasks: buckets.done });

  const openCount = tasks.filter((t) => t.status !== "done").length;
  return { sections, tasks, openCount };
}

export function addTaskToText(text, taskText) {
  const clean = String(taskText ?? "").replace(/\r?\n/g, " ").trim();
  if (!clean) return { text, changed: false };
  const eol = detectEol(text);
  const newContent = `-[ ] ${clean}`;
  const lines = splitLines(text);
  if (!lines.length) {
    return { text: `## Новые${eol}${newContent}${eol}`, changed: true };
  }

  const range = findSectionRange(lines, "new");
  if (range) {
    const at = sectionInsertIndex(lines, range);
    if (at === lines.length) {
      const prev = lines[at - 1];
      if (prev.eol === "") {
        prev.eol = eol;
        lines.push({ content: newContent, eol: "" });
      } else {
        lines.push({ content: newContent, eol });
      }
    } else {
      lines.splice(at, 0, { content: newContent, eol });
    }
    return { text: joinLines(lines), changed: true };
  }

  const firstHead = firstHeadingIndex(lines);
  if (firstHead >= 0) {
    if (firstHead > 0 && lines[firstHead - 1].eol === "") lines[firstHead - 1].eol = eol;
    lines.splice(firstHead, 0,
      { content: "## Новые", eol },
      { content: newContent, eol },
      { content: "", eol },
    );
    return { text: joinLines(lines), changed: true };
  }

  const last = lines[lines.length - 1];
  const hadTrailingEol = last.eol !== "";
  if (!hadTrailingEol) last.eol = eol;
  if (last.content.trim() !== "") lines.push({ content: "", eol });
  lines.push({ content: "## Новые", eol });
  lines.push({ content: newContent, eol: hadTrailingEol ? eol : "" });
  return { text: joinLines(lines), changed: true };
}

function sectionKindAtLine(lines, lineIndex) {
  let fence = null;
  let kind = "other";
  for (let i = 0; i < lineIndex; i++) {
    const nextFence = fenceStep(lines[i].content, fence);
    if (nextFence !== fence) { fence = nextFence; continue; }
    if (fence) continue;
    const h = HEADING_RE.exec(lines[i].content);
    if (h) kind = sectionKind(h[1]);
  }
  return kind;
}

export function setTaskStatusInText(text, target, status) {
  const lines = splitLines(text);
  const line = lines[target?.lineIndex];
  if (!line || line.content !== target.rawLine) return { conflict: true, changed: false, text };
  const parsed = parseTaskLine(line.content);
  if (!parsed) return { conflict: true, changed: false, text };

  const boxChar = status === "done" ? "x" : status === "wip" ? "~" : " ";
  const nextMarker = replaceBoxChar(parsed.marker, boxChar);
  let nextCore = parsed.core;
  if (status === "new" && LEGACY_WIP_RE.test(parsed.text)) {
    const stripped = parsed.text.replace(LEGACY_WIP_RE, "").replace(/^[ \t]+/, "");
    const suffix = parsed.release ? parsed.core.slice(parsed.text.length) : "";
    nextCore = stripped + suffix;
  }
  const updatedContent = `${parsed.indent}${nextMarker}${parsed.gap}${nextCore}${parsed.trailing}`;
  const curKind = sectionKindAtLine(lines, target.lineIndex);

  if (status === "done" && curKind !== "done") {
    const eol = detectEol(text);
    const hadTrailingEol = text.endsWith("\n");
    const [moved] = lines.splice(target.lineIndex, 1);
    moved.content = updatedContent;
    const doneRange = findSectionRange(lines, "done");
    if (doneRange) {
      const at = sectionInsertIndex(lines, doneRange);
      if (at === lines.length) {
        if (lines[at - 1].eol === "") lines[at - 1].eol = eol;
        moved.eol = hadTrailingEol ? eol : "";
      } else {
        moved.eol = eol;
      }
      lines.splice(at, 0, moved);
    } else {
      if (lines.length > 0 && lines[lines.length - 1].eol === "") lines[lines.length - 1].eol = eol;
      if (lines.length > 0 && lines[lines.length - 1].content.trim() !== "") lines.push({ content: "", eol });
      lines.push({ content: "## Сделано", eol });
      moved.eol = hadTrailingEol ? eol : "";
      lines.push(moved);
    }
  } else {
    line.content = updatedContent;
  }

  const out = joinLines(lines);
  return { conflict: false, changed: out !== text, text: out };
}

export function setTaskReleaseInText(text, target, rawTag) {
  const lines = splitLines(text);
  const line = lines[target?.lineIndex];
  if (!line || line.content !== target.rawLine) return { conflict: true, changed: false, text };
  const parsed = parseTaskLine(line.content);
  if (!parsed) return { conflict: true, changed: false, text };

  const tag = String(rawTag ?? "").replace(/[\r\n]/g, " ").replace(/[()]/g, "").trim();
  const nextCore = tag ? `${parsed.text} (выпуск ${tag})` : parsed.text;
  line.content = `${parsed.indent}${parsed.marker}${parsed.gap}${nextCore}${parsed.trailing}`;
  const out = joinLines(lines);
  return { conflict: false, changed: out !== text, text: out };
}

export class Tasks {
  init(_p, cx) {
    this.context = null;
    this.root = null;
    this.file = null;
    this.on = null;
    this.space = null;
    this.state = "loading"; // "loading" | "no-folder" | "not-git" | "missing" | "ready" | "error"
    this.rawText = null;
    this.parsed = { sections: [], tasks: [], openCount: 0 };
    this.error = null;
    this.note = null;
    this.loading = false;
    this.busy = false;
    this.closed = false;
    this.watcher = null;
    this.watched = null;
    this.folded = new Set(["done"]);
    this.editingRelease = null;
    this.editingTarget = null;
    this.winActive = window()?.active ?? true;

    this.newInput = InputState.new({ placeholder: L("New task…", "Новая задача…") });
    this.newInput.on("submit", (_e, cx) => this.addTask(cx));
    this.releaseInput = InputState.new({ placeholder: L("Release tag (empty clears)", "Тег выпуска (пусто — убрать)") });
    this.releaseInput.on("submit", (_e, cx) => this.saveRelease(cx));

    this.refresh(cx);
  }

  current(context) {
    return !this.closed && this.context === context && context?.key === locationKey();
  }

  close() {
    this.closed = true;
    this.context = null;
    this.watcher?.cancel();
  }

  publishCount(spaceId, count) {
    if (!spaceId) return;
    const prev = shared(COUNTS_KEY) ?? {};
    const cur = Object.prototype.hasOwnProperty.call(prev, spaceId) ? prev[spaceId] : null;
    if (cur === count) return;
    const next = { ...prev };
    if (count === null) delete next[spaceId];
    else next[spaceId] = count;
    setShared(COUNTS_KEY, next);
  }

  watch(root, file, cx) {
    if (this.on || this.watched === root || !cx?.spawn) return;
    this.watcher?.cancel();
    this.watched = root;
    const context = this.context;
    cx.spawn(async (cx) => {
      try {
        while (this.current(context) && this.watched === root) {
          this.watcher = watchFolder(root);
          const paths = await this.watcher;
          if (!this.current(context)) return;
          if (paths?.some((p) => samePath(p, file) || samePath(p, root)) && !this.busy) {
            this.refresh(cx, true);
          }
        }
      } catch { /* Focus changes trigger the next refresh when folder watching is unavailable. */ } finally {
        if (this.context === context && this.watched === root) this.watched = null;
      }
    });
  }

  refresh(cx, quiet = false) {
    const place = location(), nextKey = locationKey(place);
    if (nextKey !== this.context?.key) {
      this.watcher?.cancel();
      this.watched = null;
      this.context = { key: nextKey };
      this.root = null;
      this.file = null;
      this.on = place.on;
      this.space = place.space;
      this.rawText = null;
      this.parsed = { sections: [], tasks: [], openCount: 0 };
      this.error = null;
      this.note = null;
      this.loading = false;
      this.busy = false;
      this.editingRelease = null;
      this.editingTarget = null;
      this.state = place.cwd ? "loading" : "no-folder";
    }
    if (!place.cwd) {
      this.state = "no-folder";
      if (!quiet) cx?.notify?.();
      return;
    }
    if (this.loading || this.busy) return;
    const context = this.context;
    this.loading = true;
    if (!quiet) cx?.notify?.();
    cx.spawn(async (cx) => {
      try {
        if (!this.root) {
          const top = await exec("git", ["rev-parse", "--show-toplevel"], { cwd: place.cwd, on: place.on, timeout: 15000 });
          if (!this.current(context)) return;
          if (top.code !== 0 || !top.stdout.trim()) {
            this.state = "not-git";
            this.error = null;
            this.rawText = null;
            this.parsed = { sections: [], tasks: [], openCount: 0 };
            this.publishCount(place.space, null);
            return;
          }
          this.root = native(top.stdout.trim());
          this.file = join(this.root, FILENAME);
          this.on = place.on;
          this.space = place.space;
        }
        const text = await readTextFile(this.file, { on: this.on });
        if (!this.current(context)) return;
        this.error = null;
        if (text === null) {
          this.state = "missing";
          this.rawText = null;
          this.parsed = { sections: [], tasks: [], openCount: 0 };
          this.editingRelease = null;
          this.editingTarget = null;
          this.publishCount(place.space, null);
        } else {
          this.state = "ready";
          this.rawText = text;
          this.parsed = parseTasks(text);
          this.publishCount(place.space, this.parsed.openCount);
        }
        this.watch(this.root, this.file, cx);
      } catch (e) {
        if (this.current(context)) {
          this.state = "error";
          this.error = String(e?.message ?? e);
          this.publishCount(place.space, null);
        }
      } finally {
        if (this.context === context) this.loading = false;
        cx?.notify?.();
      }
    });
  }

  createFile(cx) {
    if (!this.file || this.on || this.busy || this.state !== "missing") return;
    const context = this.context, file = this.file, spaceId = this.space;
    const content = createTemplate(basename(this.root));
    this.busy = true;
    this.note = null;
    cx?.notify?.();
    cx.spawn(async (cx) => {
      try {
        await writeTextFile(file, content, null);
        if (!this.current(context)) return;
        this.state = "ready";
        this.rawText = content;
        this.parsed = parseTasks(content);
        this.publishCount(spaceId, this.parsed.openCount);
      } catch (e) {
        if (this.current(context)) {
          this.note = String(e?.message ?? e);
          this.busy = false;
          this.refresh(cx, true);
        }
      } finally {
        if (this.context === context) this.busy = false;
        cx?.notify?.();
      }
    });
  }

  mutate(cx, applyFn, { onSuccess = null, retryOnCas = false } = {}) {
    if (!this.file || this.on || this.busy || this.state !== "ready") return;
    const context = this.context, file = this.file, spaceId = this.space;
    this.busy = true;
    this.note = null;
    cx?.notify?.();
    cx.spawn(async (cx) => {
      try {
        const attempts = retryOnCas ? 2 : 1;
        for (let attempt = 0; attempt < attempts; attempt++) {
          const fresh = await readTextFile(file, { on: null });
          if (!this.current(context)) return;
          if (fresh === null) {
            this.state = "missing";
            this.rawText = null;
            this.parsed = { sections: [], tasks: [], openCount: 0 };
            this.editingRelease = null;
            this.editingTarget = null;
            this.note = L(`${FILENAME} was removed or exceeds 1 MB.`, `Файл ${FILENAME} удалён или больше 1 МБ.`);
            this.publishCount(spaceId, null);
            return;
          }
          const res = applyFn(fresh);
          if (res.conflict) {
            this.rawText = fresh;
            this.parsed = parseTasks(fresh);
            this.editingRelease = null;
            this.editingTarget = null;
            this.note = L("Task changed externally — reloaded.", "Строка изменилась извне — файл перечитан.");
            this.publishCount(spaceId, this.parsed.openCount);
            return;
          }
          if (!res.changed) {
            this.rawText = fresh;
            this.parsed = parseTasks(fresh);
            this.publishCount(spaceId, this.parsed.openCount);
            onSuccess?.();
            return;
          }
          try {
            await writeTextFile(file, res.text, fresh);
          } catch (e) {
            if (retryOnCas && attempt + 1 < attempts) continue;
            const latest = await readTextFile(file, { on: null }).catch(() => null);
            if (!this.current(context)) return;
            if (latest !== null) {
              this.rawText = latest;
              this.parsed = parseTasks(latest);
              this.publishCount(spaceId, this.parsed.openCount);
            } else {
              this.state = "missing";
              this.rawText = null;
              this.parsed = { sections: [], tasks: [], openCount: 0 };
              this.publishCount(spaceId, null);
            }
            this.editingRelease = null;
            this.editingTarget = null;
            this.note = L("File changed concurrently — reloaded.", "Файл изменился параллельно — перечитан.");
            return;
          }
          if (!this.current(context)) return;
          this.rawText = res.text;
          this.parsed = parseTasks(res.text);
          this.publishCount(spaceId, this.parsed.openCount);
          onSuccess?.();
          return;
        }
      } catch (e) {
        if (this.current(context)) this.note = String(e?.message ?? e);
      } finally {
        if (this.context === context) this.busy = false;
        cx?.notify?.();
      }
    });
  }

  addTask(cx) {
    const value = this.newInput.value().trim();
    if (!value) return;
    this.mutate(cx, (fresh) => addTaskToText(fresh, value), {
      retryOnCas: true,
      onSuccess: () => { this.newInput.set_value(""); },
    });
  }

  cycleTask(task, cx) {
    const target = { lineIndex: task.lineIndex, rawLine: task.rawLine };
    const next = nextStatus(task.status);
    this.mutate(cx, (fresh) => setTaskStatusInText(fresh, target, next), {
      onSuccess: () => {
        if (this.editingRelease === task.lineIndex) {
          this.editingRelease = null;
          this.editingTarget = null;
        }
      },
    });
  }

  openReleaseEditor(task, cx) {
    if (this.on || this.busy) return;
    if (this.editingRelease === task.lineIndex) {
      this.editingRelease = null;
      this.editingTarget = null;
      cx?.notify?.();
      return;
    }
    this.editingRelease = task.lineIndex;
    this.editingTarget = { lineIndex: task.lineIndex, rawLine: task.rawLine };
    this.releaseInput.set_value(task.release ?? "");
    cx?.timer?.after?.(20, () => this.releaseInput.focus());
    cx?.notify?.();
  }

  saveRelease(cx) {
    if (!this.editingTarget) return;
    const target = this.editingTarget;
    const value = this.releaseInput.value();
    this.mutate(cx, (fresh) => setTaskReleaseInText(fresh, target, value), {
      onSuccess: () => {
        this.editingRelease = null;
        this.editingTarget = null;
      },
    });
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
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(el);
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

  sectionTitle(sec) {
    if (sec.kind === "new") return labelFont() ? L("NEW", "НОВЫЕ") : L("New", "Новые");
    if (sec.kind === "later") return labelFont() ? L("LATER", "ПОТОМ") : L("Later", "Потом");
    if (sec.kind === "done") return labelFont() ? L("DONE", "СДЕЛАНО") : L("Done", "Сделано");
    return sec.title || (labelFont() ? L("OTHER", "ПРОЧЕЕ") : L("Other", "Прочее"));
  }

  taskRow(t, task) {
    const canEdit = !this.on;
    const isDone = task.status === "done";
    const editing = this.editingRelease === task.lineIndex;
    const nextHint = task.status === "new"
      ? L("Mark in progress", "Отметить «в работе»")
      : task.status === "wip"
        ? L("Mark done", "Отметить «готово»")
        : L("Reopen task", "Вернуть в новые");
    const row = h_flex().id(`task-row-${task.lineIndex}`).min_h(metric("files.row")).py(2).px(4).gap(6).flex_none().min_w(0).overflow_hidden().items_center().rounded(radius(5))
      .hover((s) => s.bg(t.hover))
      .child(div().id(`task-toggle-${task.lineIndex}`).size(20).flex_none().flex().items_center().justify_center().rounded(radius(4))
        .tooltip(canEdit ? nextHint : L("Read-only on remote machine", "Только чтение на удалённой машине"))
        .when(canEdit && !this.busy, (e) => e.cursor_pointer().hover((s) => s.bg(t.selected)).on_click((_e, cx) => this.cycleTask(task, cx)))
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
          .when(canEdit && !this.busy, (el) => el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.openReleaseEditor(task, cx)))
          .child(div().min_w(0).truncate().child(task.release || L("release", "выпуск")))));

    if (!editing) return [row];
    return [
      row,
      h_flex().id(`task-release-editor-${task.lineIndex}`).flex_none().min_w(0).pl(26).pr(4).pb(4).gap(4).items_center()
        .on_key_down((e, cx) => {
          if (e.key === "escape") {
            this.editingRelease = null;
            this.editingTarget = null;
            cx.stop_propagation();
            cx.notify();
          }
        })
        .child(div().flex_1().min_w(0).child(this.field(t, Input.new(this.releaseInput).h(18).text_size(fontSize("files.meta")).text_color(t.foreground))))
        .child(div().id(`task-release-save-${task.lineIndex}`).h(24).px(6).flex_none().flex().items_center().rounded(radius(4))
          .border_1().border_color(t.border).text_size(fontSize("files.meta")).text_color(t.foreground)
          .when(!this.busy, (e) => e.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => this.saveRelease(cx)))
          .child("↵"))
        .child(div().id(`task-release-cancel-${task.lineIndex}`).h(24).px(6).flex_none().flex().items_center().rounded(radius(4))
          .text_size(fontSize("files.meta")).text_color(t.dim).cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click((_e, cx) => { this.editingRelease = null; this.editingTarget = null; cx.notify(); })
          .child("×")),
    ];
  }

  sectionsView(t) {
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
        for (const task of sec.tasks) rows.push(...this.taskRow(t, task));
      }
    }
    return rows;
  }

  render(cx) {
    const active = window()?.active ?? true;
    const keyChanged = locationKey() !== this.context?.key;
    const regainsFocus = active && this.winActive === false;
    this.winActive = active;
    if (cx && (keyChanged || regainsFocus)) this.refresh(cx, true);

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
      .child(h_flex().h(metric("files.toolbar")).flex_none().min_w(0).px(10).gap(4).items_center().border_b(1).border_color(t.border)
        .child(head(labelFont() ? L("TASKS", "ЗАДАЧИ") : L("Tasks", "Задачи")))
        .when(ready, (el) => el.child(div().id("tasks-count").flex_none().px(5).py(1).rounded(radius(4)).border_1().border_color(t.border)
          .text_size(fontSize("files.badge")).text_color(this.parsed.openCount > 0 ? t.muted : t.dim)
          .when(Boolean(labelFont()), (e) => e.font_family(labelFont()))
          .child(String(this.parsed.openCount))))
        .child(div().flex_1().min_w(0).truncate().px(4).text_size(fontSize("files.meta")).text_color(t.dim).child(this.root ? basename(this.root) : ""))
        .when(this.loading || this.busy, (el) => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.dim).spin(900)))
        .when(ready && Boolean(this.file), (el) => el.child(this.button(t, "tasks-open", "file", "↗", L(`Open ${FILENAME}`, `Открыть ${FILENAME}`), () => openFile(this.file, this.on, this.space))))
        .child(this.button(t, "tasks-refresh", "refresh", "↻", L("Refresh", "Обновить"), (_e, cx) => this.refresh(cx))))
      .when(ready && canEdit, (el) => el.child(div().flex_none().p(6).border_b(1).border_color(t.border)
        .child(this.field(t, Input.new(this.newInput).h(20).text_size(12).text_color(t.foreground)))))
      .child(v_flex().id("tasks-list").flex_1().min_h(0).min_w(0).overflow_y_scrollbar().p(6).gap(1)
        .when(Boolean(this.note), (el) => el.child(div().id("tasks-note").mx(4).mb(6).px(8).py(6).rounded(radius(6)).bg(alpha(t.blocked, "18")).text_size(fontSize("files.meta")).text_color(t.blocked).child(this.note)))
        .when(ready && !canEdit, (el) => el.child(div().mx(4).mb(6).text_size(fontSize("files.meta")).text_color(t.dim).child(L("Read-only on remote machine.", "На удалённой машине доступно только чтение."))))
        .when(Boolean(message), (el) => el.child(div().p(8).text_size(fontSize("files.hint")).text_color(this.state === "error" ? t.blocked : t.dim).child(message)))
        .when(missing, (el) => el.child(v_flex().p(8).gap(8).items_start()
          .child(div().text_size(fontSize("files.hint")).text_color(t.dim).child(L(`${FILENAME} was not found in this project.`, `В проекте нет файла ${FILENAME}.`)))
          .when(canEdit, (e) => e.child(div().id("tasks-create").h(28).px(10).flex().items_center().rounded(radius(6))
            .bg(this.busy ? t.raised : t.solid).text_color(this.busy ? t.dim : t.solid_foreground)
            .text_size(fontSize("files.meta")).font_weight(appearance().weights.semibold)
            .when(!this.busy, (b) => b.cursor_pointer().hover((s) => s.opacity(0.88)).on_click((_e, cx) => this.createFile(cx)))
            .child(L(`Create ${FILENAME}`, `Создать ${FILENAME}`))))
          .when(!canEdit, (e) => e.child(div().text_size(fontSize("files.meta")).text_color(t.dim).child(L("Creating files on remote machines is unavailable.", "Создание файла на удалённой машине недоступно."))))))
        .when(ready, (el) => el.children(this.sectionsView(t))));
  }
}
