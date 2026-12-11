import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const W = await import(path.join(root, 'mods/prodsovet/waiting.js'));

let n = 0;
async function test(name, fn) {
  await fn();
  console.log(`ok ${++n} - ${name}`);
}

// ── Pure waiting.js tests ──

await test('sorts oldest-waiting first by since, puts null at end, then sorts by name and address', () => {
  const agents = [
    { address: 't3', status: 'blocked', since: null, pane_name: 'Zebra' },
    { address: 't2', status: 'blocked', since: 2000, pane_name: 'Beta' },
    { address: 't1', status: 'blocked', since: 1000, pane_name: 'Gamma' },
    { address: 't5', status: 'blocked', since: null, title: 'alpha' },
    { address: 't4', status: 'blocked', since: null, pane_name: 'Alpha' },
    { address: 't6', status: 'working', since: 500, pane_name: 'Busy' },
  ];
  const got = W.waitingAgents(agents, []);
  assert.deepEqual(got.map((x) => x.address), ['t1', 't2', 't4', 't5', 't3']);
});

await test('falls back to terminal status_ms and custom title resolver', () => {
  const agents = [
    { address: 't1', status: 'blocked', since: null, program: { name: 'Claude Code' } },
    { address: 't2', status: 'blocked', since: null, program: { name: 'Antigravity' } },
  ];
  const terminals = [
    { address: 't1', state: 'live', status_ms: 5000 },
    { address: 't2', state: 'live', status_ms: 3000 },
  ];
  const got = W.waitingAgents(agents, terminals, [], (item) => (item.address === 't2' ? 'Fix login' : ''));
  assert.deepEqual(got.map((x) => [x.address, x.since, x.name]), [
    ['t2', 3000, 'Fix login'],
    ['t1', 5000, 'Claude Code'],
  ]);
});

await test('includes live pane-less descendant sub-agents (blocked and error) without duplicating kept ones', () => {
  const agents = [
    { address: 'p1', pane: 'pane-1', status: 'working', since: 100, pane_name: 'Parent' },
    { address: 'kept', pane: 'pane-2', status: 'blocked', since: 200, pane_name: 'Kept' },
    { address: 'kept-idle', pane: 'pane-3', status: 'idle', since: 50, pane_name: 'KeptIdle' },
  ];
  const terminals = [
    { address: 'p1', state: 'live', parent: null, status: 'working' },
    { address: 'kept', state: 'live', parent: 'p1', status: 'blocked' },
    // Listed in agents as idle (e.g. settled); raw terminal status must not duplicate or override it.
    { address: 'kept-idle', state: 'live', parent: 'p1', status: 'blocked' },
    // Pane-less direct sub-agent (blocked)
    { address: 'sub1', state: 'live', parent: 'p1', status: 'blocked', name: 'Helper A', status_ms: 150 },
    // Nested 2nd-level pane-less sub-agent (error -> blocked in SESSIONS)
    { address: 'sub2', state: 'live', parent: 'sub1', status: 'error', name: 'Helper B', status_ms: 180 },
    // Dead or non-blocked sub-agents must be excluded
    { address: 'sub-dead', state: 'exited', parent: 'p1', status: 'blocked', name: 'Dead' },
    { address: 'sub-work', state: 'live', parent: 'p1', status: 'working', name: 'Working' },
    // Unrelated external terminal not rooted in Herdr agents/panes must be excluded
    { address: 'ext1', state: 'live', parent: null, status: 'blocked', name: 'External' },
  ];
  const got = W.waitingAgents(agents, terminals);
  assert.deepEqual(got.map((x) => x.address), ['sub1', 'sub2', 'kept']);
});

await test('nextWaiting handles empty list, focus start, lastAddress fallback, wrap-around, and shrinking list', () => {
  assert.equal(W.nextWaiting([], null, null), null);
  const list = [{ address: 'a' }, { address: 'b' }, { address: 'c' }];

  // No focus and no lastAddress -> first item
  assert.equal(W.nextWaiting(list, { terminal: 'other' }, null)?.address, 'a');
  // Focused item is in list -> picks next after focused (overrides lastAddress)
  assert.equal(W.nextWaiting(list, { terminal: 'b' }, 'a')?.address, 'c');
  assert.equal(W.nextWaiting(list, { agent: 'c' }, 'a')?.address, 'a');
  assert.equal(W.nextWaiting(list, { shown: 'a', terminal: 'other' }, null)?.address, 'b');
  // Focused not in list, lastAddress in list -> next after lastAddress
  assert.equal(W.nextWaiting(list, { terminal: 'other' }, 'b')?.address, 'c');
  assert.equal(W.nextWaiting(list, null, 'c')?.address, 'a');
  // List shrank and lastAddress disappeared -> restarts at first remaining item
  assert.equal(W.nextWaiting([{ address: 'b' }, { address: 'c' }], { terminal: 'a' }, 'a')?.address, 'b');
  // Single item -> stays on that item
  assert.equal(W.nextWaiting([{ address: 'only' }], { terminal: 'only' }, 'only')?.address, 'only');
});

// ── Status UI integration tests (mocked herdr host) ──

const plain = (x) => JSON.parse(JSON.stringify(x));
const state = new Map([['layout', 'PA-Advanced'], ['ui.lang', 'ru']]);
const storage = new Map();
const runCalls = [];
let sp = [{ id: 's1', active: true, machine: null, branch: 'local', tabs: [] }];
let ps = [];
let ts = [];
let ag = [];
let focusNow = null;

function element(type = 'div') {
  const node = { type, _children: [], events: {}, attrs: {} };
  const proxy = new Proxy(node, {
    get(target, key) {
      if (key in target) return target[key];
      if (key === 'then') return undefined;
      return (...args) => {
        if (key === 'when') {
          if (args[0]) args[1](proxy);
        } else if (key === 'child') node._children.push(args[0]);
        else if (key === 'children') node._children.push(...args[0]);
        else if (String(key).startsWith('on_')) {
          node.events[key] = args.at(-1);
          if (key === 'on_mouse_down') node.events[`${key}_${args[0]}`] = args.at(-1);
        } else node.attrs[key] = args.length === 1 ? args[0] : args;
        return proxy;
      };
    },
  });
  return proxy;
}

const theme = () => new Proxy({}, { get: () => '#777777' });
const host = {
  agents: () => ag.map((a) => ({ ...a })),
  panes: () => ps,
  props: () => ({ role: 'status' }),
  run: (name, args) => runCalls.push({ name, args }),
  theme,
  home: () => '/home/test',
  layout: () => ({ id: 'root', children: [] }),
  window: () => ({ active: true, platform: 'linux' }),
  shared: (k) => state.get(k),
  setShared: (k, v) => state.set(k, v),
  spaces: () => sp,
  keys: () => [],
  focused: () => focusNow,
  exec: async () => ({ code: 1, stdout: '', stderr: '' }),
  hc: async () => ({ code: 1, stdout: '', stderr: '' }),
  appHome: () => root,
  checking: () => true,
  machines: () => [{ name: null, layout: 'ready' }],
  knownAgents: async () => [],
  pickFolder: async () => null,
  readTextFile: async () => null,
  writeTextFile: async () => null,
  watchFolder: () => Object.assign(new Promise(() => {}), { cancel() {} }),
  setAgentOrder: () => {},
  closeOverlay: () => {},
  settings: () => ({ dark: true }),
  terminals: () => ts,
  nextCommand: () => new Promise(() => {}),
  openOverlay: () => {},
  notify: () => {},
  playSound: () => {},
};

const ctx = vm.createContext({
  console, Date, JSON, Object, String, Number, Array, Set, Map, Error, Boolean, Math, Infinity, Promise,
  localStorage: {
    getItem: (k) => storage.get(k) ?? null,
    setItem: (k, v) => storage.set(k, v),
    removeItem: (k) => storage.delete(k),
  },
});
const cache = new Map();
function synth(name, exports) {
  const m = new vm.SyntheticModule(Object.keys(exports), function () {
    for (const [k, v] of Object.entries(exports)) this.setExport(k, v);
  }, { context: ctx, identifier: name });
  cache.set(name, m);
}
synth('herdr', host);
synth('gpui-kit', {
  View: class {},
  div: () => element(),
  svg: (p) => element('svg').path(p),
  image: (p) => element('image').path(p),
});
synth('gpui-base', {
  v_flex: () => element('v'),
  h_flex: () => element('h'),
  Popup: {
    new: (id, trigger) => {
      const el = element('popup').id(id);
      if (trigger) el.child(trigger);
      return el;
    },
  },
  ScrollHandle: { new: () => ({ scroll_to_item() {} }) },
  Scrollbar: { new: () => element('scrollbar') },
  v_virtual_list: () => element('vlist'),
  InputState: { new: () => ({ on() {}, focus() {}, value: () => '' }) },
  Input: { new: () => element('input') },
  TextareaState: { new: () => ({ on() {}, focus() {}, value: () => '' }) },
  Textarea: { new: () => element('textarea') },
});

const loading = new Map();
async function load(name) {
  if (cache.has(name)) return cache.get(name);
  if (loading.has(name)) return loading.get(name);
  const p = (async () => {
    const m = new vm.SourceTextModule(fs.readFileSync(name, 'utf8'), { context: ctx, identifier: name });
    await m.link((s, ref) => load(s.startsWith('.') ? path.resolve(path.dirname(ref.identifier), s) : s));
    cache.set(name, m);
    return m;
  })();
  loading.set(name, p);
  return p;
}

const mainMod = await load(path.join(root, 'mods/prodsovet/main.js'));
await mainMod.evaluate();
const ProdSovet = mainMod.namespace.default;

function findById(node, id) {
  if (!node || typeof node !== 'object') return null;
  if (node.attrs?.id === id) return node;
  for (const ch of node._children ?? []) {
    const hit = findById(ch, id);
    if (hit) return hit;
  }
  return null;
}

const dummyCx = {
  notify() {},
  stop_propagation() {},
  timer: { every() {}, after() {} },
  focus_handle: () => ({ focus() {} }),
  spawn() {},
};

await test('Status hides waiting badge when none blocked and counts pane-less sub-agent in badge and cycle', () => {
  const view = new ProdSovet();
  view.init({}, dummyCx);

  ag = [{ address: 't1', pane: 'p1', space: 's1', status: 'working', since: 100 }];
  ts = [{ address: 't1', state: 'live', status: 'working' }];
  assert.equal(findById(view.render(dummyCx), 'status-waiting'), null);

  // Add a blocked pane-less sub-agent + a remote blocked agent waiting earlier
  ag = [
    { address: 't1', pane: 'p1', space: 's1', status: 'working', since: 100 },
    { address: 'vps/t9', pane: 'vps/p9', space: 'vps/s2', status: 'blocked', since: 300, pane_name: 'Remote' },
  ];
  ts = [
    { address: 't1', state: 'live', status: 'working' },
    { address: 'sub1', state: 'live', parent: 't1', status: 'blocked', name: 'Helper', status_ms: 200 },
    { address: 'vps/t9', state: 'live', status: 'blocked' },
  ];

  const tree = view.render(dummyCx);
  const badge = findById(tree, 'status-waiting');
  assert.ok(badge, 'status-waiting element must be rendered');
  assert.equal(badge._children[0], '! ЖДУТ 2');
  assert.equal(badge.attrs.tooltip, 'Перейти к ждущей сессии');
  assert.ok('cursor_pointer' in badge.attrs);

  // mouse_down stops propagation
  let stopped = false;
  badge.events.on_mouse_down_left({}, { stop_propagation() { stopped = true; } });
  assert.equal(stopped, true);

  // Click 1 -> oldest waiting (sub1 at since=200)
  runCalls.length = 0;
  focusNow = { space: 's1', tab: 'tab1', pane: 'p1', terminal: 't1', agent: null };
  badge.events.on_click({}, dummyCx);
  assert.deepEqual(plain(runCalls), [{ name: 'agent.focus', args: { terminal: 'sub1' } }]);

  // Simulate focus moved to sub1; Click 2 -> next waiting (vps/t9 at since=300)
  focusNow = { space: 's1', tab: 'tab1', pane: null, terminal: 'sub1', agent: 'sub1' };
  badge.events.on_click({}, dummyCx);
  assert.deepEqual(plain(runCalls.at(-1)), { name: 'agent.focus', args: { terminal: 'vps/t9' } });

  // Simulate focus moved to vps/t9; Click 3 wraps around -> sub1
  focusNow = { space: 'vps/s2', tab: 'vps/tab1', pane: 'vps/p9', terminal: 'vps/t9', agent: null };
  badge.events.on_click({}, dummyCx);
  assert.deepEqual(plain(runCalls.at(-1)), { name: 'agent.focus', args: { terminal: 'sub1' } });

  // List changes between clicks: focused agent (vps/t9) answers, focus moves to t1, new agent t2 becomes blocked
  ag = [
    { address: 't1', pane: 'p1', space: 's1', status: 'working', since: 100 },
    { address: 't2', pane: 'p2', space: 's1', status: 'blocked', since: 400, pane_name: 'Second' },
  ];
  ts = [
    { address: 't1', state: 'live', status: 'working' },
    { address: 'sub1', state: 'live', parent: 't1', status: 'blocked', name: 'Helper', status_ms: 200 },
    { address: 't2', state: 'live', status: 'blocked' },
  ];
  focusNow = { space: 's1', tab: 'tab1', pane: 'p1', terminal: 't1', agent: null };
  const tree2 = view.render(dummyCx);
  const badge2 = findById(tree2, 'status-waiting');
  assert.equal(badge2._children[0], '! ЖДУТ 2');
  // lastWaitingAddr was 'sub1' -> next after 'sub1' is 't2'
  badge2.events.on_click({}, dummyCx);
  assert.deepEqual(plain(runCalls.at(-1)), { name: 'agent.focus', args: { terminal: 't2' } });

  // List becomes empty between render and click -> safe no-op
  const countBefore = runCalls.length;
  ag = [{ address: 't1', pane: 'p1', space: 's1', status: 'working', since: 400 }];
  ts = [{ address: 't1', state: 'live', status: 'working' }];
  badge.events.on_click({}, dummyCx);
  assert.equal(runCalls.length, countBefore);
});

await test('Status switches tooltip to English when ui.lang is en', () => {
  state.set('ui.lang', 'en');
  const view = new ProdSovet();
  view.init({}, dummyCx);
  ag = [{ address: 't1', pane: 'p1', space: 's1', status: 'blocked', since: 100 }];
  ts = [{ address: 't1', state: 'live', status: 'blocked' }];
  const badge = findById(view.render(dummyCx), 'status-waiting');
  assert.ok(badge);
  assert.equal(badge._children[0], '! WAITING 1');
  assert.equal(badge.attrs.tooltip, 'Go to waiting session');
});
