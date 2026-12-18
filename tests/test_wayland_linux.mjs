import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const root = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const sharedState = new Map();
const storage = new Map();
const calls = [];
const execs = [];
let platform = 'linux';
let currentHome = '/home/alice';
let activeLang = 'en';
let activeProps = {};
let activeLayout = JSON.parse(fs.readFileSync(path.join(root, 'layouts/PA-Advanced.json'), 'utf8'));
sharedState.set('ui.lang', activeLang);
sharedState.set('layout', 'PA-Advanced');
let focus = { space: 's1', tab: 't1', pane: 'p1', terminal: 'term-1', cwd: '/home/alice/proj' };
let spacesList = [{ id: 's1', name: 'proj', folder: '/home/alice/proj', machine: null, active: true, tabs: [{ id: 't1', name: 'Agent' }] }];
let panesList = [{ pane: 'p1', tab: 't1', terminal: 'term-1', cwd: '/home/alice/proj' }];
let onCloseOverlay = null;
let onRun = null;
let onSetShared = null;

const host = {
  spaces: () => spacesList,
  panes: () => panesList,
  terminals: () => [],
  agents: () => [],
  machines: () => [{ name: null, layout: 'ready' }],
  focused: () => focus,
  home: () => currentHome,
  appHome: () => root,
  checking: () => true,
  layout: () => activeLayout,
  window: () => ({ platform, active: true, visible: true, titlebar: 'none', buttons: true, maximized: false, fullscreen: false }),
  shared: (k) => sharedState.get(k),
  setShared: (k, v) => { onSetShared?.(k, v); sharedState.set(k, v); },
  props: () => activeProps,
  theme: () => new Proxy({}, { get: () => '#777777' }),
  themes: () => [],
  settings: () => ({ dark: true }),
  keys: () => [],
  knownAgents: async () => [],
  run: (name, args) => { calls.push({ name, args }); onRun?.(name, args); },
  openOverlay: (v) => calls.push({ overlay: v }),
  closeOverlay: (id) => { calls.push({ close: id }); onCloseOverlay?.(id); },
  notify: (n) => calls.push({ notify: n }),
  playSound: () => null,
  setAgentOrder: () => null,
  pickFolder: async () => null,
  nextCommand: () => new Promise(() => {}),
  watchFolder: () => Object.assign(new Promise(() => {}), { cancel() {} }),
  readTextFile: async () => null,
  writeTextFile: async () => null,
  terminalRows: () => null,
  exec: async (cmd, args, opts) => {
    execs.push({ cmd, args, opts });
    return { code: 0, stdout: '{}', stderr: '' };
  },
  hc: async () => ({ code: 1, stdout: '', stderr: '' }),
};

const renderedTexts = [];
function element() {
  const state = { events: {} };
  let proxy;
  proxy = new Proxy(state, {
    get: (o, k) => {
      if (k === 'then') return undefined;
      if (k === 'events') return o.events;
      return (...a) => {
        if (k === 'child' && typeof a[0] === 'string') renderedTexts.push(a[0]);
        if (k === 'when' && a[0]) a[1](proxy);
        if (String(k).startsWith('on_')) o.events[k] = a.at(-1);
        return proxy;
      };
    },
  });
  return proxy;
}
const inputState = () => ({
  text: '',
  events: {},
  value() { return this.text; },
  set_value(v) { this.text = v; },
  on(k, fn) { this.events[k] = fn; },
  focus() {},
  release() {},
  set_selected_range() {},
  set_loading() {},
});

const ctx = vm.createContext({
  console, Date, JSON, Object, String, Number, Array, Set, Map, Error, Boolean, Math, Infinity, Promise, RegExp, parseInt,
  localStorage: {
    getItem: (k) => storage.get(k) ?? null,
    setItem: (k, v) => storage.set(k, v),
    removeItem: (k) => storage.delete(k),
  },
});

const cache = new Map();
function synthetic(name, exportsObj) {
  const m = new vm.SyntheticModule(Object.keys(exportsObj), function () {
    for (const [k, v] of Object.entries(exportsObj)) this.setExport(k, v);
  }, { context: ctx, identifier: name });
  cache.set(name, m);
  return m;
}
synthetic('herdr', host);
synthetic('gpui-kit', { View: class {}, div: element, svg: element, image: element });
synthetic('gpui-base', {
  v_flex: element,
  h_flex: element,
  v_virtual_list: element,
  Popup: { new: element },
  Scrollbar: { vertical: element },
  ScrollHandle: { new: () => ({ scroll_to_item() {}, offset: () => ({ x: 0, y: 0 }) }) },
  InputState: { new: inputState },
  Input: { new: element },
  TextareaState: { new: inputState },
  Textarea: { new: element },
  EditorState: { new: inputState },
  Editor: { new: element },
  TextView: { markdown: element },
  set_theme() {},
});

const loading = new Map();
async function linkModule(filePath) {
  if (cache.has(filePath)) return cache.get(filePath);
  const resolved = path.resolve(filePath);
  if (cache.has(resolved)) return cache.get(resolved);
  if (loading.has(resolved)) return loading.get(resolved);
  const p = (async () => {
    const m = new vm.SourceTextModule(fs.readFileSync(resolved, 'utf8'), { context: ctx, identifier: resolved });
    await m.link((spec, ref) => linkModule(spec.startsWith('.') ? path.resolve(path.dirname(ref.identifier), spec) : spec));
    cache.set(resolved, m);
    return m;
  })();
  loading.set(resolved, p);
  return p;
}
async function load(filePath) {
  const m = await linkModule(filePath);
  await m.evaluate();
  return m;
}

const fsMod = (await load(path.join(root, 'mods/my-files/filesystem.js'))).namespace;
const api = fsMod;

const dialogsMod = (await load(path.join(root, 'mods/my-files/dialogs.js'))).namespace;
const filesMod = (await load(path.join(root, 'mods/my-files/main.js'))).namespace;
const findMod = (await load(path.join(root, 'mods/find/main.js'))).namespace;
const fileTabMod = (await load(path.join(root, 'mods/file-tab/main.js'))).namespace;
const githubMod = (await load(path.join(root, 'mods/prodsovet/github.js'))).namespace;
const issuesMod = (await load(path.join(root, 'mods/prodsovet/issues.js'))).namespace;
const prodsovetMod = (await load(path.join(root, 'mods/prodsovet/main.js'))).namespace;

function makeClipboardCx(initial = '') {
  const state = { clipboard: initial, openedUrls: [], timers: [], alive: true };
  const makeCx = () => ({
    read_from_clipboard: () => state.clipboard,
    write_to_clipboard: (t) => { state.clipboard = t; },
    open_url: (u) => { state.openedUrls.push(u); },
    focus_handle: () => ({ focus() {} }),
    notify() {},
    stop_propagation() {},
    spawn(fn) { return fn(makeCx()); },
    timer: {
      every: () => ({ cancel() {} }),
      after: (ms, fn) => {
        const entry = { ms, fn, cancelled: false };
        state.timers.push(entry);
        return { cancel() { entry.cancelled = true; } };
      },
    },
  });
  return { state, cx: makeCx() };
}

let n = 0;
async function test(name, fn) {
  await fn();
  console.log(`ok ${++n} - ${name}`);
}

await test('copyText and readClipboard on Linux use cx clipboard without system.py', async () => {
  execs.length = 0;
  const { state, cx } = makeClipboardCx('before');
  assert.equal(await api.readClipboard(cx), 'before');
  await api.copyText('/home/alice/file.txt', 0, cx);
  assert.equal(state.clipboard, '/home/alice/file.txt');
  assert.equal(execs.length, 0);
});

await test('pasteInto on Linux preserves order, restores after delay, and never overwrites newer user clipboard', async () => {
  calls.length = 0; execs.length = 0;
  const { state, cx } = makeClipboardCx('old-clip');
  await api.pasteInto('term-1', '@/home/alice/a.md ', null, cx);
  assert.equal(state.clipboard, '@/home/alice/a.md ');
  assert.deepEqual(calls.map((c) => c.name), ['pane.focus', 'terminal.paste']);
  assert.equal(execs.length, 0);
  assert.equal(state.timers.length, 1);
  assert.equal(state.timers[0].ms, 700);
  state.timers[0].fn(cx);
  assert.equal(state.clipboard, 'old-clip');

  // If the user copies new text during the 700 ms window, do not clobber it.
  const second = makeClipboardCx('old-clip');
  await api.pasteInto('term-1', '@/home/alice/b.md ', null, second.cx);
  assert.equal(second.state.clipboard, '@/home/alice/b.md ');
  second.state.clipboard = 'user-new-copy';
  second.state.timers[0].fn(second.cx);
  assert.equal(second.state.clipboard, 'user-new-copy');
});

await test('Find popup close cancels popup timers while persistent status view restores clipboard', async () => {
  sharedState.clear(); calls.length = 0; execs.length = 0;
  activeLayout = JSON.parse(fs.readFileSync(path.join(root, 'layouts/PA-Advanced.json'), 'utf8'));

  // Persistent status view (prodsovet) and popup (Find) share the OS clipboard.
  let osClipboard = 'saved-before-find';
  const openedOverlays = new Set(['find-ov']);
  const popupTimers = [];
  const statusTimers = [];
  const makeOverlayCx = (id, timers) => ({
    read_from_clipboard: () => osClipboard,
    write_to_clipboard: (t) => { osClipboard = t; },
    focus_handle: () => ({ focus() {} }),
    notify() {},
    stop_propagation() {},
    spawn(fn) { return fn(makeOverlayCx(id, timers)); },
    timer: {
      every: () => ({ cancel() {} }),
      after: (ms, fn) => {
        const entry = { ms, fn, cancelled: false };
        timers.push(entry);
        return { cancel() { entry.cancelled = true; } };
      },
    },
  });

  activeProps = { role: 'status' };
  const statusMod = new prodsovetMod.default();
  statusMod.init({}, makeOverlayCx('status', statusTimers));

  activeProps = { overlay: 'find-ov' };
  const find = new findMod.default();
  find.init({}, makeOverlayCx('find', popupTimers));
  find.root = '/home/alice/proj';
  find.agent = 'term-1';

  const order = [];
  onCloseOverlay = (id) => {
    order.push('close:' + id);
    openedOverlays.delete(id);
    for (const t of popupTimers) t.cancelled = true;
  };
  onRun = (name) => order.push(name);

  try {
    execs.length = 0;
    await find.open({ kind: 'file', path: 'src/app.js' }, 'agent', makeOverlayCx('find', popupTimers));
    assert.equal(osClipboard, '@/home/alice/proj/src/app.js ');
    assert.deepEqual(order, ['close:find-ov', 'pane.focus', 'terminal.paste']);
    assert.ok(!openedOverlays.has('find-ov'));
    assert.equal(execs.length, 0);

    // Status bar renders on shared("clipboard.restore") and picks up the restore.
    activeProps = { role: 'status' };
    statusMod.render(makeOverlayCx('status', statusTimers));
    assert.equal(statusTimers.length, 1);
    assert.ok(statusTimers[0].ms <= 700);
    statusTimers[0].fn(makeOverlayCx('status', statusTimers));
    assert.equal(osClipboard, 'saved-before-find');
    assert.equal(sharedState.get('clipboard.restore'), null);

    // If user copies something else while Find is already closed, persistent restore does not overwrite it.
    await find.open({ kind: 'file', path: 'src/other.js' }, 'agent', makeOverlayCx('find', popupTimers));
    assert.equal(osClipboard, '@/home/alice/proj/src/other.js ');
    statusMod.render(makeOverlayCx('status', statusTimers));
    assert.equal(statusTimers.length, 2);
    osClipboard = 'user-copied-meanwhile';
    statusTimers[1].fn(makeOverlayCx('status', statusTimers));
    assert.equal(osClipboard, 'user-copied-meanwhile');

    // Popup without a persistent host falls back to system.py for conditional delayed restore
    // and must not leave a pending request in shared.
    activeLayout = null;
    execs.length = 0;
    osClipboard = 'before-fallback';
    await find.open({ kind: 'file', path: 'src/fallback.js' }, 'agent', makeOverlayCx('find', popupTimers));
    assert.equal(osClipboard, '@/home/alice/proj/src/fallback.js ');
    assert.equal(sharedState.get('clipboard.restore') ?? null, null);
    assert.equal(execs.length, 1);
    const fbReq = JSON.parse(execs[0].args[1]);
    assert.equal(fbReq.action, 'clipboard-set');
    assert.equal(fbReq.text, 'before-fallback');
    assert.equal(fbReq.expected, '@/home/alice/proj/src/fallback.js ');
    assert.equal(fbReq.delay, 0.7);
    assert.ok(fbReq.id);

    // Regression: in a layout without a persistent host, X -> A via fallback, then the user
    // copies A and within 5 s pastes B: B must restore A (the user's copy), not X.
    execs.length = 0;
    osClipboard = '@/home/alice/proj/src/fallback.js ';
    await find.open({ kind: 'file', path: 'src/next.js' }, 'agent', makeOverlayCx('find', popupTimers));
    assert.equal(osClipboard, '@/home/alice/proj/src/next.js ');
    assert.equal(execs.length, 1);
    const nextFbReq = JSON.parse(execs[0].args[1]);
    assert.equal(nextFbReq.text, '@/home/alice/proj/src/fallback.js ');
    assert.equal(nextFbReq.expected, '@/home/alice/proj/src/next.js ');

    // Stale clipboard.restore persisted across restarts is dropped without touching clipboard.
    osClipboard = 'keep-me';
    sharedState.set('clipboard.restore', { id: 'stale-1', expected: 'keep-me', restore: 'ancient', at: Date.now() - 10000 });
    statusMod.render(makeOverlayCx('status', statusTimers));
    assert.equal(statusTimers.length, 3);
    statusTimers[2].fn(makeOverlayCx('status', statusTimers));
    assert.equal(sharedState.get('clipboard.restore'), null);
    assert.equal(osClipboard, 'keep-me');
  } finally {
    await statusMod.close(makeOverlayCx('status', statusTimers));
    activeLayout = JSON.parse(fs.readFileSync(path.join(root, 'layouts/PA-Advanced.json'), 'utf8'));
    onCloseOverlay = null;
    onRun = null;
  }
});

await test('rapid A->B and repeat A->A preserve original clipboard X and invalidate prior timers', async () => {
  sharedState.clear();
  let osClipboard = 'X-original';
  const timers = [];
  const makeLiveCx = () => ({
    read_from_clipboard: () => osClipboard,
    write_to_clipboard: (t) => { osClipboard = t; },
    focus_handle: () => ({ focus() {} }),
    notify() {},
    stop_propagation() {},
    spawn(fn) { return fn(makeLiveCx()); },
    timer: {
      every: () => ({ cancel() {} }),
      after: (ms, fn) => {
        const entry = { ms, fn };
        timers.push(entry);
        return { cancel() {} };
      },
    },
  });
  const cx = makeLiveCx();
  const files = new filesMod.default();
  files.root = '/home/alice/proj';
  const find = new findMod.default();
  find.init({}, cx);
  find.root = '/home/alice/proj';
  find.agent = 'term-1';
  activeProps = { role: 'status' };
  const statusMod = new prodsovetMod.default();
  statusMod.init({}, cx);
  activeProps = { overlay: 'find-ov' };
  timers.length = 0;

  // 1) Cross-source A -> B (my-files Enter then Find Ctrl+Enter) with original X:
  // second paste sees temp A and carries forward X, and first timer is invalidated.
  await files.insert('a.md', cx);
  assert.equal(osClipboard, '@/home/alice/proj/a.md ');
  assert.equal(timers.length, 1);

  await find.open({ kind: 'file', path: 'b.md' }, 'agent', cx);
  assert.equal(osClipboard, '@/home/alice/proj/b.md ');
  activeProps = { role: 'status' };
  statusMod.render(cx);
  assert.equal(timers.length, 2);

  // Old timer from A fires first: must be a no-op (request was superseded by B).
  timers[0].fn(cx);
  assert.equal(osClipboard, '@/home/alice/proj/b.md ');
  // Second timer from B fires: restores original X, not A!
  timers[1].fn(cx);
  assert.equal(osClipboard, 'X-original');

  // 2) Repeat A -> A with original X: old timer from first A must NOT fire early;
  // second timer from repeat A restores X after its own 700 ms window.
  timers.length = 0;
  await files.insert('same.md', cx);
  assert.equal(osClipboard, '@/home/alice/proj/same.md ');
  assert.equal(timers.length, 1);

  await files.insert('same.md', cx);
  assert.equal(osClipboard, '@/home/alice/proj/same.md ');
  assert.equal(timers.length, 2);

  timers[0].fn(cx);
  assert.equal(osClipboard, '@/home/alice/proj/same.md ', 'first A timer must be invalidated by repeat A');
  timers[1].fn(cx);
  assert.equal(osClipboard, 'X-original');

  // 3) Repeat A -> A when clipboard already held A: invalidates any stale pending timer
  // instead of returning early and leaving an earlier timer active.
  timers.length = 0;
  osClipboard = 'X-before-C';
  await files.insert('c.md', cx);
  assert.equal(timers.length, 1);
  osClipboard = '@/home/alice/proj/a.md ';
  await files.insert('a.md', cx);
  assert.equal(sharedState.get('clipboard.restore'), null);
  timers[0].fn(cx);
  assert.equal(osClipboard, '@/home/alice/proj/a.md ');
  await statusMod.close(cx);
});

await test('my-files Enter, GitHub @, and Issues @ pass cx to pasteInto and restore clipboard', async () => {
  sharedState.set('files.agents', { s1: 'term-1' });
  const { state, cx } = makeClipboardCx('prior');
  const files = new filesMod.default();
  files.root = '/home/alice/proj';
  await files.insert('README.md', cx);
  assert.equal(state.clipboard, '@/home/alice/proj/README.md ');
  state.timers.at(-1).fn(cx);
  assert.equal(state.clipboard, 'prior');

  const gh = new githubMod.GitHub();
  await gh.toAgent('PR #1 Fix https://github.com/o/r/pull/1', cx);
  assert.equal(state.clipboard, 'PR #1 Fix https://github.com/o/r/pull/1 ');
  state.timers.at(-1).fn(cx);
  assert.equal(state.clipboard, 'prior');

  const iss = new issuesMod.Issues();
  await iss.toAgent({ number: 7, title: 'Bug', url: 'https://github.com/o/r/issues/7' }, cx);
  assert.equal(state.clipboard, 'Issue #7 Bug https://github.com/o/r/issues/7 ');
  state.timers.at(-1).fn(cx);
  assert.equal(state.clipboard, 'prior');
});

await test('FileMenu copy-path uses cx clipboard and Trash dialog omits macOS on Linux', async () => {
  execs.length = 0;
  const { state, cx } = makeClipboardCx('');
  activeProps = { overlay: 'menu-ov', target: { path: '/home/alice/proj/a.md', dir: false, on: null, space: 's1' } };
  const menu = new dialogsMod.FileMenu();
  menu.init({}, cx);
  menu.choose('copy-path', cx);
  assert.equal(state.clipboard, '/home/alice/proj/a.md');
  assert.equal(execs.length, 0);

  for (const [langCode, expected, forbidden] of [
    ['ru', /в корзину\./, /macOS/],
    ['en', /to the Trash\./, /macOS/],
  ]) {
    activeLang = langCode;
    sharedState.set('ui.lang', langCode);
    renderedTexts.length = 0;
    activeProps = { overlay: 'dlg-ov', target: { action: 'trash', path: '/home/alice/proj/a.md', dir: false, on: null, space: 's1' } };
    const dlg = new dialogsMod.FileDialog();
    dlg.init({}, cx);
    dlg.render(cx);
    assert.ok(renderedTexts.some((t) => expected.test(t) && !forbidden.test(t)), `Linux ${langCode} trash text missing`);
  }

  // macOS keeps its existing wording.
  platform = 'macos';
  activeLang = 'en';
  sharedState.set('ui.lang', 'en');
  renderedTexts.length = 0;
  activeProps = { overlay: 'dlg-ov', target: { action: 'trash', path: '/Users/alice/a.md', dir: false, on: null, space: 's1' } };
  const macDlg = new dialogsMod.FileDialog();
  macDlg.init({}, cx);
  macDlg.render(cx);
  assert.ok(renderedTexts.some((t) => /macOS Trash/.test(t)));
  platform = 'linux';
});

await test('openExternal uses cx.open_url for https:// on Linux and system.py for local/app targets', async () => {
  execs.length = 0;
  const { state, cx } = makeClipboardCx('');
  await api.openExternal('https://github.com/org/repo/pull/12', cx);
  assert.deepEqual(state.openedUrls, ['https://github.com/org/repo/pull/12']);
  assert.equal(execs.length, 0);

  const gh = new githubMod.GitHub();
  gh.open('https://github.com/org/repo/issues/9', cx);
  assert.equal(state.openedUrls.at(-1), 'https://github.com/org/repo/issues/9');

  const iss = new issuesMod.Issues();
  iss.open('https://github.com/org/repo/issues/10', cx);
  assert.equal(state.openedUrls.at(-1), 'https://github.com/org/repo/issues/10');
  assert.equal(execs.length, 0);

  await api.openExternal('/home/alice/proj/README.md', cx);
  await api.openExternal('vscode://file/home/alice/proj/README.md', cx);
  assert.equal(execs.length, 2);
  assert.equal(JSON.parse(execs[0].args[1]).action, 'open');
  assert.equal(JSON.parse(execs[1].args[1]).target, 'vscode://file/home/alice/proj/README.md');
});

await test('Find and FileTab shorten Linux home via home() and remote /home/<u>', () => {
  currentHome = '/home/alice';
  const { cx } = makeClipboardCx('');

  const find = new findMod.default();
  find.init({}, cx);
  find.root = '/home/alice/proj';
  find.on = null;
  renderedTexts.length = 0;
  find.render(cx);
  assert.ok(renderedTexts.includes('~/proj'));

  // Other user's home locally is not shortened to ~, while custom HOME is.
  find.root = '/home/other/proj';
  renderedTexts.length = 0;
  find.render(cx);
  assert.ok(renderedTexts.includes('/home/other/proj'));

  currentHome = '/var/home/alice';
  find.root = '/var/home/alice/work';
  renderedTexts.length = 0;
  find.render(cx);
  assert.ok(renderedTexts.includes('~/work'));

  // Remote Linux machine still shortens /home/<u>.
  find.on = 'vps';
  find.root = '/home/deploy/app';
  renderedTexts.length = 0;
  find.render(cx);
  assert.ok(renderedTexts.includes('vps:~/app'));

  // FileTab toolbar directory label.
  currentHome = '/home/alice';
  const ft = new fileTabMod.default();
  ft.h = cx.focus_handle();
  ft.file = '/home/alice/proj/notes.md';
  ft.on = null;
  ft.ext = 'md';
  ft.editable = true;
  ft.dirty = () => false;
  ft.syncDocument = () => {};
  ft.watchDisk = () => {};
  ft.refreshEditorStyle = () => {};
  renderedTexts.length = 0;
  ft.render(cx);
  assert.ok(renderedTexts.includes('~/proj'));

  ft.file = '/home/deploy/app/notes.md';
  ft.on = 'vps';
  renderedTexts.length = 0;
  ft.render(cx);
  assert.ok(renderedTexts.includes('vps:~/app'));
});

await test('A45: files.agents is written only by the single status owner and render never calls setShared or cx.notify', async () => {
  const savedFocus = focus;
  const savedProps = activeProps;
  const savedSpaces = spacesList;
  const savedPanes = panesList;
  const savedAgents = sharedState.get('files.agents');
  const savedRoots = sharedState.get('files.workspace-roots');
  const savedColors = sharedState.get('space.colors');
  let inRender = false;
  const agentWrites = [];
  const makeTestCx = () => {
    const timers = [];
    const tasks = [];
    let track = false;
    const c = {
      timers,
      set track(v) { track = v; },
      async flush() { while (tasks.length) await Promise.all(tasks.splice(0)); },
      read_from_clipboard: () => '',
      write_to_clipboard: () => {},
      open_url: () => {},
      focus_handle: () => ({ focus() {} }),
      notify() { if (inRender) throw Error('cx.notify called during render'); },
      stop_propagation() {},
      spawn(fn) { const p = fn(c); if (track) tasks.push(p); return p; },
      timer: {
        every: (ms, fn) => { const e = { ms, fn }; timers.push(e); return { cancel() {} }; },
        after: () => ({ cancel() {} }),
      },
    };
    return c;
  };
  let status1, status2, paneView, brandView, filesView;
  const cx1 = makeTestCx(), cx2 = makeTestCx(), cxOther = makeTestCx();
  try {
    sharedState.delete('files.agents');
    sharedState.delete('files.workspace-roots');
    sharedState.delete('space.colors');
    spacesList = [{ id: 'sA', name: 'a', folder: '/home/alice/a', machine: null, active: true, tabs: [{ id: 'tA', name: 'A' }] }];
    panesList = [{ pane: 'pA', tab: 'tA', terminal: 'term-A', cwd: '/home/alice/a' }];
    focus = { space: 'sA', tab: 'tA', pane: 'pA', terminal: 'term-A', cwd: '/home/alice/a' };

    activeProps = { role: 'status' };
    status1 = new prodsovetMod.default();
    status1.init({}, cx1);
    status2 = new prodsovetMod.default();
    status2.init({}, cx2);

    activeProps = { pane: 'pA', terminal: 'term-A' };
    paneView = new prodsovetMod.default();
    paneView.init({}, cxOther);

    activeProps = { role: 'brand' };
    brandView = new prodsovetMod.default();
    brandView.init({}, cxOther);

    activeProps = {};
    filesView = new filesMod.default();
    filesView.init({}, cxOther);

    onSetShared = (k) => {
      if (inRender) throw Error(`setShared(${k}) called during render`);
      if (k === 'files.agents') agentWrites.push(k);
    };

    // Change focus to term-B: non-status views and second status copy must NOT write files.agents.
    focus = { space: 'sA', tab: 'tA', pane: 'pA', terminal: 'term-B', cwd: '/home/alice/a' };
    inRender = true;
    paneView.render(cxOther);
    brandView.render(cxOther);
    status2.render(cx2);
    filesView.render(cxOther);
    inRender = false;
    await Promise.resolve();
    assert.equal(sharedState.get('files.agents')?.sA, 'term-A');
    assert.equal(agentWrites.length, 0);

    // Owner status1 renders without calling setShared synchronously; microtask publishes once.
    cx1.track = true;
    inRender = true;
    status1.render(cx1);
    inRender = false;
    assert.equal(sharedState.get('files.agents')?.sA, 'term-A');
    assert.equal(agentWrites.length, 0);
    await cx1.flush();
    cx1.track = false;
    assert.equal(sharedState.get('files.agents')?.sA, 'term-B');
    assert.equal(agentWrites.length, 1);

    // Second status2 timer does not overwrite while status1 owns it; closing status1 transfers ownership.
    focus = { space: 'sA', tab: 'tA', pane: 'pA', terminal: 'term-C', cwd: '/home/alice/a' };
    const status2Timer = cx2.timers.find((t) => t.ms === 1000);
    assert.ok(status2Timer);
    status2Timer.fn(cx2);
    assert.equal(sharedState.get('files.agents')?.sA, 'term-B');

    await status1.close(cx1);
    status1 = null;
    status2Timer.fn(cx2);
    assert.equal(sharedState.get('files.agents')?.sA, 'term-C');
    assert.equal(agentWrites.length, 2);
  } finally {
    onSetShared = null;
    if (status1) await status1.close(cx1);
    if (status2) await status2.close(cx2);
    if (paneView) await paneView.close(cxOther);
    if (brandView) await brandView.close(cxOther);
    filesView?.close?.();
    focus = savedFocus;
    activeProps = savedProps;
    spacesList = savedSpaces;
    panesList = savedPanes;
    if (savedAgents === undefined) sharedState.delete('files.agents'); else sharedState.set('files.agents', savedAgents);
    if (savedRoots === undefined) sharedState.delete('files.workspace-roots'); else sharedState.set('files.workspace-roots', savedRoots);
    if (savedColors === undefined) sharedState.delete('space.colors'); else sharedState.set('space.colors', savedColors);
  }
});

console.log(`${n} Wayland/Linux tests passed`);
