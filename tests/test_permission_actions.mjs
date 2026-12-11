import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const P = await import(path.join(root, 'mods/prodsovet/prompt-preview.js'));
const plain = (x) => JSON.parse(JSON.stringify(x));

let n = 0;
async function test(name, fn) {
  await fn();
  console.log(`ok ${++n} - ${name}`);
}

// ── Pure classifyPermissionPrompt tests ──

await test('classifies Claude Code boxed permission prompt (one-time Yes and explicit No)', () => {
  const screen = [
    '╭──────────────────────────────────────────────────────╮',
    '│ Bash command                                         │',
    '│   git status                                         │',
    '│ Do you want to proceed?                              │',
    '│ ❯ 1. Yes                                             │',
    "│   2. Yes, and don't ask again for git status         │",
    '│   3. No                                              │',
    '╰──────────────────────────────────────────────────────╯',
    'Esc to cancel · Tab to amend',
  ].join('\n');

  const cls = P.classifyPermissionPrompt(screen);
  assert.equal(cls.kind, 'permission');
  assert.deepEqual(plain(cls.yesKeys), ['1']);
  assert.deepEqual(plain(cls.noKeys), ['3']);
  assert.ok(cls.signature.length > 0);
});

await test('classifies Claude Code dashed-section permission prompts with 2 and 3 options', () => {
  const twoOpts = [
    '╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌',
    'Bash command',
    '  npm test -- tests/test_waiting.mjs',
    'Do you want to proceed?',
    '❯ 1. Yes',
    '  2. No',
    '╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌',
  ].join('\n');

  const cls2 = P.classifyPermissionPrompt(twoOpts);
  assert.equal(cls2.kind, 'permission');
  assert.deepEqual(plain(cls2.yesKeys), ['1']);
  assert.deepEqual(plain(cls2.noKeys), ['2']);

  const threeOpts = [
    '╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌',
    'Edit file',
    '  src/app.js',
    'Do you want to make this edit to app.js?',
    '❯ 1. Yes',
    '  2. Yes, allow all edits during this session (shift+tab)',
    '  3. No',
    '╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌',
  ].join('\n');

  const cls3 = P.classifyPermissionPrompt(threeOpts);
  assert.equal(cls3.kind, 'permission');
  assert.deepEqual(plain(cls3.yesKeys), ['1']);
  assert.deepEqual(plain(cls3.noKeys), ['3']);
});

await test('classifies Agy 4-option and 2-option permission prompts without always/session options', () => {
  const agy4 = [
    'Run this command?',
    '  python3 -I -B verify.py',
    '❯ 1. Allow once',
    '  2. Allow for this session',
    '  3. Always allow',
    '  4. Deny',
    'Enter to select · Esc to cancel',
  ].join('\n');
  const cls4 = P.classifyPermissionPrompt(agy4);
  assert.equal(cls4.kind, 'permission');
  assert.deepEqual(plain(cls4.yesKeys), ['1']);
  assert.deepEqual(plain(cls4.noKeys), ['4']);

  const agy2 = [
    'Allow creation of this file?',
    '  /work/app/new-file.js',
    '1. Allow once',
    '2. Deny',
  ].join('\n');
  const cls2 = P.classifyPermissionPrompt(agy2);
  assert.equal(cls2.kind, 'permission');
  assert.deepEqual(plain(cls2.yesKeys), ['1']);
  assert.deepEqual(plain(cls2.noKeys), ['2']);
});

await test('classifies Hermes numbered/keyed approval and [y/N] prompts, rejects unkeyed brackets', () => {
  const hermesNumbered = [
    '⚠ Approval required for tool terminal',
    '  ls -la',
    '1. Allow once',
    '2. Allow always',
    '3. Deny',
  ].join('\n');
  const clsNum = P.classifyPermissionPrompt(hermesNumbered);
  assert.equal(clsNum.kind, 'permission');
  assert.deepEqual(plain(clsNum.yesKeys), ['1']);
  assert.deepEqual(plain(clsNum.noKeys), ['3']);

  const hermesBracketKeyed = [
    '⚠ Approval required for tool terminal',
    '  ls -la',
    '[1. Allow once] [2. Allow always] [3. Deny]',
  ].join('\n');
  const clsBr = P.classifyPermissionPrompt(hermesBracketKeyed);
  assert.equal(clsBr.kind, 'permission');
  assert.deepEqual(plain(clsBr.yesKeys), ['1']);
  assert.deepEqual(plain(clsBr.noKeys), ['3']);

  const hermesUnkeyed = [
    '⚠ Approval required for tool terminal',
    '  ls -la',
    '[Allow once] [Allow always] [Deny]',
  ].join('\n');
  assert.notEqual(P.classifyPermissionPrompt(hermesUnkeyed).kind, 'permission');

  const hermesYN = [
    'Execute shell command: rm build/tmp.log',
    'Proceed? [y/N]',
  ].join('\n');
  const clsYN = P.classifyPermissionPrompt(hermesYN);
  assert.equal(clsYN.kind, 'permission');
  assert.deepEqual(plain(clsYN.yesKeys), ['y', 'enter']);
  assert.deepEqual(plain(clsYN.noKeys), ['n', 'enter']);
});

await test('rejects free questions, AskUserQuestion, Type something, and always-only menus', () => {
  const askUser = [
    'Which database driver should we use for tests?',
    '❯ 1. sqlite3 (Recommended)',
    '  2. better-sqlite3',
    '  3. Type something.',
    'Enter to select · ↑/↓ to navigate · Esc to cancel',
  ].join('\n');
  assert.equal(P.classifyPermissionPrompt(askUser).kind, 'question');

  const numberedYesNoQuestion = [
    'Should I keep backwards-compatibility aliases?',
    '1. Yes',
    '2. No',
    '3. Type something.',
  ].join('\n');
  assert.notEqual(P.classifyPermissionPrompt(numberedYesNoQuestion).kind, 'permission');

  const alwaysOnly = [
    'Allow running git push?',
    '1. Allow for this session',
    '2. Always allow',
    '3. Deny',
  ].join('\n');
  assert.notEqual(P.classifyPermissionPrompt(alwaysOnly).kind, 'permission');

  const ambiguousChoice = [
    'Select deployment target:',
    '1. Staging',
    '2. Production',
  ].join('\n');
  assert.notEqual(P.classifyPermissionPrompt(ambiguousChoice).kind, 'permission');

  const narrationBeforeQuestion = [
    'Earlier assistant narration: Do you want to proceed? 1. Yes 2. No',
    'Which branch should I inspect?',
    '1. main',
    '2. release',
  ].join('\n');
  assert.notEqual(P.classifyPermissionPrompt(narrationBeforeQuestion).kind, 'permission');
});

// ── Host-mocked Agents + PermissionActions UI tests ──

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'herdr-perm-actions-'));
const state = new Map([['layout', 'PA-Advanced'], ['ui.lang', 'ru']]);
const storage = new Map();
const writeCalls = [];
const runCalls = [];
const notifyCalls = [];
const hcCalls = [];
let nowMs = 10000;
let sidebarWidth = 280;
let sp = [{ id: 's1', name: 'app', active: true, folder: '/work/app', machine: null, tabs: [{ id: 'tab1', index: 1, name: '1', named: false, active: true }, { id: 'tab2', index: 2, name: '2', named: false, active: false }] }];
let ps = [{ pane: 'p1', terminal: 'a1', tab: 'tab1', title: 'Claude', program: { key: 'claude', name: 'Claude Code', agent: true }, cwd: '/work/app', focused: false }];
let ag = [];
let ts = [];
let rowsByAddr = new Map();
let hcHandler = async () => ({ code: 1, stdout: '', stderr: 'no mock' });
let rowsCalls = 0;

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
        else if (key === 'content') node.attrs.content = args[0];
        else if (String(key).startsWith('on_')) {
          node.events[key] = args.at(-1);
          if (key === 'on_mouse_down' || key === 'on_mouse_up') node.events[`${key}_${args[0]}`] = args.at(-1);
        } else node.attrs[key] = args.length === 1 ? args[0] : args;
        return proxy;
      };
    },
  });
  return proxy;
}

class MockDate extends Date {
  static now() { return nowMs; }
}

const theme = () => new Proxy({}, { get: () => '#777777' });
const host = {
  spaces: () => sp,
  panes: () => ps,
  terminals: () => ts,
  agents: () => ag.map((a) => ({ ...a })),
  props: () => ({ role: 'agents' }),
  machines: () => [{ name: null, layout: 'ready' }, { name: 'vps', layout: 'ready' }],
  focused: () => ({ space: 's1', tab: 'tab1', pane: 'p1', terminal: 'a1', agent: null }),
  shared: (k) => state.get(k),
  setShared: (k, v) => state.set(k, v),
  home: () => '/home/test',
  appHome: () => temp,
  checking: () => false,
  readTextFile: async () => null,
  writeTextFile: async (p, text) => { writeCalls.push({ p, text }); },
  settings: () => ({ dark: true }),
  window: () => ({ active: true, platform: 'linux' }),
  layout: () => ({ id: 'sidebar', size: { px: sidebarWidth } }),
  setAgentOrder: () => {},
  theme,
  run: (cmd, args) => runCalls.push({ cmd, args }),
  notify: (payload) => notifyCalls.push(payload),
  playSound: () => {},
  openOverlay: () => {},
  closeOverlay: () => {},
  knownAgents: async () => [],
  pickFolder: async () => null,
  keys: () => [],
  exec: async () => ({ code: 1, stdout: '', stderr: '' }),
  hc: async (args) => {
    hcCalls.push([...args]);
    return hcHandler(args);
  },
  terminalRows: (addr, from, count) => {
    rowsCalls++;
    const allRows = rowsByAddr.get(addr);
    if (!allRows) return null;
    return { total: allRows.length, rows: allRows.slice(from, from + count) };
  },
};

const ctx = vm.createContext({
  console, Date: MockDate, JSON, Object, Array, String, Number, Set, Map, Error, Boolean, Math, Promise, Infinity,
  localStorage: {
    getItem: (k) => storage.get(k) ?? null,
    setItem: (k, v) => storage.set(k, v),
    removeItem: (k) => storage.delete(k),
  },
});
const cache = new Map();
const loading = new Map();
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
  InputState: { new: () => ({ on() {}, focus() {}, value: () => '' }) },
  Input: { new: () => element('input') },
});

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

const agentsMod = await load(path.join(root, 'mods/prodsovet/agents.js'));
await agentsMod.evaluate();
const { Agents } = agentsMod.namespace;

const pendingTasks = [];
function makeCx(stateRef = { notifies: 0 }) {
  const cx = {
    timer: {
      every: () => {},
      after: () => ({ cancel() {} }),
    },
    spawn: (fn) => {
      let cancelled = false;
      const acx = {
        sleep: () => new Promise(() => {}),
        notify: () => { stateRef.notifies++; },
      };
      const task = Promise.resolve().then(async () => {
        if (!cancelled) await fn(acx);
      });
      pendingTasks.push(task);
      return { cancel: () => { cancelled = true; } };
    },
    notify: () => { stateRef.notifies++; },
    stop_propagation: () => {},
  };
  return cx;
}

async function flushTasks() {
  while (pendingTasks.length > 0) {
    const batch = pendingTasks.splice(0, pendingTasks.length);
    await Promise.all(batch);
  }
}

function findById(node, id) {
  if (!node || typeof node !== 'object') return null;
  if (node.attrs?.id === id) return node;
  for (const child of node._children ?? []) {
    const found = findById(child, id);
    if (found) return found;
  }
  return null;
}

function makeRows(lines) {
  return lines.map((line) => ({ cells: Array.from(line).map((ch) => ({ text: ch })) }));
}

function resetFixture({ agentsList, terminalsList, rowsMap, hcFn, lang = 'ru', width = 280 }) {
  state.set('ui.lang', lang);
  state.set('agents.sort', 'grouped');
  sidebarWidth = width;
  ag = agentsList;
  ts = terminalsList;
  rowsByAddr = rowsMap;
  hcHandler = hcFn ?? (async () => ({ code: 1, stdout: '', stderr: 'unexpected hc' }));
  rowsCalls = 0;
  hcCalls.length = 0;
  runCalls.length = 0;
  notifyCalls.length = 0;
  writeCalls.length = 0;
  storage.clear();
}

const claudeScreen = [
  '╭─────────────────────────╮',
  '│ Bash command            │',
  '│   ls -la                │',
  '│ Do you want to proceed? │',
  '│ ❯ 1. Yes                │',
  "│   2. Yes, don't ask     │",
  '│   3. No                 │',
  '╰─────────────────────────╯',
];

const agyScreen = [
  'Run this command?',
  '  npm test',
  '❯ 1. Allow once',
  '  2. Allow for this session',
  '  3. Always allow',
  '  4. Deny',
];

const questionScreen = [
  'Which driver should we use?',
  '❯ 1. sqlite3',
  '  2. better-sqlite3',
  '  3. Type something.',
];

try {
  await test('renders Yes/No buttons in RU/EN only after background classification, never in sync render() or on subRow/collapsed', async () => {
    resetFixture({
      agentsList: [
        { address: 'a1', pane: 'p1', space: 's1', space_name: 'app', tab: 'tab1', tab_index: 1, tab_name: '1', status: 'blocked', since: 5000, program: { key: 'claude', name: 'Claude Code', agent: true }, title: 'Claude', seq: 1, pinned: false, focused: false },
        { address: 'q1', pane: 'p2', space: 's1', space_name: 'app', tab: 'tab2', tab_index: 2, tab_name: '2', status: 'blocked', since: 6000, program: { key: 'claude', name: 'Claude Code', agent: true }, title: 'Ask', seq: 2, pinned: false, focused: false },
      ],
      terminalsList: [
        { address: 'a1', state: 'live', status: 'blocked', status_ms: 5000 },
        { address: 'q1', state: 'live', status: 'blocked', status_ms: 6000 },
        { address: 'sub1', parent: 'a1', state: 'live', status: 'blocked', status_ms: 7000, program: { key: 'claude', name: 'Claude Code', agent: true } },
      ],
      rowsMap: new Map([
        ['a1', makeRows(claudeScreen)],
        ['q1', makeRows(questionScreen)],
        ['sub1', makeRows(claudeScreen)],
      ]),
    });

    const cx = makeCx();
    const view = new Agents();
    view.init(null, cx);

    // Sync render must NOT read screens immediately.
    const tree1 = view.render(cx);
    assert.equal(rowsCalls, 0);
    assert.equal(findById(tree1, 'perm-yes-a1'), null);
    assert.equal(findById(tree1, 'perm-no-a1'), null);

    // After background classification finishes: permission prompt gets Yes/No, free question & subRow do NOT.
    await flushTasks();
    assert.ok(rowsCalls > 0);
    const tree2 = view.render(cx);
    const yesRu = findById(tree2, 'perm-yes-a1');
    const noRu = findById(tree2, 'perm-no-a1');
    assert.ok(yesRu);
    assert.ok(noRu);
    assert.equal(yesRu._children[0], 'Да');
    assert.equal(noRu._children[0], 'Нет');
    assert.equal(yesRu.attrs.tooltip, 'Разрешить один раз');
    assert.equal(findById(tree2, 'perm-yes-q1'), null);
    assert.equal(findById(tree2, 'perm-yes-sub1'), null);
    assert.equal(findById(tree2, 'needs-sub-sub1') !== null, true);

    // EN labels & tooltip.
    state.set('ui.lang', 'en');
    const treeEn = view.render(cx);
    const yesEn = findById(treeEn, 'perm-yes-a1');
    const noEn = findById(treeEn, 'perm-no-a1');
    assert.equal(yesEn._children[0], 'Yes');
    assert.equal(noEn._children[0], 'No');
    assert.equal(yesEn.attrs.tooltip, 'Allow once');

    // Collapsed rail hides Yes/No buttons and triggers no new screen reads when new blocked card appears.
    sidebarWidth = 100;
    const prevRowsCalls = rowsCalls;
    ag = [
      ...ag,
      { address: 'a3', pane: 'p3', space: 's1', space_name: 'app', tab: 'tab1', tab_index: 1, tab_name: '1', status: 'blocked', since: 9000, program: { key: 'claude', name: 'Claude Code', agent: true }, title: 'New', seq: 3, pinned: false, focused: false },
    ];
    ts = [...ts, { address: 'a3', state: 'live', status: 'blocked', status_ms: 9000 }];
    rowsByAddr.set('a3', makeRows(claudeScreen));
    const collapsedTree = view.render(cx);
    await flushTasks();
    assert.equal(rowsCalls, prevRowsCalls);
    assert.equal(findById(collapsedTree, 'perm-yes-a1'), null);

    // Zero writes to disk or prompt/permission entries in localStorage.
    assert.equal(writeCalls.length, 0);
    for (const [k, v] of storage.entries()) {
      assert.doesNotMatch(`${k}:${v}`, /perm|ls -la|Bash command|Allow|Yes/i);
    }
    await view.close(cx);
  });

  await test('isolates button events from card focus/drag, re-verifies screen, and sends one-time keys locally & remotely', async () => {
    const sent = [];
    resetFixture({
      agentsList: [
        { address: 'vps/t7', pane: 'p1', space: 's1', space_name: 'app', tab: 'tab1', tab_index: 1, tab_name: '1', status: 'blocked', since: 5000, program: { key: 'agy', name: 'Agy', agent: true }, title: 'Remote', seq: 1, pinned: false, focused: false },
      ],
      terminalsList: [
        { address: 'vps/t7', state: 'live', status: 'blocked', status_ms: 5000 },
      ],
      rowsMap: new Map(),
      hcFn: async (args) => {
        if (args[0] === 'read' && args[1] === 'vps/t7') {
          return { code: 0, stdout: JSON.stringify({ complete: true, text: agyScreen.join('\n') }), stderr: '' };
        }
        if (args[0] === 'keys') {
          sent.push(args);
          return { code: 0, stdout: '', stderr: '' };
        }
        return { code: 1, stdout: '', stderr: 'unexpected' };
      },
    });

    const cx = makeCx();
    const view = new Agents();
    let dragEnded = 0;
    view.dragEnd = () => { dragEnded++; };
    view.init(null, cx);
    view.render(cx);
    await flushTasks();

    const tree = view.render(cx);
    const noBtn = findById(tree, 'perm-no-vps/t7');
    assert.ok(noBtn);

    let stopped = 0;
    const clickCx = { ...cx, stop_propagation: () => { stopped++; } };
    noBtn.events.on_mouse_down_left(null, clickCx);
    noBtn.events.on_mouse_up_left(null, clickCx);
    noBtn.events.on_click(null, clickCx);
    await flushTasks();

    assert.equal(stopped, 3);
    assert.equal(dragEnded, 3);
    assert.equal(runCalls.length, 0);
    assert.deepEqual(plain(sent), [['keys', 'vps/t7', '4']]);
    // Cache invalidated after sending keys so stale buttons disappear until reclassified.
    assert.equal(view.permActions.getAction('vps/t7', 5000), null);
    assert.equal(writeCalls.length, 0);
    for (const [k, v] of storage.entries()) {
      assert.doesNotMatch(`${k}:${v}`, /perm|npm test|Allow|Deny/i);
    }
    await view.close(cx);
  });

  await test('aborts send when screen signature changed before click, and guards double-clicks in flight', async () => {
    const sent = [];
    let resolveKeys;
    const keysGate = new Promise((r) => { resolveKeys = r; });

    resetFixture({
      agentsList: [
        { address: 'a1', pane: 'p1', space: 's1', space_name: 'app', tab: 'tab1', tab_index: 1, tab_name: '1', status: 'blocked', since: 5000, program: { key: 'claude', name: 'Claude Code', agent: true }, title: 'Claude', seq: 1, pinned: false, focused: false },
      ],
      terminalsList: [
        { address: 'a1', state: 'live', status: 'blocked', status_ms: 5000 },
      ],
      rowsMap: new Map([['a1', makeRows(claudeScreen)]]),
      hcFn: async (args) => {
        if (args[0] === 'keys') {
          sent.push(args);
          await keysGate;
          return { code: 0, stdout: '', stderr: '' };
        }
        return { code: 1, stdout: '', stderr: 'unexpected' };
      },
    });

    const cx = makeCx();
    const view = new Agents();
    view.init(null, cx);
    view.render(cx);
    await flushTasks();

    // 1. Prompt changes behind user's back -> re-read mismatch aborts send + notifies user.
    rowsByAddr.set('a1', makeRows(questionScreen));
    const tree1 = view.render(cx);
    const yes1 = findById(tree1, 'perm-yes-a1');
    assert.ok(yes1);
    yes1.events.on_click(null, cx);
    await flushTasks();
    assert.equal(sent.length, 0);
    assert.equal(notifyCalls.length, 1);

    // 2. Changing since invalidates cached classification and schedules fresh background read.
    const oldSince = view.permActions.getAction('a1', 5000);
    assert.equal(oldSince, null);
    rowsByAddr.set('a1', makeRows(agyScreen));
    ag = [{ ...ag[0], since: 6000 }];
    ts = [{ ...ts[0], status_ms: 6000 }];
    view.render(cx);
    await flushTasks();

    // 3. Double-click in-flight lock sends keys once.
    const tree2 = view.render(cx);
    const yes2 = findById(tree2, 'perm-yes-a1');
    assert.ok(yes2);
    yes2.events.on_click(null, cx);
    await Promise.resolve();
    const treeDuring = view.render(cx);
    const yesDuring = findById(treeDuring, 'perm-yes-a1');
    assert.equal(yesDuring.attrs.opacity, 0.5);
    yesDuring.events.on_click(null, cx);

    resolveKeys();
    await flushTasks();
    assert.deepEqual(plain(sent), [['keys', 'a1', '1']]);

    // 4. Terminal becoming closed/working between render and click aborts key send + notifies.
    ag = [{ ...ag[0], since: 7000 }];
    ts = [{ ...ts[0], status_ms: 7000 }];
    view.render(cx);
    await flushTasks();
    const tree3 = view.render(cx);
    const yes3 = findById(tree3, 'perm-yes-a1');
    assert.ok(yes3);
    ts = [{ ...ts[0], status: 'working' }];
    yes3.events.on_click(null, cx);
    await flushTasks();
    assert.deepEqual(plain(sent), [['keys', 'a1', '1']]);
    assert.equal(notifyCalls.length, 2);
    await view.close(cx);
  });
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
