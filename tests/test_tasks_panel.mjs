import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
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
let activeSpace = { id: 's1', name: 'demo', folder: '/repo', machine: null, active: true, tabs: [] };
let activePanes = [];
let activeFocus = { cwd: '/repo', space: 's1' };
let activeWindow = { platform: 'linux', active: true, visible: true, buttons: false };
let activeLang = 'en';
let activeProfile = 'PA-Advanced';
let activeLayout = JSON.parse(fs.readFileSync(path.join(root, 'layouts/PA-Advanced.json'), 'utf8'));
let gitResult = { code: 0, stdout: '/repo\n', stderr: '' };
const disk = new Map();
const sharedState = new Map([['ui.lang', activeLang], ['layout', activeProfile]]);
const elements = new Map();
const texts = [];
let onBeforeWrite = null;
let watchResolver = null;
const watchCalls = [];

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
    set_value(v) { this.text = v; },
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
  appHome: () => root,
  layout: () => activeLayout,
  window: () => activeWindow,
  settings: () => ({ dark: true, zoom: 1 }),
  shared: (k) => sharedState.get(k),
  setShared: (k, v) => {
    if (rendering) setSharedDuringRender++;
    sharedState.set(k, v);
  },
  theme: () => new Proxy({}, { get: () => '#888888' }),
  run: noop,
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
  exec: async (cmd, args) => {
    if (cmd === 'git' && args[0] === 'rev-parse') return gitResult;
    return { code: 1, stdout: '', stderr: 'unexpected' };
  },
  readTextFile: async (p) => (disk.has(p) ? disk.get(p) : null),
  writeTextFile: async (p, content, expected) => {
    if (onBeforeWrite) await onBeforeWrite(p, content, expected);
    const cur = disk.has(p) ? disk.get(p) : null;
    if (cur !== expected) throw new Error('CAS conflict');
    disk.set(p, content);
    return null;
  },
  watchFolder: (dir) => {
    watchCalls.push(dir);
    let cancel = noop;
    const promise = new Promise((resolve) => {
      watchResolver = resolve;
      cancel = () => resolve([]);
    });
    promise.cancel = cancel;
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
  sharedState.clear();
  sharedState.set('ui.lang', activeLang);
  sharedState.set('layout', activeProfile);
  elements.clear();
  texts.length = 0;
  onBeforeWrite = null;
  watchCalls.length = 0;
  watchResolver = null;
  setSharedDuringRender = 0;
  notifyDuringRender = 0;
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
      every: noop,
      after: (ms, fn) => { timers.push({ ms, fn }); return { cancel: noop }; },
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
  assert.equal(inputCreates, 2); // newInput + releaseInput created only in init()

  elements.get('tasks-create').events.on_click({}, cx);
  await flush();
  assert.equal(view.state, 'ready');
  assert.equal(disk.get('/repo/BACKLOG.local.md'), createTemplate('repo'));
  assert.equal(sharedState.get('prodsovet.tasks.counts').s1, 0);
  view.close();
});

await test('non-git directory and missing cwd show clear messages', async () => {
  resetHost();
  gitResult = { code: 128, stdout: '', stderr: 'not a git repository' };
  const view = new Tasks();
  const { cx } = makeCx();
  view.init({}, cx);
  await flush();
  assert.equal(view.state, 'not-git');
  renderSafely(view, cx);
  assert.ok(texts.some((t) => /Not a git repository/.test(t)));

  activeSpace = { id: 's2', name: 'empty', folder: null, machine: null, active: true, tabs: [] };
  activeFocus = { cwd: null, space: 's2' };
  view.refresh(cx);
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
  assert.equal(inputCreates, 2);

  renderSafely(view, cx);
  assert.equal(setSharedDuringRender, 0);
  assert.equal(notifyDuringRender, 0);
  assert.equal(inputCreates, 2);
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
  assert.equal(inputCreates, 2); // still zero InputState created during render!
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
  assert.ok(watchCalls.includes('/repo'));
  assert.equal(view.parsed.openCount, 1);

  disk.set('/repo/BACKLOG.local.md', '## Новые\n-[ ] first\n-[ ] second\n');
  watchResolver(['/repo/BACKLOG.local.md']);
  await flush();
  assert.equal(view.parsed.openCount, 2);
  assert.equal(sharedState.get('prodsovet.tasks.counts').s1, 2);
  view.close();
});
