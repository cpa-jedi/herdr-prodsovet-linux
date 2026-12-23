import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const APP_HOME = '/app';
const BACKLOGS = '/app/data/prodsovet/backlogs.json';
const noop = () => {};

let n = 0;
async function test(name, fn) {
  await fn();
  console.log(`ok ${++n} - ${name}`);
}

const flush = async () => {
  for (let i = 0; i < 25; i++) await new Promise((r) => setImmediate(r));
};

// Host mock with real in-memory CAS disk, render-safety traps, and element capture.
let rendering = false;
let inputCreates = 0;
let setSharedDuringRender = 0;
let notifyDuringRender = 0;
let timerDuringRender = 0;
let ioDuringRender = 0;
let watchCancelDuringRender = 0;
let activeSpace = { id: 's1', name: 'demo', folder: '/repo', machine: null, active: true, tabs: [] };
let activePanes = [];
let activeFocus = { cwd: '/repo', space: 's1' };
let activeWindow = { platform: 'linux', active: true, visible: true, buttons: false };
let activeLang = 'en';
let activeProfile = 'PA-Advanced';
let activeLayout = JSON.parse(fs.readFileSync(path.join(root, 'layouts/PA-Advanced.json'), 'utf8'));
let gitResult = { code: 0, stdout: '/repo\n', stderr: '' };
const disk = new Map();
const dirs = new Set();
const symlinks = new Set();
const fifos = new Set();
const sharedState = new Map([['ui.lang', activeLang], ['layout', activeProfile]]);
const elements = new Map();
const texts = [];
const runs = [];
const execCalls = [];
const readCalls = [];
const eventLog = [];
let onBeforeWrite = null;
let onAfterWrite = null;
let onExec = null;
let onRead = null;
let watchEntries = [];

function element(tag = 'div') {
  const state = { tag, events: {}, _children: [], _props: {} };
  let proxy;
  proxy = new Proxy(state, {
    get: (o, k) => {
      if (k === 'then') return undefined;
      if (k === 'events') return o.events;
      if (k === 'id' && typeof o.id === 'string') return o.id;
      return (...a) => {
        if (k === 'id') { o.id = a[0]; elements.set(a[0], o); }
        else if (k === 'child') {
          if (typeof a[0] === 'string') texts.push(a[0]);
          o._children.push(a[0]);
        } else if (k === 'children' && Array.isArray(a[0])) {
          o._children.push(...a[0]);
        } else if (k === 'when' && a[0]) {
          a[1](proxy);
        } else if (String(k).startsWith('on_')) {
          o.events[k] = a.at(-1);
        } else {
          o._props[k] = a.length <= 1 ? a[0] : a;
        }
        return proxy;
      };
    },
  });
  return proxy;
}

function makeInput(opts = {}) {
  if (rendering) throw new Error('InputState.new(...) cannot run during render');
  inputCreates++;
  return {
    text: opts.value ?? '',
    placeholder: opts.placeholder ?? '',
    focused: false,
    events: {},
    value() { return this.text; },
    set_value(v) {
      this.text = v;
    },
    on(k, fn) { this.events[k] = fn; },
    focus() { this.focused = true; },
  };
}

const host = {
  spaces: () => (activeSpace ? [activeSpace] : []),
  panes: () => activePanes,
  terminals: () => [],
  agents: () => [],
  focused: () => activeFocus,
  home: () => '/home/tester',
  appHome: () => APP_HOME,
  layout: () => activeLayout,
  window: () => activeWindow,
  settings: () => ({ dark: true, zoom: 1 }),
  shared: (k) => sharedState.get(k),
  setShared: (k, v) => {
    if (rendering) setSharedDuringRender++;
    sharedState.set(k, v);
  },
  theme: () => new Proxy({}, { get: () => '#888888' }),
  run: (name, args) => runs.push({ name, args }),
  openOverlay: noop,
  closeOverlay: noop,
  props: () => ({}),
  machines: () => [{ name: null, layout: 'ready' }],
  checking: () => false,
  hc: async () => ({ code: 1, stdout: '', stderr: '' }),
  keys: () => [],
  knownAgents: async () => [],
  pickFolder: async () => null,
  setAgentOrder: noop,
  terminalRows: () => null,
  notify: noop,
  playSound: noop,
  exec: async (cmd, args, opts) => {
    if (rendering) ioDuringRender++;
    execCalls.push({ cmd, args, opts });
    if (onExec) {
      const r = onExec(cmd, args, opts);
      if (r !== undefined) return r;
    }
    if (cmd === 'git' && args.includes('--git-path')) return gitResult.code ? gitResult : { code: 0, stdout: '/repo/.git/info/exclude\n', stderr: '' };
    if (cmd === 'git' && args[0] === 'rev-parse') return gitResult;
    if (cmd === 'git' && args[0] === 'worktree' && args[1] === 'list') {
      if (gitResult.code === 0 && gitResult.stdout.trim()) return { code: 0, stdout: `worktree ${gitResult.stdout.trim()}\n`, stderr: '' };
      return gitResult;
    }
    if (cmd === 'mkdir') return { code: 0, stdout: '', stderr: '' };
    if (cmd === 'find' && args[1] === '-maxdepth') {
      const dir = args[0];
      const names = [...disk.keys()]
        .filter((p) => path.dirname(p) === dir && !dirs.has(p) && !symlinks.has(p) && !fifos.has(p) && /^BACKLOG.*\.local\.md$/.test(path.basename(p)))
        .sort();
      return { code: 0, stdout: names.map((p) => p + '\n').join(''), stderr: '' };
    }
    if (cmd === 'test') {
      const target = args[args.length - 1];
      return { code: disk.has(target) || dirs.has(target) ? 0 : 1, stdout: '', stderr: '' };
    }
    if (cmd === 'ls' && (args[0] === '-1A' || args[0] === '-1Ap')) {
      const dir = args[1];
      const suffix = args[0].includes('p') ? '/' : '';
      const files = [...disk.keys()].filter((p) => path.dirname(p) === dir).map((p) => path.basename(p));
      const folders = [...dirs].filter((p) => path.dirname(p) === dir).map((p) => path.basename(p) + suffix);
      const names = [...new Set([...files, ...folders])].sort();
      return { code: 0, stdout: names.length ? names.join('\n') + '\n' : '', stderr: '' };
    }
    return { code: 1, stdout: '', stderr: 'unexpected' };
  },
  readTextFile: async (p, opts) => {
    if (rendering) ioDuringRender++;
    readCalls.push({ path: p, opts });
    eventLog.push(`read:${p}`);
    if (onRead) return onRead(p, opts);
    return disk.has(p) ? disk.get(p) : null;
  },
  writeTextFile: async (p, content, expected) => {
    if (rendering) ioDuringRender++;
    if (onBeforeWrite) await onBeforeWrite(p, content, expected);
    const cur = disk.has(p) ? disk.get(p) : null;
    if (cur !== expected) throw new Error('CAS conflict');
    disk.set(p, content);
    if (onAfterWrite) await onAfterWrite(p, content, expected);
    return null;
  },
  watchFolder: (dir) => {
    if (rendering) ioDuringRender++;
    eventLog.push(`watch:${dir}`);
    const entry = { dir, cancelled: false, resolve: null, reject: null };
    const promise = new Promise((resolve, reject) => {
      entry.resolve = resolve;
      entry.reject = reject;
    });
    promise.cancel = () => {
      if (rendering) watchCancelDuringRender++;
      entry.cancelled = true;
      entry.resolve([]);
    };
    watchEntries.push(entry);
    return promise;
  },
};

const ctx = vm.createContext({
  JSON, Object, String, Boolean, Number, Math, Map, Set, Error, Date, Promise, Array, RegExp, console, parseInt,
  localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
});
const cache = new Map();
function synth(name, exportsObj) {
  const m = new vm.SyntheticModule(Object.keys(exportsObj), function () {
    for (const [k, v] of Object.entries(exportsObj)) this.setExport(k, v);
  }, { context: ctx, identifier: name });
  cache.set(name, m);
  return m;
}
synth('herdr', host);
synth('gpui-kit', { View: class {}, div: () => element('div'), svg: (p) => element('svg').path(p), image: (p) => element('image').path(p) });
synth('gpui-base', {
  v_flex: () => element('v'),
  h_flex: () => element('h'),
  InputState: { new: makeInput },
  Input: { new: () => element('input') },
  ScrollHandle: { new: () => ({ scroll_to_item: noop, offset: () => ({ x: 0, y: 0 }) }) },
});

const loading = new Map();
async function load(filePath) {
  const abs = path.resolve(filePath);
  if (cache.has(abs)) return cache.get(abs);
  if (loading.has(abs)) return loading.get(abs);
  const p = (async () => {
    const m = new vm.SourceTextModule(fs.readFileSync(abs, 'utf8'), { context: ctx, identifier: abs });
    await m.link((spec, ref) => (cache.has(spec) ? cache.get(spec) : load(path.resolve(path.dirname(ref.identifier), spec))));
    cache.set(abs, m);
    await m.evaluate();
    return m;
  })();
  loading.set(abs, p);
  return p;
}

const tasksMod = (await load(path.join(root, 'mods/prodsovet/tasks.js'))).namespace;
const tabsMod = (await load(path.join(root, 'mods/prodsovet/file-tabs.js'))).namespace;
const {
  Tasks, parseTasks, addTaskToText, setTaskStatusInText, setTaskReleaseInText,
  createTemplate, nextStatus,
} = tasksMod;
const Tabs = tabsMod.default;

function resetHost() {
  disk.clear();
  dirs.clear();
  symlinks.clear();
  fifos.clear();
  sharedState.clear();
  sharedState.set('ui.lang', activeLang);
  sharedState.set('layout', activeProfile);
  elements.clear();
  texts.length = 0;
  runs.length = 0;
  execCalls.length = 0;
  readCalls.length = 0;
  eventLog.length = 0;
  onBeforeWrite = null;
  onAfterWrite = null;
  onExec = null;
  onRead = null;
  watchEntries = [];
  setSharedDuringRender = 0;
  notifyDuringRender = 0;
  timerDuringRender = 0;
  ioDuringRender = 0;
  watchCancelDuringRender = 0;
  inputCreates = 0;
  activeSpace = { id: 's1', name: 'demo', folder: '/repo', machine: null, active: true, tabs: [] };
  activePanes = [];
  activeFocus = { cwd: '/repo', space: 's1' };
  activeWindow = { platform: 'linux', active: true, visible: true, buttons: false };
  gitResult = { code: 0, stdout: '/repo\n', stderr: '' };
}

function makeCx() {
  const timers = [];
  const cx = {
    notify() { if (rendering) notifyDuringRender++; },
    stop_propagation: noop,
    timer: {
      every: (ms, fn) => {
        if (rendering) timerDuringRender++;
        timers.push({ ms, fn });
        return { cancel: noop };
      },
      after: (ms, fn) => {
        if (rendering) timerDuringRender++;
        timers.push({ ms, fn });
        return { cancel: noop };
      },
    },
    spawn: (fn) => { fn(cx); return { cancel: noop }; },
  };
  return { cx, timers };
}

function renderSafely(view, cx) {
  elements.clear();
  texts.length = 0;
  rendering = true;
  try {
    return view.render(cx);
  } finally {
    rendering = false;
  }
}

await test('parses all marker forms, case-insensitive x, legacy WIP prefix, release tag, sections and code fences', () => {
  const sample = [
    '# Задачи demo',
    'Свободное описание — не трогать!',
    '-[ ] задача до заголовка',
    '',
    '## Новые',
    '-[ ] compact new',
    '- [ ] spaced new',
    '-[~] compact wip',
    '- [~] spaced wip',
    '-[ ] (в работе, HPS-A12) legacy wip',
    '- [ ] (в работе) simple legacy wip',
    '```md',
    '-[ ] not a task inside code fence',
    '## Не раздел',
    '```',
    '',
    '## Потом',
    '-[ ] later item',
    '',
    '## Идеи',
    '-[ ] custom heading item',
    '',
    '## Сделано',
    '-[x] done lower (выпуск v0.7.0-linux.6)',
    '- [X] done upper',
    '-[x] (в работе, old) explicit done wins',
    '-[x] bad empty release (выпуск   )',
    '',
  ].join('\n');

  const p = parseTasks(sample);
  assert.deepEqual(
    JSON.parse(JSON.stringify(p.sections.map((s) => `${s.kind}:${s.title}:${s.tasks.length}`))),
    ['new::6', 'later::1', 'other::1', 'other:Идеи:1', 'done::4'],
  );
  assert.equal(p.openCount, 9);

  const news = p.sections[0].tasks;
  assert.equal(news[0].status, 'new');
  assert.equal(news[0].marker, '-[ ]');
  assert.equal(news[1].status, 'new');
  assert.equal(news[1].marker, '- [ ]');
  assert.equal(news[2].status, 'wip');
  assert.equal(news[3].status, 'wip');
  assert.equal(news[4].status, 'wip');
  assert.equal(news[4].legacyWip, true);
  assert.equal(news[5].status, 'wip');
  assert.equal(news[5].legacyWip, true);

  const done = p.sections[4].tasks;
  assert.equal(done[0].status, 'done');
  assert.equal(done[0].text, 'done lower');
  assert.equal(done[0].release, 'v0.7.0-linux.6');
  assert.equal(done[1].status, 'done');
  assert.equal(done[1].release, null);
  assert.equal(done[2].status, 'done');
  assert.equal(done[3].release, null);

  assert.equal(nextStatus('new'), 'wip');
  assert.equal(nextStatus('wip'), 'done');
  assert.equal(nextStatus('done'), 'new');
});

await test('single-line edit changes only the targeted line and preserves all other bytes', () => {
  const before = '# Задачи demo\r\nIntro  \r\n\r\n## Новые\n- [ ] first  \n-[ ] second\n\n## Сделано\n-[x] third (выпуск v1.0)\n';
  const parsed = parseTasks(before);
  const first = parsed.tasks[0];
  const r = setTaskStatusInText(before, { lineIndex: first.lineIndex, rawLine: first.rawLine }, 'wip');
  assert.equal(r.conflict, false);
  assert.equal(r.changed, true);

  const expected = '# Задачи demo\r\nIntro  \r\n\r\n## Новые\n- [~] first  \n-[ ] second\n\n## Сделано\n-[x] third (выпуск v1.0)\n';
  assert.deepEqual(Buffer.from(r.text, 'utf8'), Buffer.from(expected, 'utf8'));

  // Release tag add / replace / clear keeps trailing spaces and all other bytes untouched.
  const third = parsed.tasks[2];
  const r2 = setTaskReleaseInText(before, { lineIndex: third.lineIndex, rawLine: third.rawLine }, 'v2.0-rc1');
  assert.equal(r2.text, before.replace('v1.0', 'v2.0-rc1'));
  const r3 = setTaskReleaseInText(r2.text, { lineIndex: third.lineIndex, rawLine: parseTasks(r2.text).tasks[2].rawLine }, '   ');
  assert.equal(r3.text, before.replace(' (выпуск v1.0)', ''));
});

await test('marking done moves the task into "## Сделано" (and creates it if missing) while preserving untouched bytes', () => {
  const before = '# Задачи x\nnote\n\n## Новые\n-[ ] A\n-[ ] B\n\n## Потом\n-[ ] C\n\n## Сделано\n-[x] D\n';
  const tA = parseTasks(before).tasks[0];
  const r = setTaskStatusInText(before, { lineIndex: tA.lineIndex, rawLine: tA.rawLine }, 'done');
  assert.equal(
    r.text,
    '# Задачи x\nnote\n\n## Новые\n-[ ] B\n\n## Потом\n-[ ] C\n\n## Сделано\n-[x] D\n-[x] A\n',
  );

  // Without "## Сделано", appends the section cleanly.
  const noDone = '# Задачи y\n\n## Новые\n-[~] only\n';
  const only = parseTasks(noDone).tasks[0];
  const r2 = setTaskStatusInText(noDone, { lineIndex: only.lineIndex, rawLine: only.rawLine }, 'done');
  assert.equal(r2.text, '# Задачи y\n\n## Новые\n\n## Сделано\n-[x] only\n');

  // Reopening a legacy WIP task marked done strips the "(в работе, ...)" prefix so it becomes "new".
  const legacy = '## Сделано\n-[x] (в работе, t102) fix bug\n';
  const lt = parseTasks(legacy).tasks[0];
  const r3 = setTaskStatusInText(legacy, { lineIndex: lt.lineIndex, rawLine: lt.rawLine }, 'new');
  assert.equal(r3.text, '## Сделано\n-[ ] fix bug\n');
  assert.equal(parseTasks(r3.text).tasks[0].status, 'new');
});

await test('addTaskToText appends to "## Новые" and creates "## Новые" when absent, preserving CRLF', () => {
  const withNew = '# Задачи demo\r\nkeep\r\n\r\n## Новые\r\n-[ ] one\r\n\r\n## Потом\r\n-[ ] two\r\n';
  const r1 = addTaskToText(withNew, 'three');
  assert.equal(
    r1.text,
    '# Задачи demo\r\nkeep\r\n\r\n## Новые\r\n-[ ] one\r\n-[ ] three\r\n\r\n## Потом\r\n-[ ] two\r\n',
  );

  const withoutNew = '# Задачи demo\r\nintro\r\n\r\n## Сделано\r\n-[x] old\r\n';
  const r2 = addTaskToText(withoutNew, 'brand new');
  assert.equal(
    r2.text,
    '# Задачи demo\r\nintro\r\n\r\n## Новые\r\n-[ ] brand new\r\n\r\n## Сделано\r\n-[x] old\r\n',
  );

  const noHeadings = '# Задачи bare\ntext';
  const r3 = addTaskToText(noHeadings, 'first');
  assert.equal(r3.text, '# Задачи bare\ntext\n\n## Новые\n-[ ] first');

  const crlfEdit = setTaskStatusInText(r1.text, { lineIndex: 5, rawLine: '-[ ] three' }, 'wip');
  assert.ok(crlfEdit.text.includes('-[~] three\r\n'));
  assert.equal(crlfEdit.text.replace('-[~] three', '-[ ] three'), r1.text);
});

await test('missing file shows create button and creates BACKLOG.local.md template', async () => {
  resetHost();
  const view = new Tasks();
  const { cx } = makeCx();
  view.init({}, cx);
  await flush();

  assert.equal(view.state, 'missing');
  renderSafely(view, cx);
  assert.ok(elements.has('tasks-create'));
  assert.equal(inputCreates, 3); // newInput + releaseInput + listInput created only in init()

  elements.get('tasks-create').events.on_click({}, cx);
  await flush();
  assert.equal(view.state, 'ready');
  assert.equal(disk.get('/repo/BACKLOG.local.md'), createTemplate('repo'));
  assert.equal(sharedState.get('prodsovet.tasks.counts').s1, 0);
  view.close();
});

await test('non-git project folder reads BACKLOG.local.md, watches it, and creates it when missing', async () => {
  resetHost();
  disk.set('/repo/BACKLOG.local.md', '## Новые\n-[ ] folder task\n');
  gitResult = { code: 128, stdout: '', stderr: 'fatal: not a git repository (or any of the parent directories): .git' };
  const view = new Tasks();
  const { cx } = makeCx();
  view.init({}, cx);
  await flush();
  renderSafely(view, cx);
  await flush();
  assert.equal(view.state, 'ready');
  assert.equal(view.root, '/repo');
  assert.equal(view.parsed.openCount, 1);
  assert.ok(readCalls.some((c) => c.path === '/repo/BACKLOG.local.md'));
  assert.ok(watchEntries.some((w) => w.dir === '/repo'));
  view.close();

  resetHost();
  gitResult = { code: 128, stdout: '', stderr: 'fatal: не является репозиторием git' };
  const createView = new Tasks();
  createView.init({}, cx);
  await flush();
  assert.equal(createView.state, 'missing');
  renderSafely(createView, cx);
  assert.ok(elements.has('tasks-create'));
  elements.get('tasks-create').events.on_click({}, cx);
  await flush();
  assert.equal(createView.state, 'ready');
  assert.equal(disk.get('/repo/BACKLOG.local.md'), createTemplate('repo'));
  createView.close();
});

await test('non-git subfolder resolves to space.folder root; without folder it falls back to cwd', async () => {
  resetHost();
  disk.set('/proj/BACKLOG.local.md', '## Новые\n-[ ] root task\n');
  disk.set('/proj/sub/deep/BACKLOG.local.md', '## Новые\n-[ ] sub task\n');
  activeSpace = { id: 's1', name: 'proj', folder: '/proj', machine: null, active: true, tabs: [] };
  activeFocus = { cwd: '/proj/sub/deep', space: 's1' };
  gitResult = { code: 128, stdout: '', stderr: 'fatal: не найден git репозиторий' };
  const view = new Tasks();
  const { cx } = makeCx();
  view.init({}, cx);
  await flush();
  renderSafely(view, cx);
  await flush();
  assert.equal(view.state, 'ready');
  assert.equal(view.root, '/proj');
  assert.equal(view.file, '/proj/BACKLOG.local.md');
  assert.equal(view.parsed.tasks[0].text, 'root task');
  assert.ok(watchEntries.some((w) => w.dir === '/proj'));
  assert.ok(!readCalls.some((c) => c.path === '/proj/sub/deep/BACKLOG.local.md'));
  view.close();

  resetHost();
  disk.set('/loose/BACKLOG.local.md', '## Новые\n-[ ] loose task\n');
  activeSpace = { id: 's2', name: 'loose', folder: null, machine: null, active: true, tabs: [] };
  activeFocus = { cwd: '/loose', space: 's2' };
  gitResult = { code: 128, stdout: '', stderr: 'not a git repository' };
  const fallbackView = new Tasks();
  fallbackView.init({}, cx);
  await flush();
  assert.equal(fallbackView.state, 'ready');
  assert.equal(fallbackView.root, '/loose');
  assert.equal(fallbackView.parsed.openCount, 1);
  fallbackView.close();
});

await test('other git errors keep the error state and never read BACKLOG.local.md', async () => {
  resetHost();
  disk.set('/repo/BACKLOG.local.md', '## Новые\n-[ ] should not load\n');
  gitResult = { code: 128, stdout: '', stderr: "fatal: cannot change to '/repo': No such file or directory" };
  const view = new Tasks();
  const { cx } = makeCx();
  view.init({}, cx);
  await flush();
  assert.equal(view.state, 'not-git');
  assert.equal(view.root, null);
  assert.equal(view.file, null);
  assert.ok(!readCalls.some((c) => c.path.endsWith('BACKLOG.local.md')));
  assert.equal(watchEntries.length, 0);
  renderSafely(view, cx);
  assert.ok(texts.some((t) => /Not a git repository/.test(t)));
  view.close();

  resetHost();
  disk.set('/repo/BACKLOG.local.md', '## Новые\n-[ ] should not load\n');
  gitResult = { code: 0, stdout: '', stderr: '' };
  const emptyView = new Tasks();
  emptyView.init({}, cx);
  await flush();
  assert.equal(emptyView.state, 'not-git');
  assert.ok(!readCalls.some((c) => c.path.endsWith('BACKLOG.local.md')));
  emptyView.close();
});

await test('missing cwd shows no-folder message', async () => {
  resetHost();
  activeSpace = { id: 's2', name: 'empty', folder: null, machine: null, active: true, tabs: [] };
  activeFocus = { cwd: null, space: 's2' };
  const view = new Tasks();
  const { cx } = makeCx();
  view.init({}, cx);
  await flush();
  assert.equal(view.state, 'no-folder');
  renderSafely(view, cx);
  assert.ok(texts.some((t) => /No project folder/.test(t)));
  view.close();
});

await test('UI renders sections with done collapsed, cycles status, edits release, and creates no InputState in render', async () => {
  resetHost();
  disk.set(
    '/repo/BACKLOG.local.md',
    '# Задачи demo\n\n## Новые\n-[ ] Task one\n\n## Потом\n-[ ] Task two\n\n## Сделано\n-[x] Old task (выпуск v0.1)\n',
  );
  const view = new Tasks();
  const { cx } = makeCx();
  view.init({}, cx);
  await flush();
  assert.equal(inputCreates, 3);

  renderSafely(view, cx);
  assert.equal(setSharedDuringRender, 0);
  assert.equal(notifyDuringRender, 0);
  assert.equal(inputCreates, 3);
  assert.ok(elements.has('tasks-sec-new'));
  assert.ok(elements.has('tasks-sec-later'));
  assert.ok(elements.has('tasks-sec-done'));
  assert.ok(elements.has('task-row-3')); // Task one visible
  assert.ok(elements.has('task-row-6')); // Task two visible
  assert.ok(!elements.has('task-row-9')); // Done collapsed by default
  assert.equal(sharedState.get('prodsovet.tasks.counts').s1, 2);

  // Cycle Task one: new -> wip -> done
  elements.get('task-toggle-3').events.on_click({}, cx);
  await flush();
  assert.equal(parseTasks(disk.get('/repo/BACKLOG.local.md')).tasks[0].status, 'wip');
  assert.equal(sharedState.get('prodsovet.tasks.counts').s1, 2);

  renderSafely(view, cx);
  elements.get('task-toggle-3').events.on_click({}, cx);
  await flush();
  assert.equal(sharedState.get('prodsovet.tasks.counts').s1, 1);

  // Add a new task via top input submit
  view.newInput.text = 'Task three';
  view.newInput.events.submit({}, cx);
  await flush();
  assert.equal(view.newInput.text, '');
  assert.equal(sharedState.get('prodsovet.tasks.counts').s1, 2);
  assert.ok(disk.get('/repo/BACKLOG.local.md').includes('-[ ] Task three\n'));

  // Expand "Сделано" and edit release tag (and clear it with empty submit)
  renderSafely(view, cx);
  elements.get('tasks-sec-done').events.on_click({}, cx);
  renderSafely(view, cx);
  const doneTask = view.parsed.sections.find((s) => s.kind === 'done').tasks[0];
  assert.ok(elements.has(`task-release-${doneTask.lineIndex}`));
  elements.get(`task-release-${doneTask.lineIndex}`).events.on_click({}, cx);
  assert.equal(view.releaseInput.text, 'v0.1');
  renderSafely(view, cx);
  assert.equal(inputCreates, 3); // still zero InputState created during render!
  assert.ok(elements.has(`task-release-editor-${doneTask.lineIndex}`));

  view.releaseInput.text = 'v0.7.0-linux.6';
  view.releaseInput.events.submit({}, cx);
  await flush();
  assert.ok(disk.get('/repo/BACKLOG.local.md').includes('-[x] Old task (выпуск v0.7.0-linux.6)\n'));

  renderSafely(view, cx);
  elements.get(`task-release-${doneTask.lineIndex}`).events.on_click({}, cx);
  view.releaseInput.text = '';
  view.releaseInput.events.submit({}, cx);
  await flush();
  assert.ok(disk.get('/repo/BACKLOG.local.md').includes('-[x] Old task\n'));
  assert.ok(!disk.get('/repo/BACKLOG.local.md').includes('v0.7.0-linux.6'));

  // Top tab bar renders TASKS button with live open counter (2) and migrates workspace.panels.
  const tabs = new Tabs();
  tabs.init({}, cx);
  renderSafely(tabs, cx);
  assert.ok(sharedState.get('workspace.panels').includes('tasks'));
  assert.equal(sharedState.get('prodsovet.panels'), 3);
  assert.ok(elements.has('panel-tasks'));
  assert.ok(texts.includes('Tasks'));
  assert.ok(texts.includes('2'));

  // Russian locale labels the new tab/panel Бэклог / БЭКЛОГ while keeping Issues as Задачи.
  sharedState.set('ui.lang', 'ru');
  renderSafely(view, cx);
  assert.ok(texts.includes('БЭКЛОГ'));
  renderSafely(tabs, cx);
  assert.ok(texts.includes('Бэклог'));
  assert.ok(texts.includes('Задачи'));
  sharedState.set('ui.lang', 'en');
  view.close();
});

await test('external modification before write aborts overwrite and reloads fresh content', async () => {
  resetHost();
  const initial = '# Задачи demo\n\n## Новые\n-[ ] original line\n';
  disk.set('/repo/BACKLOG.local.md', initial);
  const view = new Tasks();
  const { cx } = makeCx();
  view.init({}, cx);
  await flush();

  const task = view.parsed.tasks[0];
  // Simulate external agent modifying the same line before user click writes.
  const external = '# Задачи demo\n\n## Новые\n-[ ] edited by agent\n';
  disk.set('/repo/BACKLOG.local.md', external);
  view.cycleTask(task, cx);
  await flush();

  assert.equal(disk.get('/repo/BACKLOG.local.md'), external);
  assert.ok(view.note);
  assert.equal(view.parsed.tasks[0].text, 'edited by agent');
  view.close();
});

await test('folder watcher reloads BACKLOG.local.md changes without any render timer', async () => {
  resetHost();
  disk.set('/repo/BACKLOG.local.md', '## Новые\n-[ ] first\n');
  const view = new Tasks();
  const { cx } = makeCx();
  view.init({}, cx);
  await flush();
  renderSafely(view, cx);
  await flush();
  assert.ok(watchEntries.some((w) => w.dir === '/repo'));
  assert.equal(view.parsed.openCount, 1);

  disk.set('/repo/BACKLOG.local.md', '## Новые\n-[ ] first\n-[ ] second\n');
  watchEntries.at(-1).resolve(['/repo/BACKLOG.local.md']);
  await flush();
  assert.equal(view.parsed.openCount, 2);
  assert.equal(sharedState.get('prodsovet.tasks.counts').s1, 2);
  view.close();
});

await test('timer tick follows project switch without any render call', async () => {
  resetHost();
  disk.set('/repo/BACKLOG.local.md', '## Новые\n-[ ] old task\n');
  const view = new Tasks();
  const { cx, timers } = makeCx();
  view.init({}, cx);
  await flush();
  assert.equal(view.parsed.openCount, 1);
  assert.equal(sharedState.get('prodsovet.tasks.counts').s1, 1);

  // Switch the active space and cwd; no render(), no watcher event.
  disk.set('/other/BACKLOG.local.md', '## Новые\n-[ ] new task\n-[ ] second task\n');
  activeSpace = { id: 's2', name: 'other', folder: '/other', machine: null, active: true, tabs: [] };
  activeFocus = { cwd: '/other', space: 's2' };
  gitResult = { code: 0, stdout: '/other\n', stderr: '' };

  const tick = timers.find((t) => t.ms === 1000);
  assert.ok(tick, 'init must register the 1s location poll');
  tick.fn(cx);
  await flush();
  assert.ok(readCalls.some((c) => c.path === '/other/BACKLOG.local.md'));
  assert.equal(view.parsed.openCount, 2);
  const counts = sharedState.get('prodsovet.tasks.counts');
  assert.equal(counts.s2, 2);
  assert.equal(counts.s1, 1);
  view.close();
});

await test('R1: stale duplicate line, inserted fence, stale release snapshot, and CAS race abort without overwriting', async () => {
  // Duplicate task: external deletion of first "-[ ] A" must NOT toggle the surviving second task.
  resetHost();
  const dup = '## Новые\n-[ ] A\n-[ ] A\n';
  disk.set('/repo/BACKLOG.local.md', dup);
  const view = new Tasks();
  const { cx } = makeCx();
  view.init({}, cx);
  await flush();
  const firstTask = view.parsed.tasks[0];
  disk.set('/repo/BACKLOG.local.md', '## Новые\n-[ ] A\n');
  view.cycleTask(firstTask, cx);
  await flush();
  assert.equal(disk.get('/repo/BACKLOG.local.md'), '## Новые\n-[ ] A\n');
  assert.ok(view.note);
  assert.equal(view.parsed.tasks.length, 1);
  assert.equal(view.parsed.tasks[0].status, 'new');

  // External opening fence placed before the task must block the edit.
  const fenced = '## Новые\n```md\n-[ ] A\n';
  disk.set('/repo/BACKLOG.local.md', fenced);
  view.cycleTask(view.parsed.tasks[0], cx);
  await flush();
  assert.equal(disk.get('/repo/BACKLOG.local.md'), fenced);
  assert.ok(view.note);
  assert.equal(view.parsed.tasks.length, 0);

  // Release editor opened on snapshot X must abort when disk changes before submit.
  const doneFile = '## Сделано\n-[x] Ship\n-[x] Ship\n';
  disk.set('/repo/BACKLOG.local.md', doneFile);
  view.refresh(cx);
  await flush();
  view.openReleaseEditor(view.parsed.tasks[0], cx);
  disk.set('/repo/BACKLOG.local.md', '## Сделано\n-[x] Ship\n');
  view.releaseInput.text = 'v9.9';
  view.saveRelease(cx);
  await flush();
  assert.equal(disk.get('/repo/BACKLOG.local.md'), '## Сделано\n-[x] Ship\n');
  assert.equal(view.editingRelease, null);
  assert.ok(view.note);

  // Concurrent write between readTextFile and writeTextFile triggers CAS conflict without overwriting.
  const base = '## Новые\n-[ ] original\n';
  disk.set('/repo/BACKLOG.local.md', base);
  view.refresh(cx);
  await flush();
  const targetTask = view.parsed.tasks[0];
  let injected = false;
  onBeforeWrite = async () => {
    if (!injected) {
      injected = true;
      disk.set('/repo/BACKLOG.local.md', '## Новые\n-[ ] written-during-save\n');
    }
  };
  view.cycleTask(targetTask, cx);
  await flush();
  assert.equal(injected, true);
  assert.equal(disk.get('/repo/BACKLOG.local.md'), '## Новые\n-[ ] written-during-save\n');
  assert.equal(view.parsed.tasks[0].text, 'written-during-save');
  assert.ok(view.note);
  view.close();
});

await test('R2: unclosed fenced code blocks refuse invisible inserts and moves while preserving bytes', async () => {
  const openNew = '## Новые\n```md\nпример\n';
  const r1 = addTaskToText(openNew, 'hidden task');
  assert.equal(r1.blocked, true);
  assert.equal(r1.changed, false);
  assert.equal(r1.text, openNew);

  const openDone = '## Новые\n-[~] visible\n\n## Сделано\n```md\nпример\n';
  const vis = parseTasks(openDone).tasks[0];
  const r2 = setTaskStatusInText(openDone, { lineIndex: vis.lineIndex, rawLine: vis.rawLine, sectionKind: vis.sectionKind, sectionTitle: vis.sectionTitle, snapshot: openDone }, 'done');
  assert.equal(r2.blocked, true);
  assert.equal(r2.changed, false);
  assert.equal(r2.text, openDone);

  const openEofNoNew = '# Задачи demo\n```md\nпример\n';
  const r3 = addTaskToText(openEofNoNew, 'hidden heading');
  assert.equal(r3.blocked, true);
  assert.equal(r3.changed, false);
  assert.equal(r3.text, openEofNoNew);

  const openEofNoDone = '## Новые\n-[~] task\n```md\nпример\n';
  const t = parseTasks(openEofNoDone).tasks[0];
  const r4 = setTaskStatusInText(openEofNoDone, { lineIndex: t.lineIndex, rawLine: t.rawLine, sectionKind: t.sectionKind, sectionTitle: t.sectionTitle, snapshot: openEofNoDone }, 'done');
  assert.equal(r4.blocked, true);
  assert.equal(r4.changed, false);
  assert.equal(r4.text, openEofNoDone);

  // In UI, blocked add keeps the input value and shows a note without touching disk.
  resetHost();
  disk.set('/repo/BACKLOG.local.md', openNew);
  const view = new Tasks();
  const { cx } = makeCx();
  view.init({}, cx);
  await flush();
  view.newInput.text = 'keep my draft';
  view.addTask(cx);
  await flush();
  assert.equal(disk.get('/repo/BACKLOG.local.md'), openNew);
  assert.equal(view.newInput.text, 'keep my draft');
  assert.ok(view.note);
  view.close();
});

await test('R3: prototype-named headings like constructor and __proto__ parse as ordinary custom sections', () => {
  const md = '## constructor\n-[ ] ctor task\n\n## __proto__\n-[~] proto task\n\n## toString\n-[x] str task\n';
  const p = parseTasks(md);
  assert.deepEqual(
    JSON.parse(JSON.stringify(p.sections.map((s) => `${s.kind}:${s.title}:${s.tasks.length}`))),
    ['other:constructor:1', 'other:__proto__:1', 'other:toString:1'],
  );
  assert.equal(p.openCount, 2);
});

await test('R4: switching spaces with same cwd/on updates counter, cancels old watcher, ignores stale reply, and resets no-folder count', async () => {
  resetHost();
  disk.set('/repo/BACKLOG.local.md', '## Новые\n-[ ] one\n-[ ] two\n');
  const view = new Tasks();
  const { cx } = makeCx();
  view.init({}, cx);
  await flush();
  renderSafely(view, cx);
  await flush();
  assert.equal(sharedState.get('prodsovet.tasks.counts').s1, 2);
  const w1 = watchEntries.at(-1);
  assert.equal(w1.cancelled, false);

  // Switch space s1 -> s2 with identical /repo cwd and machine=null.
  view.newInput.text = 'draft from s1';
  view.editingRelease = 1;
  activeSpace = { id: 's2', name: 'demo-2', folder: '/repo', machine: null, active: true, tabs: [] };
  activeFocus = { cwd: '/repo', space: 's2' };
  renderSafely(view, cx);
  assert.equal(ioDuringRender, 0);
  assert.equal(watchCancelDuringRender, 0);
  await flush();
  assert.equal(w1.cancelled, true);
  assert.equal(view.context.space, 's2');
  assert.equal(view.newInput.text, '');
  assert.equal(view.editingRelease, null);
  assert.equal(sharedState.get('prodsovet.tasks.counts').s2, 2);

  // Open button passes s2 (not stale s1).
  renderSafely(view, cx);
  elements.get('tasks-open').events.on_click({}, cx);
  const openRun = runs.find((r) => r.name === 'tab.new');
  assert.equal(openRun.args.space, 's2');

  // Late response from s2 must be ignored after switching to /repo2 (s3).
  let resolveSlowRead;
  onRead = () => new Promise((r) => { resolveSlowRead = r; });
  view.refresh(cx);
  await Promise.resolve();
  activeSpace = { id: 's3', name: 'other', folder: '/repo2', machine: null, active: true, tabs: [] };
  activeFocus = { cwd: '/repo2', space: 's3' };
  gitResult = { code: 0, stdout: '/repo2\n', stderr: '' };
  onRead = null;
  disk.set('/repo2/BACKLOG.local.md', '## Новые\n-[ ] only\n');
  renderSafely(view, cx);
  await flush();
  resolveSlowRead('## Новые\n-[ ] stale1\n-[ ] stale2\n-[ ] stale3\n');
  await flush();
  assert.equal(view.parsed.openCount, 1);
  assert.equal(sharedState.get('prodsovet.tasks.counts').s3, 1);

  // Switching s3 to no-folder clears s3's published count.
  activeFocus = { cwd: null, space: 's3' };
  activeSpace = { id: 's3', name: 'other', folder: null, machine: null, active: true, tabs: [] };
  renderSafely(view, cx);
  await flush();
  assert.equal(view.state, 'no-folder');
  assert.equal(Object.hasOwn(sharedState.get('prodsovet.tasks.counts'), 's3'), false);
  view.close();
});

await test('R5: watcher events arriving during save or load trigger an automatic follow-up reload', async () => {
  resetHost();
  disk.set('/repo/BACKLOG.local.md', '## Новые\n-[ ] first\n');
  const view = new Tasks();
  const { cx } = makeCx();
  view.init({}, cx);
  await flush();
  renderSafely(view, cx);
  await flush();
  assert.equal(view.parsed.openCount, 1);

  // Event arriving after atomic write commits while mutate is still busy must reload after save finishes.
  let releaseAfterWrite;
  onAfterWrite = async (p, content) => {
    disk.set(p, `${content}-[ ] third-external\n`);
    await new Promise((resolve) => { releaseAfterWrite = resolve; });
  };
  view.newInput.text = 'second';
  view.addTask(cx);
  await flush();
  assert.equal(view.busy, true);
  watchEntries.at(-1).resolve(['/repo/BACKLOG.local.md']);
  await flush();
  onAfterWrite = null;
  releaseAfterWrite();
  await flush();
  assert.equal(view.parsed.openCount, 3);
  assert.equal(sharedState.get('prodsovet.tasks.counts').s1, 3);

  // Event arriving during readTextFile (loading=true) must also reload after read finishes.
  let releaseRead;
  let reads = 0;
  onRead = async (p) => {
    reads++;
    if (reads === 1) {
      await new Promise((resolve) => { releaseRead = resolve; });
      return '## Новые\n-[ ] old-read\n';
    }
    return disk.get(p);
  };
  view.refresh(cx);
  await flush();
  assert.equal(view.loading, true);
  watchEntries.at(-1).resolve(['/repo/BACKLOG.local.md']);
  await flush();
  disk.set('/repo/BACKLOG.local.md', '## Новые\n-[ ] after-read\n-[ ] plus-one\n');
  releaseRead();
  await flush();
  assert.equal(view.parsed.openCount, 2);
  assert.equal(view.parsed.tasks[0].text, 'after-read');
  view.close();
});

await test('R6: render triggers zero IO, watcher cancels, timers, InputState, setShared, or notify; remote mode and v2 migration behave cleanly', async () => {
  resetHost();
  disk.set('/repo/BACKLOG.local.md', '## Новые\n-[ ] a\n');
  const view = new Tasks();
  const { cx } = makeCx();
  view.init({}, cx);
  await flush();

  // Context switch during render: zero IO/watcher cancel/timers/notify/setShared/InputState.
  activeSpace = { id: 's2', name: 'remote-space', folder: '/srv/app', machine: 'box1', active: true, tabs: [] };
  activeFocus = { cwd: '/srv/app', space: 's2' };
  activeWindow = { platform: 'linux', active: false, visible: true, buttons: false };
  renderSafely(view, cx);
  assert.equal(ioDuringRender, 0);
  assert.equal(watchCancelDuringRender, 0);
  assert.equal(timerDuringRender, 0);
  assert.equal(notifyDuringRender, 0);
  assert.equal(setSharedDuringRender, 0);
  assert.equal(inputCreates, 3);
  await flush();
  assert.ok(execCalls.some((c) => c.opts?.on === 'box1'));
  assert.ok(readCalls.some((c) => c.opts?.on === 'box1'));
  assert.equal(view.on, 'box1');
  renderSafely(view, cx);
  assert.ok(!elements.has('tasks-create'));

  // Window regaining focus schedules deferred refresh without IO in render.
  activeWindow = { platform: 'linux', active: true, visible: true, buttons: false };
  const readsBefore = readCalls.length;
  renderSafely(view, cx);
  assert.equal(ioDuringRender, 0);
  assert.equal(readCalls.length, readsBefore);
  await flush();
  assert.ok(readCalls.length > readsBefore);
  view.close();

  // Migration from prodsovet.panels=2 preserves custom panel list and never re-enables tasks once removed.
  resetHost();
  sharedState.set('prodsovet.panels', 2);
  sharedState.set('workspace.panels', ['files', 'github']);
  const tabs = new Tabs();
  tabs.init({}, cx);
  renderSafely(tabs, cx);
  assert.deepEqual(
    JSON.parse(JSON.stringify(sharedState.get('workspace.panels'))),
    ['files', 'github', 'tasks'],
  );
  assert.equal(sharedState.get('prodsovet.panels'), 3);

  sharedState.set('workspace.panels', ['files', 'github']);
  renderSafely(tabs, cx);
  assert.deepEqual(
    JSON.parse(JSON.stringify(sharedState.get('workspace.panels'))),
    ['files', 'github'],
  );
  assert.ok(!elements.has('panel-tasks'));
});

await test('R1/R4 round 3: stale rendered handlers ignore clicks after watcher reload or cwd switch', async () => {
  // Duplicate tasks: watcher reloads after first "-[ ] A" is deleted, BEFORE a new render runs.
  resetHost();
  disk.set('/repo/BACKLOG.local.md', '## Новые\n-[ ] A\n-[ ] A\n');
  const view = new Tasks();
  const { cx } = makeCx();
  view.init({}, cx);
  await flush();

  renderSafely(view, cx);
  await flush();
  const staleToggle = elements.get('task-toggle-1').events.on_click;
  const staleOpen = elements.get('tasks-open').events.on_click;

  // External delete of first task + watcher reload (no re-render!).
  disk.set('/repo/BACKLOG.local.md', '## Новые\n-[ ] A\n');
  watchEntries.at(-1).resolve(['/repo/BACKLOG.local.md']);
  await flush();
  assert.equal(view.parsed.tasks.length, 1);
  assert.equal(view.parsed.tasks[0].status, 'new');

  // Clicking the stale rendered handler MUST NOT toggle the surviving second task.
  staleToggle({}, cx);
  await flush();
  assert.equal(disk.get('/repo/BACKLOG.local.md'), '## Новые\n-[ ] A\n');
  assert.equal(view.parsed.tasks[0].status, 'new');
  assert.ok(view.note);

  // Stale release handler after watcher reload on duplicate done tasks.
  disk.set('/repo/BACKLOG.local.md', '## Сделано\n-[x] Done\n-[x] Done\n');
  view.refresh(cx);
  await flush();
  view.folded.delete('done');
  renderSafely(view, cx);
  const staleRelease = elements.get('task-release-1').events.on_click;
  disk.set('/repo/BACKLOG.local.md', '## Сделано\n-[x] Done\n');
  watchEntries.at(-1).resolve(['/repo/BACKLOG.local.md']);
  await flush();
  staleRelease({}, cx);
  assert.equal(view.editingRelease, null);
  assert.ok(view.note);

  // Switch cwd /repo -> /repo2 where the new file has identical task text.
  renderSafely(view, cx);
  const repo1Toggle = elements.get('task-toggle-1').events.on_click;
  const repo1Release = elements.get('task-release-1').events.on_click;
  const repo1Open = elements.get('tasks-open').events.on_click;
  activeSpace = { id: 's2', name: 'second', folder: '/repo2', machine: null, active: true, tabs: [] };
  activeFocus = { cwd: '/repo2', space: 's2' };
  gitResult = { code: 0, stdout: '/repo2\n', stderr: '' };
  disk.set('/repo2/BACKLOG.local.md', '## Сделано\n-[x] Done\n');
  view.refresh(cx);
  await flush();
  runs.length = 0;

  // All stale handlers from /repo must do nothing against /repo2.
  staleOpen({}, cx);
  repo1Open({}, cx);
  repo1Toggle({}, cx);
  repo1Release({}, cx);
  await flush();
  assert.equal(runs.length, 0);
  assert.equal(disk.get('/repo2/BACKLOG.local.md'), '## Сделано\n-[x] Done\n');
  assert.equal(view.editingRelease, null);
  view.close();
});

await test('R5 round 3: one-shot watcher re-arms strictly before readTextFile on event; busy event triggers single follow-up read', async () => {
  resetHost();
  disk.set('/repo/BACKLOG.local.md', '## Новые\n-[ ] first\n');
  const view = new Tasks();
  const { cx } = makeCx();
  view.init({}, cx);
  await flush();
  renderSafely(view, cx);
  await flush();

  // Normal watcher event when idle: next watchFolder MUST occur before readTextFile.
  // Hold the first automatic read, verify re-arm, fire a second watcher event before
  // the first read completes, then finish it and assert an automatic follow-up read.
  let releaseFirstRead;
  let idleReads = 0;
  onRead = async (p) => {
    idleReads++;
    if (idleReads === 1) {
      await new Promise((resolve) => { releaseFirstRead = resolve; });
      return '## Новые\n-[ ] first\n-[ ] second\n';
    }
    return disk.get(p);
  };
  const watchCountBefore = watchEntries.length;
  eventLog.length = 0;
  disk.set('/repo/BACKLOG.local.md', '## Новые\n-[ ] first\n-[ ] second\n');
  watchEntries.at(-1).resolve(['/repo/BACKLOG.local.md']);
  await flush();
  assert.equal(eventLog[0], 'watch:/repo');
  assert.equal(eventLog[1], 'read:/repo/BACKLOG.local.md');
  assert.equal(watchEntries.length, watchCountBefore + 1);
  assert.equal(view.loading, true);

  // Second external edit and watcher event while the first automatic read is still held.
  disk.set('/repo/BACKLOG.local.md', '## Новые\n-[ ] first\n-[ ] second\n-[ ] third-in-window\n');
  watchEntries.at(-1).resolve(['/repo/BACKLOG.local.md']);
  await flush();
  assert.equal(watchEntries.length, watchCountBefore + 2);
  assert.equal(eventLog.filter((e) => e === 'read:/repo/BACKLOG.local.md').length, 1);

  onRead = null;
  releaseFirstRead();
  await flush();
  assert.equal(eventLog.filter((e) => e === 'read:/repo/BACKLOG.local.md').length, 2);
  assert.equal(view.parsed.openCount, 3);
  assert.equal(sharedState.get('prodsovet.tasks.counts').s1, 3);

  // External write during busy triggers exactly one follow-up read after save finishes.
  let releaseAfterWrite;
  onAfterWrite = async (p, content) => {
    disk.set(p, `${content}-[ ] fifth\n`);
    await new Promise((resolve) => { releaseAfterWrite = resolve; });
  };
  view.newInput.text = 'fourth';
  view.addTask(cx);
  await flush();
  assert.equal(view.busy, true);
  eventLog.length = 0;
  watchEntries.at(-1).resolve(['/repo/BACKLOG.local.md']);
  await flush();
  onAfterWrite = null;
  releaseAfterWrite();
  await flush();
  assert.equal(eventLog.filter((e) => e === 'read:/repo/BACKLOG.local.md').length, 1);
  assert.equal(view.parsed.openCount, 5);
  assert.equal(sharedState.get('prodsovet.tasks.counts').s1, 5);
  view.close();
});

function openMenu(view, cx) {
  renderSafely(view, cx);
  if (!view.listMenu) elements.get('tasks-lists-button').events.on_click({}, cx);
  renderSafely(view, cx);
}
function pickList(view, cx, name) {
  openMenu(view, cx);
  elements.get(`tasks-list-item-${name}`).events.on_click({}, cx);
}

function writeBacklogs(spaces) {
  disk.set(BACKLOGS, JSON.stringify({ version: 1, spaces }, null, 2) + '\n');
}

await test('multi-backlog: a single BACKLOG.local.md offers only itself and "New list" in the menu', async () => {
  resetHost();
  disk.set('/repo/BACKLOG.local.md', '## Новые\n-[ ] only main\n');
  const view = new Tasks();
  const { cx } = makeCx();
  view.init({}, cx);
  await flush();
  assert.equal(view.lists.join(','), 'local');
  assert.equal(view.selected, 'local');
  assert.equal(view.file, '/repo/BACKLOG.local.md');
  assert.equal(view.parsed.tasks[0].text, 'only main');
  renderSafely(view, cx);
  openMenu(view, cx);
  assert.ok(elements.has('tasks-list-item-local'));
  assert.ok(elements.has('tasks-lists-add'));
  view.close();
});

await test('multi-backlog: two files with no selection open BACKLOG.local.md; the menu is closed by default and a pick switches and closes it', async () => {
  resetHost();
  disk.set('/repo/BACKLOG.local.md', '## Новые\n-[ ] main task\n');
  disk.set('/repo/BACKLOG.site.local.md', '## Новые\n-[ ] site task\n');
  const view = new Tasks();
  const { cx } = makeCx();
  view.init({}, cx);
  await flush();
  assert.equal(view.lists.join(','), 'local,site');
  assert.equal(view.file, '/repo/BACKLOG.local.md');
  assert.equal(view.parsed.tasks[0].text, 'main task');
  renderSafely(view, cx);
  assert.ok(elements.has('tasks-lists-button'));
  assert.ok(!elements.has('tasks-lists-menu'));
  openMenu(view, cx);
  assert.ok(elements.has('tasks-list-item-local'));
  assert.ok(elements.has('tasks-list-item-site'));
  assert.ok(texts.includes('main'));
  assert.ok(texts.includes('site'));

  // Clicking a list stores the choice for the active space and reloads the file.
  pickList(view, cx, 'site');
  await flush();
  assert.equal(JSON.parse(disk.get(BACKLOGS)).spaces.s1, 'site');
  assert.equal(view.file, '/repo/BACKLOG.site.local.md');
  assert.equal(view.parsed.tasks[0].text, 'site task');
  renderSafely(view, cx);
  assert.ok(!elements.has('tasks-lists-menu'));

  renderSafely(view, cx);
  pickList(view, cx, 'local');
  await flush();
  assert.equal(Object.hasOwn(JSON.parse(disk.get(BACKLOGS)).spaces, 's1'), false);
  assert.equal(view.file, '/repo/BACKLOG.local.md');
  assert.equal(view.parsed.tasks[0].text, 'main task');
  view.close();
});

async function newList(name) {
  const view = new Tasks();
  const { cx } = makeCx();
  view.init({}, cx);
  await flush();
  renderSafely(view, cx);
  openMenu(view, cx);
  elements.get('tasks-lists-add').events.on_click({}, cx);
  renderSafely(view, cx);
  assert.ok(!elements.has('tasks-lists-menu'));
  assert.ok(elements.has('tasks-list-new'));
  view.listInput.text = name;
  view.listInput.events.submit({}, cx);
  await flush();
  return view;
}

await test('new list: the menu item and Enter create the file from the template and select it for the tab', async () => {
  resetHost();
  disk.set('/repo/BACKLOG.local.md', '## Новые\n');
  const view = await newList('site');
  assert.equal(disk.get('/repo/BACKLOG.site.local.md'), createTemplate('repo'));
  assert.equal(JSON.parse(disk.get(BACKLOGS)).spaces.s1, 'site');
  assert.equal(view.file, '/repo/BACKLOG.site.local.md');
  assert.equal(view.addingList, false);
  view.close();
});

await test('new list: a bad or taken name writes nothing and shows a note', async () => {
  for (const name of ['Bad Name', 'main', 'local', 'site']) {
    resetHost();
    disk.set('/repo/BACKLOG.local.md', '## Новые\n');
    disk.set('/repo/BACKLOG.site.local.md', 'keep me');
    const before = [...disk];
    const view = await newList(name);
    assert.deepEqual([...disk], before);
    assert.ok(view.note);
    view.close();
  }
});

await test('new list: the exclude line is added once and the rest is preserved', async () => {
  const exclude = '/repo/.git/info/exclude';
  for (const [before, after] of [
    ['# keep\r\n*.tmp', '# keep\r\n*.tmp\r\nBACKLOG.site.local.md\r\n'],
    ['BACKLOG.site.local.md\n*.log\n', 'BACKLOG.site.local.md\n*.log\n'],
  ]) {
    resetHost();
    disk.set(exclude, before);
    const view = await newList('site');
    assert.equal(disk.get(exclude), after);
    view.close();
  }
});

await test('multi-backlog: selection is per space — space A opens site while space B in the same folder opens main', async () => {
  resetHost();
  disk.set('/repo/BACKLOG.local.md', '## Новые\n-[ ] main task\n');
  disk.set('/repo/BACKLOG.site.local.md', '## Новые\n-[ ] site one\n-[ ] site two\n');
  writeBacklogs({ s1: 'site' });
  const view = new Tasks();
  const { cx } = makeCx();
  view.init({}, cx);
  await flush();
  assert.equal(view.file, '/repo/BACKLOG.site.local.md');
  assert.equal(view.parsed.openCount, 2);
  assert.equal(sharedState.get('prodsovet.tasks.counts').s1, 2);

  activeSpace = { id: 's2', name: 'demo-2', folder: '/repo', machine: null, active: true, tabs: [] };
  activeFocus = { cwd: '/repo', space: 's2' };
  renderSafely(view, cx);
  await flush();
  assert.equal(view.context.space, 's2');
  assert.equal(view.file, '/repo/BACKLOG.local.md');
  assert.equal(view.parsed.tasks[0].text, 'main task');
  const counts = sharedState.get('prodsovet.tasks.counts');
  assert.equal(counts.s1, 2);
  assert.equal(counts.s2, 1);
  view.close();
});

await test('multi-backlog: a new task goes only into the selected file and leaves the other byte-identical', async () => {
  resetHost();
  const mainText = '## Новые\n-[ ] main task\n';
  disk.set('/repo/BACKLOG.local.md', mainText);
  disk.set('/repo/BACKLOG.site.local.md', '## Новые\n-[ ] site task\n');
  writeBacklogs({ s1: 'site' });
  const view = new Tasks();
  const { cx } = makeCx();
  view.init({}, cx);
  await flush();
  assert.equal(view.file, '/repo/BACKLOG.site.local.md');

  view.newInput.text = 'new site task';
  view.newInput.events.submit({}, cx);
  await flush();
  assert.equal(disk.get('/repo/BACKLOG.local.md'), mainText);
  assert.equal(disk.get('/repo/BACKLOG.site.local.md'), '## Новые\n-[ ] site task\n-[ ] new site task\n');
  assert.equal(view.parsed.openCount, 2);
  view.close();
});

await test('multi-backlog: the selection survives panel recreation from backlogs.json', async () => {
  resetHost();
  disk.set('/repo/BACKLOG.local.md', '## Новые\n-[ ] main task\n');
  disk.set('/repo/BACKLOG.site.local.md', '## Новые\n-[ ] site task\n');
  writeBacklogs({ s1: 'site' });
  const first = new Tasks();
  const { cx } = makeCx();
  first.init({}, cx);
  await flush();
  assert.equal(first.file, '/repo/BACKLOG.site.local.md');
  first.close();

  const second = new Tasks();
  const { cx: cx2 } = makeCx();
  second.init({}, cx2);
  await flush();
  assert.equal(second.file, '/repo/BACKLOG.site.local.md');
  assert.equal(second.selected, 'site');
  assert.equal(second.parsed.tasks[0].text, 'site task');
  second.close();
});

await test('multi-backlog: a deleted selected file shows a note and falls back to BACKLOG.local.md without writing', async () => {
  resetHost();
  const mainText = '## Новые\n-[ ] main task\n';
  disk.set('/repo/BACKLOG.local.md', mainText);
  disk.set('/repo/BACKLOG.site.local.md', '## Новые\n-[ ] site task\n');
  writeBacklogs({ s1: 'site' });
  const view = new Tasks();
  const { cx } = makeCx();
  view.init({}, cx);
  await flush();
  renderSafely(view, cx);
  await flush();
  assert.equal(view.file, '/repo/BACKLOG.site.local.md');

  disk.delete('/repo/BACKLOG.site.local.md');
  watchEntries.at(-1).resolve(['/repo/BACKLOG.site.local.md']);
  await flush();
  assert.equal(view.file, '/repo/BACKLOG.local.md');
  assert.equal(view.missingList, 'site');
  assert.equal(view.parsed.tasks[0].text, 'main task');
  assert.equal(disk.get('/repo/BACKLOG.local.md'), mainText);
  assert.equal(disk.has('/repo/BACKLOG.site.local.md'), false);

  sharedState.set('ui.lang', 'ru');
  renderSafely(view, cx);
  assert.ok(elements.has('tasks-list-note'));
  assert.ok(texts.includes('Список site не найден, показан основной'));
  assert.equal(disk.get('/repo/BACKLOG.local.md'), mainText);
  view.close();
});

await test('multi-backlog: a worktree lists and edits the main checkout backlogs', async () => {
  resetHost();
  disk.set('/main/BACKLOG.local.md', '## Новые\n-[ ] main task\n');
  disk.set('/main/BACKLOG.site.local.md', '## Новые\n-[ ] site task\n');
  dirs.add('/main/.git');
  writeBacklogs({ s1: 'site' });
  activeSpace = { id: 's1', name: 'wt', folder: '/wt', machine: null, active: true, tabs: [] };
  activeFocus = { cwd: '/wt', space: 's1' };
  onExec = (cmd, args) => {
    if (cmd === 'git' && args.includes('--git-common-dir')) return { code: 0, stdout: '/main/.git\n', stderr: '' };
    if (cmd === 'git' && args[0] === 'worktree') return { code: 0, stdout: 'worktree /main\nHEAD abc\nbranch refs/heads/main\n\nworktree /wt\nHEAD abc\nbranch refs/heads/feat\n', stderr: '' };
    return undefined;
  };
  const view = new Tasks();
  const { cx } = makeCx();
  view.init({}, cx);
  await flush();
  assert.equal(view.root, '/main');
  assert.equal(view.file, '/main/BACKLOG.site.local.md');
  assert.equal(view.parsed.tasks[0].text, 'site task');
  assert.ok(!execCalls.some((c) => c.cmd === 'git' && c.args[0] === 'rev-parse' && c.args.includes('--show-toplevel')));
  openMenu(view, cx);
  assert.ok(elements.has('tasks-list-item-site'));
  view.close();
});

await test('multi-backlog: invalid stored names and out-of-mask files are ignored (panel falls back to main)', async () => {
  for (const bad of ['../x', 'a/b', 'Site', 'local', 'main']) {
    resetHost();
    disk.set('/repo/BACKLOG.local.md', '## Новые\n-[ ] main task\n');
    disk.set('/repo/BACKLOG.site.local.md', '## Новые\n-[ ] site task\n');
    disk.set('/repo/BACKLOG.local.local.md', '## Новые\n-[ ] bad local\n');
    disk.set('/repo/BACKLOG.main.local.md', '## Новые\n-[ ] bad main\n');
    disk.set('/repo/BACKLOG.Site.local.md', '## Новые\n-[ ] bad upper\n');
    writeBacklogs({ s1: bad });
    const view = new Tasks();
    const { cx } = makeCx();
    view.init({}, cx);
    await flush();
    assert.equal(view.lists.join(','), 'local,site');
    assert.equal(view.selected, 'local');
    assert.equal(view.missingList, null);
    assert.equal(view.file, '/repo/BACKLOG.local.md');
    assert.equal(view.parsed.tasks[0].text, 'main task');
    view.close();
  }

  resetHost();
  disk.set('/repo/BACKLOG.local.md', '## Новые\n-[ ] main task\n');
  disk.set(BACKLOGS, '{broken');
  const view = new Tasks();
  const { cx } = makeCx();
  view.init({}, cx);
  await flush();
  assert.equal(view.selected, 'local');
  assert.equal(view.file, '/repo/BACKLOG.local.md');
  view.close();
});

await test('multi-backlog: external backlogs.json change is picked up by the 1s timer without render', async () => {
  resetHost();
  disk.set('/repo/BACKLOG.local.md', '## Новые\n-[ ] main task\n');
  disk.set('/repo/BACKLOG.site.local.md', '## Новые\n-[ ] site task\n');
  const view = new Tasks();
  const { cx, timers } = makeCx();
  view.init({}, cx);
  await flush();
  assert.equal(view.file, '/repo/BACKLOG.local.md');

  // Simulates `backlog.py use site` writing the shared selection file.
  writeBacklogs({ s1: 'site' });
  const tick = timers.find((t) => t.ms === 1000);
  assert.ok(tick);
  tick.fn(cx);
  await flush();
  assert.equal(view.selected, 'site');
  assert.equal(view.file, '/repo/BACKLOG.site.local.md');
  assert.equal(view.parsed.tasks[0].text, 'site task');
  assert.equal(sharedState.get('prodsovet.tasks.counts').s1, 1);
  view.close();
});


await test('fix1: only regular files with exact names count; a lone custom list is selectable without main', async () => {
  resetHost();
  disk.set('/repo/BACKLOG.site.local.md', '## Новые\n-[ ] site task\n');
  dirs.add('/repo/BACKLOG.dir.local.md');
  disk.set('/repo/BACKLOG.link.local.md', '## Новые\n-[ ] link\n');
  symlinks.add('/repo/BACKLOG.link.local.md');
  disk.set('/repo/BACKLOG.pipe.local.md', '## Новые\n-[ ] pipe\n');
  fifos.add('/repo/BACKLOG.pipe.local.md');
  disk.set('/repo/ BACKLOG.space.local.md', '## Новые\n-[ ] spaced\n');
  disk.set('/repo/BACKLOG.space2.local.md ', '## Новые\n-[ ] spaced2\n');
  const view = new Tasks();
  const { cx } = makeCx();
  view.init({}, cx);
  await flush();
  assert.equal(view.lists.join(','), 'site');
  assert.equal(view.file, '/repo/BACKLOG.local.md');
  assert.equal(view.state, 'missing');
  renderSafely(view, cx);
  openMenu(view, cx);
  assert.ok(elements.has('tasks-list-item-local'));
  assert.ok(elements.has('tasks-list-item-site'));

  pickList(view, cx, 'site');
  await flush();
  assert.equal(JSON.parse(disk.get(BACKLOGS)).spaces.s1, 'site');
  assert.equal(view.file, '/repo/BACKLOG.site.local.md');
  assert.equal(view.state, 'ready');
  assert.equal(view.parsed.tasks[0].text, 'site task');
  view.close();
});

await test('fix2: panel selection retries conflicts and preserves other spaces', async () => {
  resetHost();
  disk.set('/repo/BACKLOG.local.md', '## Новые\n-[ ] main task\n');
  disk.set('/repo/BACKLOG.site.local.md', '## Новые\n-[ ] site task\n');
  writeBacklogs({ other: 'site' });
  let conflicts = 0;
  onBeforeWrite = async (p) => {
    if (p === BACKLOGS && conflicts < 2) {
      conflicts++;
      const cur = JSON.parse(disk.get(BACKLOGS));
      cur.spaces['ext' + conflicts] = 'site';
      disk.set(BACKLOGS, JSON.stringify(cur, null, 2) + '\n');
    }
  };
  const view = new Tasks();
  const { cx } = makeCx();
  view.init({}, cx);
  await flush();
  renderSafely(view, cx);
  pickList(view, cx, 'site');
  await flush();
  assert.equal(conflicts, 2);
  assert.equal(view.file, '/repo/BACKLOG.site.local.md');
  const spaces = JSON.parse(disk.get(BACKLOGS)).spaces;
  assert.equal(spaces.other, 'site');
  assert.equal(spaces.ext1, 'site');
  assert.equal(spaces.ext2, 'site');
  assert.equal(spaces.s1, 'site');
  view.close();
});

await test('fix4: stale task callback and release editor cannot edit another list with identical bytes', async () => {
  resetHost();
  const newText = '## Новые\n-[ ] same\n';
  disk.set('/repo/BACKLOG.local.md', newText);
  disk.set('/repo/BACKLOG.site.local.md', newText);
  const view = new Tasks();
  const { cx } = makeCx();
  view.init({}, cx);
  await flush();
  renderSafely(view, cx);
  const staleToggle = elements.get('task-toggle-1').events.on_click;
  pickList(view, cx, 'site');
  await flush();
  assert.equal(view.file, '/repo/BACKLOG.site.local.md');
  staleToggle({}, cx);
  await flush();
  assert.equal(disk.get('/repo/BACKLOG.local.md'), newText);
  assert.equal(disk.get('/repo/BACKLOG.site.local.md'), newText);
  view.close();

  resetHost();
  const doneText = '## Сделано\n-[x] same\n';
  disk.set('/repo/BACKLOG.local.md', doneText);
  disk.set('/repo/BACKLOG.site.local.md', doneText);
  const doneView = new Tasks();
  const { cx: cx2 } = makeCx();
  doneView.init({}, cx2);
  await flush();
  renderSafely(doneView, cx2);
  elements.get('tasks-sec-done').events.on_click({}, cx2);
  renderSafely(doneView, cx2);
  const staleReleaseOpen = elements.get('task-release-1').events.on_click;
  staleReleaseOpen({}, cx2);
  assert.equal(doneView.editingRelease, 1);
  doneView.releaseInput.text = 'v1';
  pickList(doneView, cx2, 'site');
  await flush();
  assert.equal(doneView.file, '/repo/BACKLOG.site.local.md');
  assert.equal(doneView.editingRelease, null);
  doneView.releaseInput.events.submit({}, cx2);
  await flush();
  assert.equal(disk.get('/repo/BACKLOG.local.md'), doneText);
  assert.equal(disk.get('/repo/BACKLOG.site.local.md'), doneText);
  staleReleaseOpen({}, cx2);
  doneView.releaseInput.text = 'v2';
  doneView.releaseInput.events.submit({}, cx2);
  await flush();
  assert.equal(disk.get('/repo/BACKLOG.local.md'), doneText);
  assert.equal(disk.get('/repo/BACKLOG.site.local.md'), doneText);
  doneView.close();
});

await test('fix4: read failure while switching lists blocks writes and leaves both files unchanged', async () => {
  resetHost();
  const mainText = '## Новые\n-[ ] same\n';
  const siteText = '## Новые\n-[ ] same\n';
  disk.set('/repo/BACKLOG.local.md', mainText);
  disk.set('/repo/BACKLOG.site.local.md', siteText);
  const view = new Tasks();
  const { cx } = makeCx();
  view.init({}, cx);
  await flush();
  renderSafely(view, cx);
  onRead = async (p) => {
    if (p === '/repo/BACKLOG.site.local.md') throw new Error('read failed');
    return disk.has(p) ? disk.get(p) : null;
  };
  pickList(view, cx, 'site');
  await flush();
  assert.notEqual(view.state, 'ready');
  assert.equal(view.file, '/repo/BACKLOG.site.local.md');
  view.newInput.text = 'old UI submission';
  view.newInput.events.submit({}, cx);
  await flush();
  assert.equal(disk.get('/repo/BACKLOG.local.md'), mainText);
  assert.equal(disk.get('/repo/BACKLOG.site.local.md'), siteText);
  view.close();
});

await test('fix5: a list vanishing between enumeration and read falls back to main with a note', async () => {
  resetHost();
  const mainText = '## Новые\n-[ ] main task\n';
  disk.set('/repo/BACKLOG.local.md', mainText);
  disk.set('/repo/BACKLOG.site.local.md', '## Новые\n-[ ] site task\n');
  writeBacklogs({ s1: 'site' });
  let hideSite = false;
  onExec = (cmd, args) => {
    if (cmd === 'find' && args[0] === '/repo') {
      hideSite = true;
      return { code: 0, stdout: '/repo/BACKLOG.local.md\n/repo/BACKLOG.site.local.md\n', stderr: '' };
    }
    return undefined;
  };
  onRead = async (p) => {
    if (hideSite && p === '/repo/BACKLOG.site.local.md') {
      disk.delete('/repo/BACKLOG.site.local.md');
      return null;
    }
    return disk.has(p) ? disk.get(p) : null;
  };
  const view = new Tasks();
  const { cx } = makeCx();
  view.init({}, cx);
  await flush();
  assert.equal(view.file, '/repo/BACKLOG.local.md');
  assert.equal(view.missingList, 'site');
  assert.equal(view.parsed.tasks[0].text, 'main task');
  assert.equal(disk.has('/repo/BACKLOG.site.local.md'), false);
  sharedState.set('ui.lang', 'ru');
  renderSafely(view, cx);
  assert.ok(texts.includes('Список site не найден, показан основной'));
  assert.equal(disk.get('/repo/BACKLOG.local.md'), mainText);
  assert.equal(disk.has('/repo/BACKLOG.site.local.md'), false);
  view.close();
});

await test('fix5: a list deleted before an edit falls back to main without writing', async () => {
  resetHost();
  const mainText = '## Новые\n-[ ] main task\n';
  disk.set('/repo/BACKLOG.local.md', mainText);
  disk.set('/repo/BACKLOG.site.local.md', '## Новые\n-[ ] site task\n');
  writeBacklogs({ s1: 'site' });
  const view = new Tasks();
  const { cx } = makeCx();
  view.init({}, cx);
  await flush();
  assert.equal(view.file, '/repo/BACKLOG.site.local.md');
  disk.delete('/repo/BACKLOG.site.local.md');
  view.newInput.text = 'should not write';
  view.newInput.events.submit({}, cx);
  await flush();
  assert.equal(view.file, '/repo/BACKLOG.local.md');
  assert.equal(view.missingList, 'site');
  assert.equal(view.parsed.tasks[0].text, 'main task');
  assert.equal(disk.get('/repo/BACKLOG.local.md'), mainText);
  assert.equal(disk.has('/repo/BACKLOG.site.local.md'), false);
  view.close();
});

await test('fix6: separate git dir outside the checkout falls back to the current worktree, not metadata', async () => {
  resetHost();
  disk.set('/gitdata/separate/BACKLOG.local.md', '## Новые\n-[ ] metadata task\n');
  disk.set('/gitdata/separate/BACKLOG.site.local.md', '## Новые\n-[ ] metadata site\n');
  disk.set('/projects/checkout/BACKLOG.local.md', '## Новые\n-[ ] main task\n');
  disk.set('/projects/checkout/BACKLOG.site.local.md', '## Новые\n-[ ] main site\n');
  disk.set('/worktrees/linked/BACKLOG.local.md', '## Новые\n-[ ] wt main task\n');
  disk.set('/worktrees/linked/BACKLOG.site.local.md', '## Новые\n-[ ] wt site task\n');
  dirs.add('/gitdata/separate');
  dirs.add('/projects/checkout');
  dirs.add('/worktrees/linked');
  writeBacklogs({ s1: 'site' });
  activeSpace = { id: 's1', name: 'linked', folder: '/worktrees/linked', machine: null, active: true, tabs: [] };
  activeFocus = { cwd: '/worktrees/linked', space: 's1' };
  onExec = (cmd, args) => {
    if (cmd === 'git' && args[0] === 'rev-parse' && args.includes('--git-common-dir')) return { code: 0, stdout: '/gitdata/separate\n', stderr: '' };
    if (cmd === 'git' && args[0] === 'worktree') return { code: 0, stdout: 'worktree /gitdata/separate\nHEAD abc\nbranch refs/heads/main\n\nworktree /worktrees/linked\nHEAD abc\nbranch refs/heads/feat\n', stderr: '' };
    if (cmd === 'git' && args[0] === 'rev-parse' && args.includes('--show-toplevel')) return { code: 0, stdout: '/worktrees/linked\n', stderr: '' };
    return undefined;
  };
  const view = new Tasks();
  const { cx } = makeCx();
  view.init({}, cx);
  await flush();
  assert.equal(view.root, '/worktrees/linked');
  assert.equal(view.file, '/worktrees/linked/BACKLOG.site.local.md');
  assert.equal(view.parsed.tasks[0].text, 'wt site task');
  assert.ok(!readCalls.some((c) => c.path.startsWith('/gitdata/separate/')));
  view.close();
});

await test('fix6: git worktree list failure does not fall back to show-toplevel', async () => {
  resetHost();
  disk.set('/repo/BACKLOG.local.md', '## Новые\n-[ ] main task\n');
  onExec = (cmd, args) => {
    if (cmd === 'git' && args.includes('--git-common-dir')) return { code: 0, stdout: '/meta\n', stderr: '' };
    if (cmd === 'git' && args[0] === 'worktree') return { code: 1, stdout: '', stderr: 'fatal: boom' };
    if (cmd === 'git' && args.includes('--show-toplevel')) return { code: 0, stdout: '/wt\n', stderr: '' };
    return undefined;
  };
  const view = new Tasks();
  const { cx } = makeCx();
  view.init({}, cx);
  await flush();
  assert.equal(view.state, 'not-git');
  assert.equal(view.root, null);
  assert.ok(!execCalls.some((c) => c.cmd === 'git' && c.args.includes('--show-toplevel')));
  assert.ok(!readCalls.some((c) => c.path.endsWith('BACKLOG.local.md')));
  view.close();
});


await test('fix2-3: stale release editor save/cancel/submit handlers do not touch another list', async () => {
  resetHost();
  const doneText = '## Сделано\n-[x] same\n';
  disk.set('/repo/BACKLOG.local.md', doneText);
  disk.set('/repo/BACKLOG.site.local.md', doneText);
  const view = new Tasks();
  const { cx } = makeCx();
  view.init({}, cx);
  await flush();
  renderSafely(view, cx);
  elements.get('tasks-sec-done').events.on_click({}, cx);
  renderSafely(view, cx);
  elements.get('task-release-1').events.on_click({}, cx);
  renderSafely(view, cx);
  const mainSave = elements.get('task-release-save-1').events.on_click;
  const mainCancel = elements.get('task-release-cancel-1').events.on_click;
  const mainSubmit = view.releaseInput.events.submit;

  pickList(view, cx, 'site');
  await flush();
  assert.equal(view.file, '/repo/BACKLOG.site.local.md');
  renderSafely(view, cx);
  elements.get('task-release-1').events.on_click({}, cx);
  assert.equal(view.editingTarget.file, '/repo/BACKLOG.site.local.md');
  view.releaseInput.text = 'unsaved-site';

  mainSave({}, cx);
  await flush();
  mainCancel({}, cx);
  assert.equal(view.editingTarget?.file, '/repo/BACKLOG.site.local.md');
  mainSubmit({}, cx);
  await flush();
  assert.equal(disk.get('/repo/BACKLOG.local.md'), doneText);
  assert.equal(disk.get('/repo/BACKLOG.site.local.md'), doneText);

  renderSafely(view, cx);
  pickList(view, cx, 'local');
  await flush();
  assert.equal(view.file, '/repo/BACKLOG.local.md');
  renderSafely(view, cx);
  elements.get('task-release-1').events.on_click({}, cx);
  view.releaseInput.text = 'fresh-main';
  mainSave({}, cx);
  await flush();
  assert.equal(disk.get('/repo/BACKLOG.local.md'), doneText);
  assert.equal(disk.get('/repo/BACKLOG.site.local.md'), doneText);
  view.close();
});

const tasksFile = (name) => `## Новые\n-[ ] ${name} task\n`;
function switchProject(dir, space) {
  activeSpace = { id: space, name: space, folder: dir, machine: null, active: true, tabs: [] };
  activeFocus = { cwd: dir, space };
  gitResult = { code: 0, stdout: `${dir}\n`, stderr: '' };
}
async function openRepo() {
  resetHost();
  disk.set('/repo/BACKLOG.local.md', tasksFile('repo'));
  disk.set('/other/BACKLOG.local.md', tasksFile('other'));
  const view = new Tasks();
  const { cx, timers } = makeCx();
  view.init({}, cx);
  await flush();
  return { view, cx, tick: () => timers.find((t) => t.ms === 1000).fn(cx) };
}
const gitCalls = () => execCalls.filter((c) => c.cmd === 'git').length;

await test('switch: a stale list button, list item and "New list" refresh instead of doing nothing', async () => {
  const { view, cx } = await openRepo();
  openMenu(view, cx);
  const handlers = ['tasks-lists-button', 'tasks-list-item-local', 'tasks-lists-add'].map((id) => elements.get(id).events.on_click);
  for (const [i, click] of handlers.entries()) {
    const dir = i % 2 ? '/repo' : '/other';
    switchProject(dir, `p${i}`);
    click({}, cx);
    await flush();
    assert.equal(view.root, dir);
  }
  view.close();
});

await test('switch: a load dropped by a brief focus move is picked up by the poll; not-git is not retried', async () => {
  resetHost();
  disk.set('/repo/BACKLOG.local.md', tasksFile('repo'));
  onExec = (cmd) => { if (cmd === 'git') activeFocus = { cwd: '/elsewhere', space: 's1' }; };
  const view = new Tasks();
  const { cx, timers } = makeCx();
  view.init({}, cx);
  await flush();
  onExec = null;
  activeFocus = { cwd: '/repo', space: 's1' };
  assert.equal(view.root, null);
  const tick = timers.find((t) => t.ms === 1000);
  tick.fn(cx);
  await flush();
  assert.equal(view.parsed.openCount, 1);

  gitResult = { code: 128, stdout: '', stderr: 'fatal: broken' };
  activeFocus = { cwd: '/broken', space: 's1' };
  tick.fn(cx);
  await flush();
  assert.equal(view.state, 'not-git');
  const before = gitCalls();
  tick.fn(cx);
  await flush();
  assert.equal(gitCalls(), before);
  view.close();
});

await test('switch: seen by render, the panel drops the old project before git answers', async () => {
  const { view, cx } = await openRepo();
  renderSafely(view, cx);
  assert.ok(texts.includes('repo task'));
  switchProject('/other', 's2');
  let notified = 0;
  cx.notify = () => { if (rendering) notifyDuringRender++; else notified++; };
  onExec = (cmd) => (cmd === 'git' ? new Promise(noop) : undefined);
  renderSafely(view, cx);
  await flush();
  assert.equal(notified, 1);
  assert.equal(notifyDuringRender, 0);
  renderSafely(view, cx);
  assert.ok(!texts.includes('repo task'));
  view.close();
});

await test('switch: nested spawn notify is dropped like Herdr, yet switching and watching still render the new state', async () => {
  resetHost();
  disk.set('/repo/BACKLOG.local.md', tasksFile('repo'));
  disk.set('/other/BACKLOG.local.md', tasksFile('other'));
  sharedState.set('prodsovet.tasks.counts', { s1: 1, s2: 1 });
  const view = new Tasks();
  let redraws = 0;
  let queued = false;
  const makeDepthCx = (depth) => {
    const cx = {
      notify() {
        if (rendering) { notifyDuringRender++; return; }
        // Real Herdr drops notify() from a spawn started inside another spawn.
        if (depth >= 2 || queued) return;
        queued = true;
        queueMicrotask(() => { queued = false; redraws++; renderSafely(view, makeDepthCx(0)); });
      },
      stop_propagation: noop,
      timer: { every: () => ({ cancel: noop }), after: () => ({ cancel: noop }) },
      spawn: (fn) => { fn(makeDepthCx(depth + 1)); return { cancel: noop }; },
    };
    return cx;
  };
  const top = makeDepthCx(0);
  view.init({}, top);
  await flush();
  renderSafely(view, top);
  await flush();
  assert.ok(texts.includes('repo task'));

  switchProject('/other', 's2');
  redraws = 0;
  renderSafely(view, top);
  await flush();
  assert.ok(redraws >= 1);
  assert.ok(texts.includes('other task'));

  // Watcher created after the switch also runs at spawn depth 1 (unchanged openCount).
  disk.set('/other/BACKLOG.ops.local.md', tasksFile('ops'));
  redraws = 0;
  watchEntries.at(-1).resolve(['/other/BACKLOG.ops.local.md']);
  await flush();
  assert.ok(redraws >= 1);
  assert.ok(view.lists.includes('ops'));
  view.close();
});

await test('watch: rejected watchFolder is not retried by ticks or render until Refresh or project switch', async () => {
  const { view, cx, tick } = await openRepo();
  renderSafely(view, cx);
  await flush();
  assert.equal(watchEntries.length, 1);
  watchEntries[0].reject(new Error('too many dirs'));
  await flush();
  tick(); tick(); renderSafely(view, cx);
  await flush();
  assert.equal(watchEntries.length, 1);
  elements.get('tasks-refresh').events.on_click({}, cx);
  await flush();
  renderSafely(view, cx);
  await flush();
  assert.equal(watchEntries.length, 2);
  watchEntries[1].reject(new Error('still too many dirs'));
  await flush();
  switchProject('/other', 's2');
  renderSafely(view, cx);
  await flush();
  renderSafely(view, cx);
  await flush();
  assert.equal(watchEntries.length, 3);
  view.close();
});
