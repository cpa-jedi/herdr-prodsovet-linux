import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const plain = (x) => JSON.parse(JSON.stringify(x));
const root = fileURLToPath(new URL('..', import.meta.url));
let passed = 0;

async function test(name, fn) {
  await fn();
  console.log(`ok ${++passed} - ${name}`);
}

// Create proxy properly so self-returns work across chaining.
function makeEl(tag = 'div') {
  const target = { tag, attrs: {}, _children: [], events: {} };
  const proxy = new Proxy(target, {
    get(t, prop) {
      if (prop in t) return t[prop];
      if (prop === 'child') return (c) => { if (c != null) t._children.push(c); return proxy; };
      if (prop === 'children') return (cs) => { for (const c of cs ?? []) if (c != null) t._children.push(c); return proxy; };
      if (prop === 'when') return (cond, fn) => (cond ? fn(proxy) : proxy);
      if (prop.startsWith('on_')) {
        return (...args) => {
          const fn = args.find((a) => typeof a === 'function');
          const key = args.length > 1 && typeof args[0] === 'string' ? `${prop}_${args[0]}` : prop;
          if (fn) t.events[key] = fn;
          return proxy;
        };
      }
      return (...args) => {
        t.attrs[prop] = args.length <= 1 ? (args[0] ?? true) : args;
        return proxy;
      };
    },
  });
  return proxy;
}

function findById(node, id) {
  if (!node || typeof node !== 'object') return null;
  if (node.attrs?.id === id) return node;
  for (const ch of node._children ?? []) {
    const hit = findById(ch, id);
    if (hit) return hit;
  }
  return null;
}

function collectText(node, out = []) {
  if (typeof node === 'string') { out.push(node); return out; }
  if (!node || typeof node !== 'object') return out;
  for (const ch of node._children ?? []) collectText(ch, out);
  return out;
}

function findLayoutNode(node, id) {
  if (!node || typeof node !== 'object') return null;
  if (node.id === id) return node;
  for (const ch of node.children ?? []) {
    const hit = findLayoutNode(ch, id);
    if (hit) return hit;
  }
  return null;
}

// 1. Verify layout JSONs & appearance_profiles sizes directly
await test('PA-Advanced and PA-Light keep standalone #limits visible when #panel is hidden and use 12-13px fonts', () => {
  for (const name of ['PA-Advanced.json', 'PA-Light.json']) {
    const tree = JSON.parse(fs.readFileSync(path.join(root, 'layouts', name), 'utf8'));
    const panel = findLayoutNode(tree, 'panel');
    const limits = findLayoutNode(tree, 'limits');
    assert.ok(panel, `${name}: panel exists`);
    assert.ok(limits, `${name}: limits exists`);
    assert.equal(limits.content?.props?.role, 'limits');
    assert.equal(findLayoutNode(panel, 'limits'), null, `${name}: limits must not live inside #panel`);
  }
  const profiles = JSON.parse(fs.readFileSync(path.join(root, 'appearance_profiles.json'), 'utf8')).profiles;
  for (const pName of ['PA-Light', 'PA-Advanced']) {
    const t = profiles[pName].text.limits;
    assert.ok(t.title >= 12 && t.title <= 13, `${pName}: title ${t.title}`);
    assert.ok(t.body >= 12 && t.body <= 13, `${pName}: body ${t.body}`);
    assert.ok(t.meta >= 12 && t.meta <= 13, `${pName}: meta ${t.meta}`);
  }
});

// 2. Host VM harness for limits-config, limits-service, LimitsView, and Status
const files = new Map();
const execCalls = [];
const runCalls = [];
const sharedState = new Map([['layout', 'PA-Advanced'], ['ui.lang', 'ru']]);
const storage = new Map();
let checkingMode = false;
let themeOverride = null;
let settingsOverride = null;
let propsNow = { role: 'limits' };
let pythonHandler = async () => ({ code: 0, stdout: '{}', stderr: '' });
let hcHandler = async () => ({ code: 1, stdout: '', stderr: '' });
let readFileHandler = async (p) => (files.has(p) ? files.get(p) : null);
let writeFileHandler = async (p, text) => { files.set(p, text); };
let layoutTree = JSON.parse(fs.readFileSync(path.join(root, 'layouts/PA-Advanced.json'), 'utf8'));
const timerCallbacks = [];

const host = {
  agents: () => [{ address: 't1', pane: 'p1', space: 's1', status: 'working', since: 100 }],
  panes: () => [{ pane: 'p1', terminal: 't1', tab: 'tab1', focused: true }],
  props: () => propsNow,
  run: (name, args) => {
    runCalls.push({ name, args });
    if (name === 'layout.resize') {
      const n = findLayoutNode(layoutTree, args.id);
      if (n && n.size) n.size.px = args.px;
    }
    if (name === 'layout.hide') {
      const n = findLayoutNode(layoutTree, args.id);
      if (n) n.hidden = true;
    }
    if (name === 'layout.show') {
      const n = findLayoutNode(layoutTree, args.id);
      if (n) n.hidden = false;
    }
    return null;
  },
  theme: () => ({
    foreground: '#fff', muted: '#aaa', dim: '#666', background: '#050705', chrome: '#030403',
    border: '#222', input: '#333', hover: '#111', selected: '#141414', popover: '#0a0a0a',
    raised: '#141414', accent: '#39ff14', working: '#39ff14', blocked: '#ff3b2f', done: '#00ffc3',
    ...themeOverride,
  }),
  home: () => '/home/tester',
  layout: () => layoutTree,
  window: () => ({ platform: 'linux', zoom: 1, titlebar: 'none', fullscreen: false }),
  shared: (k) => sharedState.get(k),
  setShared: (k, v) => sharedState.set(k, v),
  spaces: () => [{ id: 's1', active: true, machine: null, branch: 'main', folder: '/tmp/repo', tabs: [{ id: 'tab1', active: true }] }],
  keys: () => [],
  focused: () => ({ space: 's1', tab: 'tab1', pane: 'p1', terminal: 't1' }),
  exec: async (cmd, args) => {
    execCalls.push({ cmd, args });
    if (['py', 'python', 'python3'].includes(cmd)) return await pythonHandler(args);
    return { code: 0, stdout: '', stderr: '' };
  },
  readTextFile: async (p) => await readFileHandler(p),
  writeTextFile: async (p, text) => await writeFileHandler(p, text),
  hc: async (...args) => await hcHandler(...args),
  machines: () => [{ name: null, layout: 'ready' }],
  knownAgents: async () => [],
  pickFolder: async () => null,
  watchFolder: () => Object.assign(new Promise(() => {}), { cancel() {} }),
  setAgentOrder: () => {},
  notify: () => {},
  playSound: () => {},
  appHome: () => '/tmp/fake-herdr-home',
  checking: () => checkingMode,
  closeOverlay: () => {},
  settings: () => ({ dark: true, ...settingsOverride }),
  terminals: () => [{ address: 't1', state: 'live', status: 'working' }],
  nextCommand: () => new Promise(() => {}),
  openOverlay: () => {},
};

const ctx = vm.createContext({
  console, Date, JSON, Object, String, Number, Array, Set, Map, Error, Boolean, Math, Infinity, Promise, RegExp,
  setTimeout, clearTimeout,
  localStorage: {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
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
  div: () => makeEl('div'),
  svg: (p) => makeEl('svg').path(p),
  image: (p) => makeEl('image').path(p),
});
synth('gpui-base', {
  v_flex: () => makeEl('v'),
  h_flex: () => makeEl('h'),
  Popup: { new: (id, tr) => makeEl('popup').id(id).child(tr) },
  ScrollHandle: { new: () => ({ scroll_to_item() {} }) },
  Scrollbar: { new: () => makeEl('scrollbar') },
  v_virtual_list: () => makeEl('vlist'),
  InputState: { new: () => ({ on() {}, focus() {}, value: () => '' }) },
  Input: { new: () => makeEl('input') },
  TextareaState: { new: () => ({ on() {}, focus() {}, value: () => '' }) },
  Textarea: { new: () => makeEl('textarea') },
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

const cfgMod = await load(path.join(root, 'mods/prodsovet/limits-config.js'));
await cfgMod.evaluate();
const cfg = cfgMod.namespace;

const svcMod = await load(path.join(root, 'mods/prodsovet/limits-service.js'));
await svcMod.evaluate();
const { limitsService, codexWarnLevel, formatTokensShort, expandHomePath, findCodexTerminal, inspectCodexTerminal, GUARD_SEND_TIMEOUT_MS } = svcMod.namespace;

const uiMod = await load(path.join(root, 'mods/prodsovet/limits-ui.js'));
await uiMod.evaluate();
const { resetIn, toResetSec, formatLimitPercent, formatCodexHeavyTooltip, CODEX_WARN_ICON_SIZE } = uiMod.namespace;

const fsMod = await load(path.join(root, 'mods/prodsovet/filesystem.js'));
await fsMod.evaluate();
const { alpha } = fsMod.namespace;

const mainMod = await load(path.join(root, 'mods/prodsovet/main.js'));
await mainMod.evaluate();
const ProdSovet = mainMod.namespace.default;

const dummyCx = {
  notify() {},
  stop_propagation() {},
  timer: {
    every(ms, fn) { timerCallbacks.push({ ms, fn }); },
    after() {},
  },
  focus_handle: () => ({ focus() {} }),
  spawn(fn) { return Promise.resolve().then(() => fn(dummyCx)); },
};

await test('limits-config parses defaults, custom order/names, disabled providers, and skips unknown types safely', () => {
  assert.equal(cfg.AGENT_LABELS.antigravity, 'Agy');
  const def = cfg.parseLimitsPanelConfig(null);
  assert.equal(def.status, 'missing');
  assert.deepEqual(plain(def.config.agents), ['claude', 'codex', 'antigravity']);
  assert.deepEqual(plain(def.config.providers.map((p) => p.type)), ['closerouter', 'hermes-local']);

  const corrupt = cfg.parseLimitsPanelConfig('{broken');
  assert.equal(corrupt.status, 'corrupt');
  assert.equal(corrupt.config.providers.length, 2);

  const custom = cfg.parseLimitsPanelConfig(JSON.stringify({
    version: 1,
    agents: ['codex', 'claude'],
    providers: [
      { id: 'future', type: 'future-provider', name: 'Future', enabled: true },
      { id: 'hermes', type: 'hermes-local', name: 'Hermes Local', enabled: true, path: '~/.hermes/state.db' },
      { id: 'cr', type: 'closerouter', name: 'CR Disabled', enabled: false },
    ],
  }));
  assert.equal(custom.status, 'ok');
  assert.deepEqual(plain(custom.config.agents), ['codex', 'claude']);
  assert.deepEqual(plain(custom.config.providers.map((p) => p.id)), ['hermes', 'cr']);
  assert.deepEqual(plain(cfg.enabledProviders(custom.config).map((p) => [p.id, p.name])), [['hermes', 'Hermes Local']]);
});

await test('LimitsService auto-creates limits-panel.json if missing and deduplicates polling within 180s', async () => {
  files.clear();
  execCalls.length = 0;
  let pyCount = 0;
  pythonHandler = async () => {
    pyCount++;
    return {
      code: 0,
      stdout: JSON.stringify({
        at: Math.floor(Date.now() / 1000),
        claude: { '5h': { used: 22, resets: Math.floor(Date.now() / 1000) + 3600 }, '7d': { used: 41, resets: Math.floor(Date.now() / 1000) + 86400 } },
        codex: { '5h': { used: 10, resets: Math.floor(Date.now() / 1000) + 1800 } },
        providers: {
          cr: { balance: 14.5, D: { cost: 0.42, prompt_tokens: 12000, completion_tokens: 1800, cache_read_tokens: 4000, cache_creation_tokens: 0, requests: 5 }, '7D': { cost: 2.1, prompt_tokens: 0, completion_tokens: 0, cache_read_tokens: 0, cache_creation_tokens: 0, requests: 20 }, '30D': { cost: 9.8, prompt_tokens: 0, completion_tokens: 0, cache_read_tokens: 0, cache_creation_tokens: 0, requests: 90 } },
          hermes: { source: 'local', D: { cost: 0.12, prompt_tokens: 5400, completion_tokens: 900, cache_read_tokens: 300, cache_creation_tokens: 100, requests: 4 }, '7D': { cost: 1.5, prompt_tokens: 0, completion_tokens: 0, cache_read_tokens: 0, cache_creation_tokens: 0, requests: 12 }, '30D': { cost: 6.4, prompt_tokens: 0, completion_tokens: 0, cache_read_tokens: 0, cache_creation_tokens: 0, requests: 40 } },
        },
      }),
      stderr: '',
    };
  };

  const view1 = new ProdSovet();
  view1.init({}, dummyCx);
  await new Promise((r) => setTimeout(r, 20));
  // Mount a second instance immediately: must reuse cache & NOT spawn limits.py twice!
  const view2 = new ProdSovet();
  view2.init({}, dummyCx);
  await limitsService.refresh(dummyCx);
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(pyCount, 1, 'limits.py must run only once per 180s interval');
  const createdCfg = files.get('/tmp/fake-herdr-home/data/prodsovet/limits-panel.json');
  assert.ok(createdCfg, 'limits-panel.json must be auto-created under appHome');
  assert.deepEqual(plain(JSON.parse(createdCfg).providers.map((p) => p.type)), ['closerouter', 'hermes-local']);
  assert.ok(sharedState.get('prodsovet.limits.v1')?.claude);
});

await test('LimitsView renders agent table, configured providers, reset tooltip, and collapses cleanly', () => {
  propsNow = { role: 'limits' };
  const view = new ProdSovet();
  view.init({}, dummyCx);

  // Hiding #panel leaves #limits visible in layout
  host.run('layout.hide', { id: 'panel' });
  assert.equal(findLayoutNode(layoutTree, 'panel').hidden, true);
  assert.notEqual(findLayoutNode(layoutTree, 'limits').hidden, true);

  const tree = view.render(dummyCx);
  assert.ok(findById(tree, 'limits-panel'));
  assert.ok(findById(tree, 'limits-agents-table'));
  assert.ok(findById(tree, 'limits-agent-claude'));
  assert.ok(findById(tree, 'limits-agent-codex'));
  assert.equal(findById(tree, 'limits-agent-antigravity'), null, 'disabled/absent agent is not shown');

  const claude5h = findById(tree, 'limits-cell-claude-5h');
  assert.ok(claude5h.attrs.tooltip.includes('↻'));
  const claude5hText = collectText(claude5h);
  assert.equal(claude5hText[0], '22%');
  assert.ok(claude5hText.some((s) => s.startsWith('↻')), 'reset time is shown in cell');
  const rstNode = findById(tree, 'limits-rst-claude-5h');
  assert.equal(rstNode.attrs.text_color, host.theme().dim);
  assert.equal(rstNode.attrs.text_size, 13);

  const cr = findById(tree, 'limits-provider-cr');
  const crText = collectText(cr).join(' ');
  assert.ok(crText.includes('CloseRouter'));
  assert.ok(crText.includes('$14.50'));
  assert.ok(crText.includes('$0.42'));

  const hermes = findById(tree, 'limits-provider-hermes');
  const hermesText = collectText(hermes).join(' ');
  assert.ok(hermesText.includes('Hermes'));
  assert.ok(hermesText.includes('in 5k'));

  // Collapse toggle
  runCalls.length = 0;
  findById(tree, 'limits-toggle').events.on_click({}, dummyCx);
  assert.equal(sharedState.get('prodsovet.limitsCollapsed'), true);
  assert.equal(storage.get('limitsCollapsed'), 'true');
  assert.equal(runCalls.at(-1).name, 'layout.resize');
  assert.equal(runCalls.at(-1).args.px, 30);

  const collapsedTree = view.render(dummyCx);
  assert.equal(findById(collapsedTree, 'limits-agents-table'), null);
  assert.equal(findById(collapsedTree, 'limits-providers'), null);

  // Expand back
  findById(collapsedTree, 'limits-toggle').events.on_click({}, dummyCx);
  assert.equal(sharedState.get('prodsovet.limitsCollapsed'), false);
  assert.ok(findById(view.render(dummyCx), 'limits-agents-table'));
});

await test('LimitsView renders Agy label, flexible bar via on_size_change, content-sized percent/reset columns, and dim – without resets', () => {
  propsNow = { role: 'limits' };
  const prevData = limitsService.data;
  const prevShared = sharedState.get('prodsovet.limits.v1');
  try {
    const nextSnapshot = {
      at: Math.floor(Date.now() / 1000),
      claude: {
        '5h': { used: 85, resets: Math.floor(Date.now() / 1000) + 3 * 3600 + 60 },
        '7d': { used: 40 },
      },
      antigravity: {
        '5h': { used: 20, resets: Math.floor(Date.now() / 1000) + 2 * 3600 + 60 },
      },
    };
    limitsService.data = nextSnapshot;
    sharedState.set('prodsovet.limits.v1', nextSnapshot);
    const view = new ProdSovet();
    view.init({}, dummyCx);
    const tree = view.render(dummyCx);

    const agyRow = findById(tree, 'limits-agent-antigravity');
    assert.deepEqual(collectText(agyRow._children[0]), ['Agy']);
    assert.ok(findById(tree, 'limits-cell-antigravity-5h').attrs.tooltip.startsWith('Agy 5Ч: 20%'));

    // Equal 5H and 7D column layout and content-measured name/header alignment (no hardcoded 48px)
    const table = findById(tree, 'limits-agents-table');
    assert.equal(table.attrs.w_full, true);
    const headerRow = table._children[0];
    assert.equal(headerRow.attrs.w_full, true);
    assert.equal(headerRow._children[0].attrs.min_w, undefined, 'header name slot has no hardcoded width before measurement');
    assert.equal(agyRow._children[0].attrs.min_w, undefined, 'row name slot has no hardcoded width before measurement');
    assert.equal(findById(tree, 'limits-name-header').attrs.truncate, undefined);
    assert.equal(findById(tree, 'limits-name-antigravity').attrs.truncate, undefined);
    assert.equal(findById(tree, 'limits-name-antigravity').attrs.whitespace_nowrap, true);
    const headerCols = headerRow._children[1];
    assert.equal(headerCols.attrs.flex_1, true);
    assert.equal(headerCols.attrs.min_w, 0);
    assert.equal(headerCols._children[0].attrs.flex_1, true);
    assert.equal(headerCols._children[0].attrs.flex_shrink, 1);
    assert.equal(headerCols._children[1].attrs.flex_1, true);
    assert.equal(headerCols._children[1].attrs.flex_shrink, 1);
    assert.equal(agyRow.attrs.w_full, true);
    const rowCols = agyRow._children[1];
    assert.equal(rowCols.attrs.flex_1, true);
    assert.equal(rowCols._children[0].attrs.flex_1, true);
    assert.equal(rowCols._children[0].attrs.flex_shrink, 1);
    assert.equal(rowCols._children[1].attrs.flex_1, true);
    assert.equal(rowCols._children[1].attrs.flex_shrink, 1);

    // Measure header & agent names: header and all rows adopt the global max min_w
    findById(tree, 'limits-name-header').events.on_size_change({ width: 49, height: 18 }, dummyCx);
    findById(tree, 'limits-name-claude').events.on_size_change({ width: 55.6, height: 18 }, dummyCx);
    findById(tree, 'limits-name-antigravity').events.on_size_change({ width: 28, height: 18 }, dummyCx);
    const nameAlignedTree = view.render(dummyCx);
    assert.equal(findById(nameAlignedTree, 'limits-agents-table')._children[0]._children[0].attrs.min_w, 56);
    assert.equal(findById(nameAlignedTree, 'limits-agent-claude')._children[0].attrs.min_w, 56);
    assert.equal(findById(nameAlignedTree, 'limits-agent-antigravity')._children[0].attrs.min_w, 56);

    const withReset = findById(tree, 'limits-cell-claude-5h');
    assert.deepEqual(collectText(withReset), ['85%', '↻3Ч']);
    assert.equal(withReset._children.length, 2);
    const rightGroup = withReset._children[1];
    assert.equal(rightGroup.attrs.flex_none, true);
    assert.equal(rightGroup._children.length, 2);
    const pctSlot = rightGroup._children[0];
    const rstSlot = rightGroup._children[1];
    assert.equal(pctSlot.attrs.flex_none, true);
    assert.equal(pctSlot.attrs.justify_end, true);
    assert.equal(pctSlot.attrs.min_w, undefined, 'no hardcoded min_w before on_size_change measurement');
    assert.equal(rstSlot.attrs.flex_none, true);
    assert.equal(rstSlot.attrs.justify_start, true);
    assert.equal(rstSlot.attrs.min_w, undefined, 'no hardcoded min_w before on_size_change measurement');
    const pctLabel = findById(tree, 'limits-pct-claude-5h');
    const rstLabel = findById(tree, 'limits-rst-claude-5h');
    assert.equal(pctLabel.attrs.w, undefined);
    assert.equal(pctLabel.attrs.min_w, undefined);
    assert.equal(pctLabel.attrs.whitespace_nowrap, true);
    assert.equal(rstLabel.attrs.w, undefined);
    assert.equal(rstLabel.attrs.min_w, undefined);
    assert.equal(rstLabel.attrs.whitespace_nowrap, true);
    assert.equal(rstLabel.attrs.text_color, host.theme().dim);
    assert.equal(rstLabel.attrs.text_size, 13);
    assert.ok(withReset.attrs.tooltip.includes('85% ↻3Ч'));

    const bar = findById(tree, 'limits-bar-claude-5h');
    assert.equal(bar.attrs.flex_1, true);
    assert.equal(bar.attrs.flex_shrink, 1);
    assert.equal(bar.attrs.min_w, 4);
    assert.equal(bar.attrs.w, undefined, 'bar must flex instead of using fixed width');
    assert.equal(bar._children[0].attrs.w, Math.round(4 * 0.85));

    let notifyCount = 0;
    const notifyCx = { ...dummyCx, notify: () => { notifyCount++; } };
    bar.events.on_size_change({ width: 100, height: 5 }, notifyCx);
    bar.events.on_size_change({ width: 100, height: 5 }, notifyCx);
    assert.equal(notifyCount, 1, 'notify fires only when measured bar width changes');

    const resizedTree = view.render(dummyCx);
    const resizedBar = findById(resizedTree, 'limits-bar-claude-5h');
    assert.equal(resizedBar._children[0].attrs.w, 85, 'fill scales proportionally to measured width');
    assert.ok(resizedBar._children[1].attrs.left > 16, 'plan tick scales proportionally to measured width');

    const withoutReset = findById(resizedTree, 'limits-cell-claude-7d');
    assert.deepEqual(collectText(withoutReset), ['40%', '–']);
    assert.equal(withoutReset._children[1]._children.length, 2, 'reset column reserves space with dim – when resets is missing');
    assert.equal(findById(resizedTree, 'limits-rst-claude-7d').attrs.text_color, host.theme().dim);
    assert.equal(withoutReset.attrs.tooltip, 'Claude 7Д: 40%');
  } finally {
    limitsService.data = prevData;
    sharedState.set('prodsovet.limits.v1', prevShared);
  }
});

await test('LimitsView handles expired resets (0% without plan tick or time), missing window (-), ms timestamps, and ru/en weekdays', () => {
  propsNow = { role: 'limits' };
  const prevData = limitsService.data;
  const prevShared = sharedState.get('prodsovet.limits.v1');
  const prevLang = sharedState.get('ui.lang');
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    const futureMs = (nowSec + 3 * 3600 + 60) * 1000;
    const pastMs = (nowSec - 600) * 1000;
    assert.equal(toResetSec(futureMs), nowSec + 3 * 3600 + 60);
    assert.equal(toResetSec(nowSec), nowSec);

    sharedState.set('ui.lang', 'ru');
    assert.equal(resetIn(futureMs), '↻3Ч');
    const twoDaysLater = nowSec + 2 * 86400 + 3600;
    const ruDays = ['ВС', 'ПН', 'ВТ', 'СР', 'ЧТ', 'ПТ', 'СБ'];
    assert.equal(resetIn(twoDaysLater), `↻${ruDays[new Date(twoDaysLater * 1000).getDay()]}`);

    sharedState.set('ui.lang', 'en');
    assert.equal(resetIn(futureMs), '↻3H');
    const enDays = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
    assert.equal(resetIn(twoDaysLater), `↻${enDays[new Date(twoDaysLater * 1000).getDay()]}`);
    assert.equal(resetIn(pastMs), '');

    const snapshot = {
      at: nowSec,
      claude: {
        '7d': { used: 12, resets: futureMs },
      },
      codex: {
        '5h': { used: 56, resets: nowSec - 120 },
        '7d': { used: 10, resets: pastMs },
      },
    };
    limitsService.data = snapshot;
    sharedState.set('prodsovet.limits.v1', snapshot);
    const view = new ProdSovet();
    view.init({}, dummyCx);
    const tree = view.render(dummyCx);

    // Missing 5h window renders '–' in both percent and reset columns while keeping the flex bar and column widths
    const claude5h = findById(tree, 'limits-cell-claude-5h');
    assert.deepEqual(collectText(claude5h), ['–', '–']);
    assert.equal(claude5h._children[0].attrs.id, 'limits-bar-claude-5h');
    assert.equal(claude5h._children[0].attrs.flex_1, true);
    assert.equal(claude5h._children[0]._children.length, 0);
    assert.equal(findById(tree, 'limits-pct-claude-5h').attrs.text_color, host.theme().dim);
    assert.equal(findById(tree, 'limits-rst-claude-5h').attrs.text_color, host.theme().dim);

    // Future ms timestamp renders normal percentage & reset countdown
    const claude7d = findById(tree, 'limits-cell-claude-7d');
    assert.deepEqual(collectText(claude7d), ['12%', '↻3H']);

    // Expired resets (both sec and ms) clear stale % -> 0%, show dim '–' in reset column, and omit plan tick & fill bar
    for (const id of ['limits-cell-codex-5h', 'limits-cell-codex-7d']) {
      const cell = findById(tree, id);
      const suffix = id.replace('limits-cell-', '');
      assert.deepEqual(collectText(cell), ['0%', '–']);
      assert.equal(cell._children[1]._children.length, 2);
      assert.equal(findById(tree, `limits-rst-${suffix}`).attrs.text_color, host.theme().dim);
      assert.equal(cell.attrs.tooltip.includes('↻'), false);
      const bar = cell._children[0];
      assert.equal(bar._children.length, 0, `${id}: expired window has no fill sliver and no plan tick at the end`);
    }
  } finally {
    limitsService.data = prevData;
    sharedState.set('prodsovet.limits.v1', prevShared);
    sharedState.set('ui.lang', prevLang);
  }
});

await test('LimitsView measures name/percent/reset columns via on_size_change, hides reset on narrow panels instead of clipping text, and grows only bars on stretch', () => {
  propsNow = { role: 'limits' };
  const prevData = limitsService.data;
  const prevShared = sharedState.get('prodsovet.limits.v1');
  const prevLang = sharedState.get('ui.lang');
  try {
    sharedState.set('ui.lang', 'en');
    const nowSec = Math.floor(Date.now() / 1000);
    const snapshot = {
      at: nowSec,
      claude: {
        '5h': { used: 100, resets: nowSec + 59 * 60 - 10 },
        '7d': { used: 0 },
      },
      codex: {
        '5h': { resets: nowSec + 2 * 3600 + 60 },
      },
      antigravity: { error: 'unavailable' },
    };
    limitsService.data = snapshot;
    sharedState.set('prodsovet.limits.v1', snapshot);
    const view = new ProdSovet();
    view.init({}, dummyCx);
    const initialTree = view.render(dummyCx);

    const cellKeys = ['claude-5h', 'claude-7d', 'codex-5h', 'codex-7d', 'antigravity-5h', 'antigravity-7d'];
    const cells = [
      ['limits-cell-claude-5h', ['100%', '↻59M']],
      ['limits-cell-claude-7d', ['0%', '–']],
      ['limits-cell-codex-5h', ['–', '↻2H']],
      ['limits-cell-codex-7d', ['–', '–']],
      ['limits-cell-antigravity-5h', ['–', '–']],
      ['limits-cell-antigravity-7d', ['–', '–']],
    ];
    for (const [id, text] of cells) {
      const cell = findById(initialTree, id);
      assert.deepEqual(collectText(cell), text);
      assert.equal(cell._children[0].attrs.flex_1, true, `${id}: bar occupies remaining flex_1 width`);
    }
    const agy5h = findById(initialTree, 'limits-cell-antigravity-5h');
    assert.equal(agy5h.attrs.tooltip, 'Agy: unavailable');
    assert.equal(findById(initialTree, 'limits-pct-antigravity-5h').attrs.text_color, host.theme().dim);
    assert.equal(findById(initialTree, 'limits-rst-antigravity-5h').attrs.text_color, host.theme().dim);

    // Measure header + agent names + pct + rst across all rows and both 5H/7D columns (e.g. 16px DejaVu Sans dimensions)
    const measuredNames = { header: 49.0, claude: 55.6, codex: 51.0, antigravity: 31.0 };
    const measuredPct = {
      'claude-5h': 45.8, // '100%' -> ceil = 46
      'claude-7d': 25.0, // '0%'
      'codex-5h': 8.0,   // '–'
      'codex-7d': 8.0,
      'antigravity-5h': 8.0,
      'antigravity-7d': 8.0,
    };
    const measuredRst = {
      'claude-5h': 47.6, // '↻59M' -> ceil = 48
      'claude-7d': 8.0,  // '–'
      'codex-5h': 43.0,  // '↻2H'
      'codex-7d': 8.0,
      'antigravity-5h': 8.0,
      'antigravity-7d': 8.0,
    };
    let notifyCalls = 0;
    const notifyCx = { ...dummyCx, notify: () => { notifyCalls++; } };
    findById(initialTree, 'limits-name-header').events.on_size_change({ width: measuredNames.header, height: 18 }, notifyCx);
    for (const agent of ['claude', 'codex', 'antigravity']) {
      findById(initialTree, `limits-name-${agent}`).events.on_size_change({ width: measuredNames[agent], height: 20 }, notifyCx);
    }
    for (const key of cellKeys) {
      findById(initialTree, `limits-pct-${key}`).events.on_size_change({ width: measuredPct[key], height: 20 }, notifyCx);
      findById(initialTree, `limits-rst-${key}`).events.on_size_change({ width: measuredRst[key], height: 20 }, notifyCx);
    }
    // Re-firing identical measurements must NOT notify again
    const prevCalls = notifyCalls;
    findById(initialTree, 'limits-name-header').events.on_size_change({ width: measuredNames.header, height: 18 }, notifyCx);
    for (const key of cellKeys) {
      findById(initialTree, `limits-pct-${key}`).events.on_size_change({ width: measuredPct[key], height: 20 }, notifyCx);
      findById(initialTree, `limits-rst-${key}`).events.on_size_change({ width: measuredRst[key], height: 20 }, notifyCx);
    }
    assert.equal(notifyCalls, prevCalls, 'identical measured label widths must not trigger redundant notify');

    // Every row and header share global name max (56); every cell shares global pct/rst max (46, 48)
    const alignedTree = view.render(dummyCx);
    assert.equal(findById(alignedTree, 'limits-agents-table')._children[0]._children[0].attrs.min_w, 56);
    for (const agent of ['claude', 'codex', 'antigravity']) {
      assert.equal(findById(alignedTree, `limits-agent-${agent}`)._children[0].attrs.min_w, 56);
      assert.equal(findById(alignedTree, `limits-name-${agent}`).attrs.truncate, undefined);
    }
    for (const key of cellKeys) {
      const cell = findById(alignedTree, `limits-cell-${key}`);
      const right = cell._children[1];
      assert.equal(cell.attrs.overflow_hidden, undefined, `${key}: cell must not clip text`);
      assert.equal(right._children[0].attrs.min_w, 46, `${key}: percent slot shares global max min_w`);
      assert.equal(right._children[0].attrs.justify_end, true, `${key}: percent slot is right-aligned`);
      assert.equal(right._children[1].attrs.min_w, 48, `${key}: reset slot shares global max min_w`);
      assert.equal(findById(alignedTree, `limits-pct-${key}`).attrs.min_w, undefined);
      assert.equal(findById(alignedTree, `limits-rst-${key}`).attrs.min_w, undefined);
    }

    // Narrow panel (280px outer -> 258px tableWidth < required 274px): reset column hides in ALL rows, name & pct remain whole, tooltip keeps reset, bars get equal space
    findById(alignedTree, 'limits-agents-table').events.on_size_change({ width: 258, height: 100 }, notifyCx);
    const narrowTree = view.render(dummyCx);
    for (const key of cellKeys) {
      assert.equal(findById(narrowTree, `limits-rst-${key}`), null, `${key}: reset column hidden when panel is too narrow`);
      const cell = findById(narrowTree, `limits-cell-${key}`);
      assert.equal(cell._children[1]._children.length, 1, `${key}: only percent column remains`);
      assert.equal(cell._children[1]._children[0].attrs.min_w, 46);
    }
    assert.deepEqual(collectText(findById(narrowTree, 'limits-cell-claude-5h')), ['100%']);
    assert.ok(findById(narrowTree, 'limits-cell-claude-5h').attrs.tooltip.includes('100% ↻59M'), 'tooltip retains reset time when reset column hidden');
    assert.deepEqual(collectText(findById(narrowTree, 'limits-cell-codex-5h')), ['–']);
    assert.ok(findById(narrowTree, 'limits-cell-codex-5h').attrs.tooltip.includes('– ↻2H'));
    const narrowRow = findById(narrowTree, 'limits-agent-claude');
    const narrowBarW = (258 - narrowRow._children[0].attrs.min_w - 6 - 6 - 2 * (3 + 46)) / 2;
    assert.equal(narrowBarW, 46, 'narrow row without reset gives equal 46px bars without clipping name or pct');

    // While staying at fixed narrow width 258px, hidden reset labels are still measured via off-flow probes: '↻59М' -> '↻9М' (38px -> 254px <= 258px) restores reset column
    const probes = findById(narrowTree, 'limits-rst-probes');
    assert.ok(probes, 'hidden reset probes render off-flow while reset column is collapsed');
    assert.equal(probes.attrs.absolute, true);
    assert.equal(probes.attrs.invisible, true);
    assert.equal(probes.attrs.opacity, 0);
    sharedState.set('ui.lang', 'ru');
    const shortResetSnapshot = {
      ...snapshot,
      claude: { '5h': { used: 100, resets: nowSec + 9 * 60 - 10 }, '7d': { used: 0 } },
      codex: { '5h': { resets: nowSec + 2 * 3600 + 60 } },
    };
    limitsService.data = shortResetSnapshot;
    sharedState.set('prodsovet.limits.v1', shortResetSnapshot);
    const narrowShortPending = view.render(dummyCx);
    assert.equal(findById(narrowShortPending, 'limits-rst-probe-claude-5h')._children[0], '↻9М');
    assert.equal(findById(narrowShortPending, 'limits-rst-claude-5h'), null);
    // Probe measures shorter '↻9М' (38px) and '↻2Ч' (38px) at the same 258px width
    findById(narrowShortPending, 'limits-rst-probe-claude-5h').events.on_size_change({ width: 38, height: 20 }, notifyCx);
    findById(narrowShortPending, 'limits-rst-probe-codex-5h').events.on_size_change({ width: 38, height: 20 }, notifyCx);
    const narrowRestoredTree = view.render(dummyCx);
    assert.equal(findById(narrowRestoredTree, 'limits-rst-probes'), null, 'probes disappear once reset column returns');
    for (const key of cellKeys) {
      const rstEl = findById(narrowRestoredTree, `limits-rst-${key}`);
      assert.ok(rstEl, `${key}: reset column returns at same 258px width once text fits`);
    }
    assert.deepEqual(collectText(findById(narrowRestoredTree, 'limits-cell-claude-5h')), ['100%', '↻9М']);
    assert.equal(findById(narrowRestoredTree, 'limits-cell-claude-5h')._children[1]._children[1].attrs.min_w, 38);
    sharedState.set('ui.lang', 'en');
    limitsService.data = snapshot;
    sharedState.set('prodsovet.limits.v1', snapshot);
    const restoreLongTree = view.render(dummyCx);
    findById(restoreLongTree, 'limits-rst-claude-5h').events.on_size_change({ width: 47.6, height: 20 }, notifyCx);
    findById(restoreLongTree, 'limits-rst-codex-5h').events.on_size_change({ width: 43.0, height: 20 }, notifyCx);
    const rehiddenTree = view.render(dummyCx);
    assert.equal(findById(rehiddenTree, 'limits-rst-claude-5h'), null);

    // Stretching panel to 300px (>= 274px) restores reset column and keeps all bars equal (17px); 340px grows only bars (37px)
    findById(rehiddenTree, 'limits-agents-table').events.on_size_change({ width: 300, height: 100 }, notifyCx);
    const restoredTree = view.render(dummyCx);
    for (const key of cellKeys) {
      assert.ok(findById(restoredTree, `limits-rst-${key}`), `${key}: reset column restored when table widens`);
    }
    const barW300 = (300 - 56 - 12 - 2 * (3 + 46 + 2 + 48)) / 2;
    assert.equal(barW300, 17);
    findById(restoredTree, 'limits-agents-table').events.on_size_change({ width: 340, height: 100 }, notifyCx);
    const wideTree = view.render(dummyCx);
    assert.equal(findById(wideTree, 'limits-agents-table')._children[0]._children[0].attrs.min_w, 56);
    assert.equal(findById(wideTree, 'limits-cell-codex-7d')._children[1]._children[0].attrs.min_w, 46);
    assert.equal(findById(wideTree, 'limits-cell-codex-7d')._children[1]._children[1].attrs.min_w, 48);
    const barW340 = (340 - 56 - 12 - 2 * (3 + 46 + 2 + 48)) / 2;
    assert.equal(barW340, 37, 'stretching table grows only bars equally across all rows and columns');

    // When '100%' drops to '5%' (narrower) and zoom is 1.5x, column min_w shrinks cleanly and scales by 1/zoom
    settingsOverride = { zoom: 1.5 };
    const shrunkSnapshot = {
      at: nowSec,
      claude: { '5h': { used: 5, resets: nowSec + 2 * 3600 + 60 } },
    };
    limitsService.data = shrunkSnapshot;
    sharedState.set('prodsovet.limits.v1', shrunkSnapshot);
    const beforeShrinkTree = view.render(dummyCx);
    findById(beforeShrinkTree, 'limits-pct-claude-5h').events.on_size_change({ width: 31.5, height: 24 }, notifyCx);
    findById(beforeShrinkTree, 'limits-rst-claude-5h').events.on_size_change({ width: 52.5, height: 24 }, notifyCx);
    findById(beforeShrinkTree, 'limits-pct-claude-7d').events.on_size_change({ width: 12, height: 24 }, notifyCx);
    findById(beforeShrinkTree, 'limits-rst-claude-7d').events.on_size_change({ width: 12, height: 24 }, notifyCx);
    const shrunkTree = view.render(dummyCx);
    assert.equal(findById(shrunkTree, 'limits-cell-claude-5h')._children[1]._children[0].attrs.min_w, 21);
    assert.equal(findById(shrunkTree, 'limits-cell-claude-5h')._children[1]._children[1].attrs.min_w, 35);
    assert.equal(findById(shrunkTree, 'limits-cell-claude-7d')._children[1]._children[0].attrs.min_w, 21);
    assert.equal(findById(shrunkTree, 'limits-cell-claude-7d')._children[1]._children[1].attrs.min_w, 35);

    sharedState.set('ui.lang', 'ru');
    const ruTree = view.render(dummyCx);
    assert.deepEqual(collectText(findById(ruTree, 'limits-cell-claude-5h')), ['5%', '↻2Ч']);
  } finally {
    settingsOverride = null;
    limitsService.data = prevData;
    sharedState.set('prodsovet.limits.v1', prevShared);
    sharedState.set('ui.lang', prevLang);
  }
});

await test('LimitsView keeps expired missing used as –/–, caps long percentages with full tooltip, aligns headers, and clamps shrunk bar', () => {
  propsNow = { role: 'limits' };
  const prevData = limitsService.data;
  const prevShared = sharedState.get('prodsovet.limits.v1');
  const prevLang = sharedState.get('ui.lang');
  const prevLayout = sharedState.get('layout');
  try {
    sharedState.set('ui.lang', 'en');
    sharedState.set('layout', 'PA-Advanced');
    const nowSec = Math.floor(Date.now() / 1000);
    const snapshot = {
      at: nowSec,
      claude: {
        '5h': { resets: nowSec - 60 },
        '7d': { used: 1000, resets: nowSec + 3 * 3600 + 60 },
      },
      codex: {
        '5h': { used: 1e21, resets: nowSec + 20 * 60 },
        '7d': { used: -50, resets: nowSec + 2 * 86400 + 3600 },
      },
    };
    limitsService.data = snapshot;
    sharedState.set('prodsovet.limits.v1', snapshot);

    const view = new ProdSovet();
    view.init({}, dummyCx);
    const tree = view.render(dummyCx);

    // Expired window without `used` keeps ['–', '–'] instead of inventing 0%
    const expiredNoUsed = findById(tree, 'limits-cell-claude-5h');
    assert.deepEqual(collectText(expiredNoUsed), ['–', '–']);
    assert.equal(findById(tree, 'limits-pct-claude-5h').attrs.text_color, host.theme().dim);
    assert.equal(findById(tree, 'limits-rst-claude-5h').attrs.text_color, host.theme().dim);
    assert.equal(expiredNoUsed.attrs.tooltip, 'Claude 5H: –');

    // Long / negative percentages cap displayed text while preserving full value in tooltip
    assert.equal(formatLimitPercent(1000), '999+');
    assert.equal(formatLimitPercent(1e21), '999+');
    assert.equal(formatLimitPercent(-50), '<0%');
    const longCell = findById(tree, 'limits-cell-claude-7d');
    assert.deepEqual(collectText(longCell), ['999+', '↻3H']);
    assert.ok(longCell.attrs.tooltip.includes('1000%'), 'tooltip keeps full percentage');

    const expCell = findById(tree, 'limits-cell-codex-5h');
    assert.deepEqual(collectText(expCell), ['999+', '↻20M']);
    assert.ok(expCell.attrs.tooltip.includes('1e+21%'), 'tooltip keeps exponential percentage');

    const negCell = findById(tree, 'limits-cell-codex-7d');
    assert.equal(collectText(negCell)[0], '<0%');
    assert.ok(negCell.attrs.tooltip.includes('-50%'), 'tooltip keeps negative percentage');

    // Header and row columns stay aligned without hardcoded 48px or overflow clipping; shrunk bar clamps fill and plan tick
    const row = findById(tree, 'limits-agent-claude');
    assert.equal(row.attrs.overflow_hidden, undefined);
    const table = findById(tree, 'limits-agents-table');
    const head = table._children[0];
    assert.equal(head._children[0].attrs.min_w, row._children[0].attrs.min_w);
    assert.equal(longCell.attrs.overflow_hidden, undefined);

    const bar5h = findById(tree, 'limits-bar-claude-5h');
    const bar7d = findById(tree, 'limits-bar-claude-7d');
    assert.equal(bar5h.attrs.min_w, bar7d.attrs.min_w);
    bar7d.events.on_size_change({ width: 5, height: 5 }, dummyCx);
    const narrowTree = view.render(dummyCx);
    const narrowBar = findById(narrowTree, 'limits-bar-claude-7d');
    assert.equal(narrowBar._children[0].attrs.w, 5, 'fill clamps to shrunk 5px bar width');
    assert.ok(narrowBar._children[1].attrs.left <= 4, 'plan tick stays inside shrunk 5px bar');
  } finally {
    limitsService.data = prevData;
    sharedState.set('prodsovet.limits.v1', prevShared);
    sharedState.set('ui.lang', prevLang);
    sharedState.set('layout', prevLayout);
  }
});

await test('alpha() handles 3/6/4/8-digit hex colors, multiplies 8-digit alpha, and passes through non-hex/empty safely', () => {
  assert.equal(alpha('#abc', '66'), '#aabbcc66');
  assert.equal(alpha('#FFFFFF', '1F'), '#ffffff1f');
  assert.equal(alpha('#ffffff24', '66'), '#ffffff0e');
  assert.equal(alpha('#fff8', '80'), '#ffffff44');
  assert.equal(alpha('#ffffff00', '66'), '#ffffff00');
  assert.equal(alpha('#ffffffff', '66'), '#ffffff66');
  assert.equal(alpha('rgba(255, 255, 255, 0.2)', '66'), 'rgba(255, 255, 255, 0.2)');
  assert.equal(alpha('transparent', '66'), 'transparent');
  assert.equal(alpha('', '66'), '');
  assert.equal(alpha(null, '66'), null);
  assert.equal(alpha(undefined, '66'), undefined);

  // Verify LimitsView renders valid 8-digit bar background when theme t.input already has alpha
  const prevData = limitsService.data;
  try {
    themeOverride = { input: '#ffffff24' };
    limitsService.data = {
      at: Math.floor(Date.now() / 1000),
      claude: { '5h': { used: 25, resets: Math.floor(Date.now() / 1000) + 3600 } },
    };
    const view = new ProdSovet();
    view.init({}, dummyCx);
    const tree = view.render(dummyCx);
    const bar = findById(tree, 'limits-bar-claude-5h');
    assert.equal(bar.attrs.bg, '#ffffff0e');
  } finally {
    themeOverride = null;
    limitsService.data = prevData;
  }
});

await test('CloseRouter renders compact per-key rows, fallback totals without keys, and moves tokens to tooltip', () => {
  propsNow = { role: 'limits' };
  const prevData = limitsService.data;
  const prevShared = sharedState.get('prodsovet.limits.v1');
  try {
    const baseCr = {
      balance: 9.36,
      D: { cost: 0.124, prompt_tokens: 12000, completion_tokens: 1800, cache_read_tokens: 4000, cache_creation_tokens: 0, requests: 5 },
      '7D': { cost: 0.15, prompt_tokens: 50000, completion_tokens: 7000, cache_read_tokens: 10000, cache_creation_tokens: 0, requests: 12 },
      '30D': { cost: 6.84, prompt_tokens: 200000, completion_tokens: 30000, cache_read_tokens: 50000, cache_creation_tokens: 5000, requests: 80 },
    };
    const withKeys = {
      at: Math.floor(Date.now() / 1000),
      providers: {
        cr: {
          ...baseCr,
          keys: [
            { name: 'Hermes', D: 0.004, '7D': 0.03, '30D': 6.72 },
            { name: 'Pi', D: 0.12, '7D': 0.12, '30D': 0.12 },
          ],
        },
      },
    };
    limitsService.data = withKeys;
    sharedState.set('prodsovet.limits.v1', withKeys);
    const view = new ProdSovet();
    view.init({}, dummyCx);
    const tree = view.render(dummyCx);

    const cr = findById(tree, 'limits-provider-cr');
    assert.ok(cr);
    const crText = collectText(cr).join(' ');
    assert.ok(crText.includes('CloseRouter'));
    assert.ok(crText.includes('$9.36'));
    assert.ok(crText.includes('Hermes'));
    assert.ok(crText.includes('<$0.01'));
    assert.ok(crText.includes('$0.03'));
    assert.ok(crText.includes('$6.72'));
    assert.ok(crText.includes('Pi'));
    assert.ok(crText.includes('$0.12'));
    // Tokens row removed from CloseRouter block and moved to tooltip.
    assert.equal(crText.includes('in 12k'), false);
    assert.equal(crText.includes('cache 4k'), false);
    assert.ok(cr.attrs.tooltip.includes('in 12k'));
    assert.ok(cr.attrs.tooltip.includes('out 2k'));
    assert.ok(cr.attrs.tooltip.includes('cache 4k'));
    assert.ok(cr.attrs.tooltip.includes('5 req'));

    // One header row + two key rows; key name truncates on narrow width.
    assert.equal(cr._children.length, 3);
    const keyRow0 = findById(cr, 'limits-provider-cr-key-0');
    const keyRow1 = findById(cr, 'limits-provider-cr-key-1');
    assert.ok(keyRow0);
    assert.ok(keyRow1);
    assert.equal(keyRow0._children[0].attrs.truncate, true);
    assert.equal(keyRow0._children[0].attrs.min_w, 0);
    assert.deepEqual(collectText(keyRow0), ['Hermes', 'D', '<$0.01', '7D', '$0.03', '30D', '$6.72']);
    assert.deepEqual(collectText(keyRow1), ['Pi', 'D', '$0.12', '7D', '$0.12', '30D', '$0.12']);

    // Fallback when keys are empty or unavailable: single totals line, no tokens line.
    for (const fallbackCr of [baseCr, { ...baseCr, keys: [] }]) {
      const snap = { at: Math.floor(Date.now() / 1000), providers: { cr: fallbackCr } };
      limitsService.data = snap;
      sharedState.set('prodsovet.limits.v1', snap);
      const fbTree = view.render(dummyCx);
      const fb = findById(fbTree, 'limits-provider-cr');
      assert.equal(fb._children.length, 2);
      const fbText = collectText(fb).join(' ');
      assert.ok(fbText.includes('$9.36'));
      assert.ok(fbText.includes('$0.12'));
      assert.ok(fbText.includes('$0.15'));
      assert.ok(fbText.includes('$6.84'));
      assert.equal(fbText.includes('in 12k'), false);
      assert.ok(fb.attrs.tooltip.includes('in 12k'));
    }
  } finally {
    limitsService.data = prevData;
    sharedState.set('prodsovet.limits.v1', prevShared);
  }
});

await test('Status bar is unloaded: keeps counts/lang/palette and omits limits/spending and limits.py poll', async () => {
  execCalls.length = 0;
  propsNow = { role: 'status' };
  const statusView = new ProdSovet();
  statusView.init({}, dummyCx);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(execCalls.filter((c) => c.args?.some?.((a) => String(a).includes('limits.py'))).length, 0);
  const statusText = collectText(statusView.render(dummyCx)).join(' ');
  assert.ok(statusText.includes('АГЕНТЫ 1'));
  assert.ok(statusText.includes('КОМАНДЫ'));
  for (const removed of ['CLAUDE', 'CODEX', 'AGY', 'BAL', 'CloseRouter']) {
    assert.equal(statusText.includes(removed), false, `Status must not render ${removed}`);
  }
});

await test('Codex session guard config, zero-layout-shift warning icon, and tooltip', () => {
  assert.equal(cfg.DEFAULT_CODEX_SESSION_WARN_TOKENS, 5000000);
  assert.equal(cfg.defaultLimitsPanelConfig().codexSessionWarnTokens, 5000000);
  assert.equal(cfg.parseLimitsPanelConfig(JSON.stringify({ codexSessionWarnTokens: 0 })).config.codexSessionWarnTokens, 0);
  assert.equal(cfg.parseLimitsPanelConfig(JSON.stringify({ codexSessionWarnTokens: 7500000 })).config.codexSessionWarnTokens, 7500000);
  assert.equal(cfg.parseLimitsPanelConfig(JSON.stringify({ codexSessionWarnTokens: -5 })).config.codexSessionWarnTokens, 5000000);
  assert.equal(cfg.parseLimitsPanelConfig(JSON.stringify({ codexSessionWarnTokens: 'bad' })).config.codexSessionWarnTokens, 5000000);

  propsNow = { role: 'limits' };
  const prevData = limitsService.data;
  const prevShared = sharedState.get('prodsovet.limits.v1');
  const prevLang = sharedState.get('ui.lang');
  const prevInfo = limitsService.guardInfo;
  try {
    sharedState.set('ui.lang', 'ru');
    const nowSec = Math.floor(Date.now() / 1000);
    const baseSnap = {
      at: nowSec,
      claude: { '5h': { used: 20, resets: nowSec + 3600 }, '7d': { used: 10, resets: nowSec + 86400 } },
      codex: { '5h': { used: 72, resets: nowSec + 3600 }, '7d': { used: 30, resets: nowSec + 86400 } },
    };
    const heavySnap = {
      ...baseSnap,
      codexHeavy: [
        { cwd: '~/work/repo-alpha', tokens: 16500000, since: '10:15', session: 's1' },
        { cwd: '~/work/repo-beta', tokens: 8200000, since: '10:40', session: 's2' },
      ],
    };

    // Baseline without codexHeavy: no icon, no extra rows.
    limitsService.guardInfo = new Map();
    limitsService.data = baseSnap;
    sharedState.set('prodsovet.limits.v1', baseSnap);
    const view = new ProdSovet();
    view.init({}, dummyCx);
    const cleanTree = view.render(dummyCx);
    assert.equal(findById(cleanTree, 'limits-codex-heavy-icon'), null);
    assert.equal(findById(cleanTree, 'limits-codex-heavy-0'), null);
    assert.equal(findById(cleanTree, 'limits-codex-heavy-more'), null);

    // Measure name widths with realistic 4 px Claude/Codex delta (e.g. 43 vs 39 px).
    findById(cleanTree, 'limits-name-claude').events.on_size_change({ width: 43, height: 18 }, dummyCx);
    findById(cleanTree, 'limits-name-codex').events.on_size_change({ width: 39, height: 18 }, dummyCx);
    const cleanMeasured = view.render(dummyCx);
    const cleanCodexRow = findById(cleanMeasured, 'limits-agent-codex');
    const cleanNameSlotW = cleanCodexRow._children[0].attrs.min_w;
    const cleanHeight = findLayoutNode(layoutTree, 'limits').size.px;
    assert.equal(cleanNameSlotW, 43);

    // With codexHeavy: small 9px absolute icon right after "Codex", NO extra rows, identical widths & height.
    limitsService.guardInfo = new Map([
      ['s1', { terminal: 't20', project: 'CPA jedi', sent: true, reason: 'sent' }],
      ['s2', { terminal: null, project: '', sent: false, reason: 'no-terminal' }],
    ]);
    limitsService.data = heavySnap;
    sharedState.set('prodsovet.limits.v1', heavySnap);
    const heavyTree = view.render(dummyCx);

    assert.equal(findById(heavyTree, 'limits-codex-heavy-0'), null);
    assert.equal(findById(heavyTree, 'limits-codex-heavy-1'), null);
    assert.equal(findById(heavyTree, 'limits-codex-heavy-more'), null);
    assert.equal(findLayoutNode(layoutTree, 'limits').size.px, cleanHeight);

    const heavyCodexRow = findById(heavyTree, 'limits-agent-codex');
    assert.equal(heavyCodexRow._children[0].attrs.min_w, cleanNameSlotW);
    assert.equal(heavyCodexRow._children[0].attrs.relative, true);
    assert.equal(findById(heavyCodexRow, 'limits-name-codex')._children.length, 1, 'icon is NOT inside tracked name label');
    assert.equal(heavyCodexRow._children[1].attrs.flex_1, cleanCodexRow._children[1].attrs.flex_1);
    assert.equal(heavyCodexRow._children[1].attrs.gap, cleanCodexRow._children[1].attrs.gap);

    const icon = findById(heavyTree, 'limits-codex-heavy-icon');
    assert.ok(icon);
    assert.equal(icon.attrs.absolute, true);
    assert.equal(icon.attrs.left, 40); // 39 + 1
    assert.equal(icon.attrs.text_color, host.theme().blocked);
    assert.equal(icon.attrs.text_size, CODEX_WARN_ICON_SIZE);
    assert.equal(CODEX_WARN_ICON_SIZE, 9);
    // With 4px Claude/Codex difference + 6px column gap, bar starts at 43 + 6 = 49px.
    const estimatedIconRight = icon.attrs.left + icon.attrs.text_size * 0.9;
    const barStart = cleanNameSlotW + 6;
    assert.ok(estimatedIconRight <= barStart, `icon right (${estimatedIconRight}) must not overlap bar start (${barStart})`);
    assert.deepEqual(collectText(icon), ['⚠']);
    assert.equal(
      icon.attrs.tooltip,
      [
        'Тяжёлая сессия Codex',
        'CPA jedi · ~/work/repo-alpha',
        'терминал t20 · с 10:15 · 16.5M входных токенов',
        'Ведущему отправлено предупреждение.',
        '',
        'Тяжёлая сессия Codex',
        '~/work/repo-beta',
        'терминал не найден · с 10:40 · 8.2M входных токенов',
        'Предупреждение не отправлено: терминал не определён.',
      ].join('\n'),
    );

    // Without project name, line 2 shows only the path.
    const noProjTip = formatCodexHeavyTooltip(
      [{ cwd: '~/solo', tokens: 5000000, since: '09:00', session: 's3' }],
      new Map([['s3', { terminal: 't9', project: '', sent: false }]]),
    );
    // No live lead: keeps terminal and project, states lead not found.
    const noParentTip = formatCodexHeavyTooltip(
      [{ cwd: '~/solo', tokens: 5000000, since: '09:00', session: 's4' }],
      new Map([['s4', { terminal: 't9', project: 'Solo Proj', sent: false, reason: 'no-parent' }]]),
    );
    assert.equal(
      noProjTip,
      [
        'Тяжёлая сессия Codex',
        '~/solo',
        'терминал t9 · с 09:00 · 5.0M входных токенов',
        'Предупреждение не отправлено.',
      ].join('\n'),
    );
    assert.equal(
      noParentTip,
      [
        'Тяжёлая сессия Codex',
        'Solo Proj · ~/solo',
        'терминал t9 · с 09:00 · 5.0M входных токенов',
        'Предупреждение не отправлено: ведущий не найден.',
      ].join('\n'),
    );
    // Already-notified (after restart) and unconfirmed (timeout) tooltips never lie "not sent".
    const alreadyTip = formatCodexHeavyTooltip(
      [{ cwd: '~/app', tokens: 6000000, since: '10:00', session: 's5' }],
      new Map([['s5', { terminal: 't20', project: 'Demo App', sent: null, reason: 'already-notified' }]]),
    );
    assert.ok(alreadyTip.includes('Предупреждение уже отправлялось.'));
    assert.ok(!alreadyTip.includes('не отправлено'));
    const unconfirmedTip = formatCodexHeavyTooltip(
      [{ cwd: '~/app', tokens: 6000000, since: '10:00', session: 's6' }],
      new Map([['s6', { terminal: 't20', project: 'Demo App', sent: null, reason: 'unconfirmed' }]]),
    );
    assert.ok(unconfirmedTip.includes('Доставка не подтверждена.'));
    // Non-codex rows never get the icon.
    assert.equal(findById(findById(heavyTree, 'limits-agent-claude'), 'limits-codex-heavy-icon'), null);

    // Removing codexHeavy restores Codex row cleanly (no icon, not relative).
    limitsService.data = baseSnap;
    sharedState.set('prodsovet.limits.v1', baseSnap);
    const restoredTree = view.render(dummyCx);
    assert.equal(findById(restoredTree, 'limits-codex-heavy-icon'), null);
    assert.equal(findById(restoredTree, 'limits-agent-codex')._children[0].attrs.relative, undefined);

    // EN tooltip check.
    sharedState.set('ui.lang', 'en');
    limitsService.data = { ...baseSnap, codexHeavy: [heavySnap.codexHeavy[0]] };
    sharedState.set('prodsovet.limits.v1', limitsService.data);
    const enIcon = findById(view.render(dummyCx), 'limits-codex-heavy-icon');
    assert.ok(enIcon.attrs.tooltip.includes('Heavy Codex session'));
    assert.ok(enIcon.attrs.tooltip.includes('Warning sent to the lead.'));
  } finally {
    limitsService.data = prevData;
    sharedState.set('prodsovet.limits.v1', prevShared);
    sharedState.set('ui.lang', prevLang);
    limitsService.guardInfo = prevInfo;
  }
});

await test('Codex session guard notifications: doublings, persistence, physical cwd, time match, live parent, and fault tolerance', async () => {
  assert.ok(GUARD_SEND_TIMEOUT_MS > 60000, 'send timeout must exceed 60s hc send draft wait');
  assert.equal(codexWarnLevel(4999999, 5000000), 0);
  assert.equal(codexWarnLevel(5000000, 5000000), 5000000);
  assert.equal(codexWarnLevel(9999999, 5000000), 5000000);
  assert.equal(codexWarnLevel(10000000, 5000000), 10000000);
  assert.equal(codexWarnLevel(16500000, 5000000), 10000000);
  assert.equal(codexWarnLevel(20000000, 5000000), 20000000);
  assert.equal(codexWarnLevel(20000000, 0), 0);
  assert.equal(formatTokensShort(16500000), '16.5M');
  assert.equal(expandHomePath('~/proj/a', '/home/tester'), '/home/tester/proj/a');

  const physMap = new Map([
    ['/home/tester/link-proj', '/real/proj'],
    ['/real/proj', '/real/proj'],
    ['/home/tester/no-parent', '/real/no-parent'],
  ]);
  const resolveMock = async (p) => physMap.get(p) ?? p;
  const t1000 = 1_797_900_000_000;
  const t1030 = t1000 + 30 * 60_000;
  const createdMap = new Map([
    ['t2', t1000],
    ['t6', t1030],
    ['t3', t1000],
    ['t7', t1000],
  ]);
  const getCreatedMock = async (addr) => createdMap.get(addr) ?? null;

  // Unambiguous physical cwd + creation time + live non-self parent.
  const matched = await findCodexTerminal('~/link-proj', [
    { address: 't1', agent: 'claude-code', cwd: '/real/proj', state: 'live' },
    { address: 't2', agent: 'codex', cwd: '/real/proj', parent: 't1', state: 'live' },
  ], { home: '/home/tester', resolvePath: resolveMock, sessionStartedMs: t1000 + 2000, getCreatedMs: getCreatedMock });
  assert.deepEqual(plain(matched), { address: 't2', parent: 't1' });

  // O2: two live Codex terminals in same cwd (t2 created 10:00, t6 created 10:30):
  const twoCodex = [
    { address: 't1', agent: 'claude-code', cwd: '/real/proj', state: 'live' },
    { address: 't2', agent: 'codex', cwd: '/real/proj', parent: 't1', state: 'live' },
    { address: 't5', agent: 'claude-code', cwd: '/real/proj', state: 'live' },
    { address: 't6', agent: 'codex', cwd: '/real/proj', parent: 't5', state: 'live' },
  ];
  // Step 1: session started at 10:30:02, both live -> t2 is outside 120s launch window, t6 matches!
  assert.deepEqual(plain(await findCodexTerminal('~/link-proj', twoCodex, {
    home: '/home/tester', resolvePath: resolveMock, sessionStartedMs: t1030 + 2000, getCreatedMs: getCreatedMock,
  })), { address: 't6', parent: 't5' });
  // Step 2: t6 closed, only older t2 (10:00) remains -> outside 120s launch window -> null (never blames t2!).
  assert.equal(await findCodexTerminal('~/link-proj', twoCodex.slice(0, 2), {
    home: '/home/tester', resolvePath: resolveMock, sessionStartedMs: t1030 + 2000, getCreatedMs: getCreatedMock,
  }), null);
  // Two terminals both inside the same 120s launch window -> ambiguous -> null.
  assert.equal(await findCodexTerminal('~/link-proj', [
    { address: 't1', agent: 'claude-code', cwd: '/real/proj', state: 'live' },
    { address: 't2', agent: 'codex', cwd: '/real/proj', parent: 't1', state: 'live' },
    { address: 't5', agent: 'claude-code', cwd: '/real/proj', state: 'live' },
    { address: 't6', agent: 'codex', cwd: '/real/proj', parent: 't5', state: 'live' },
  ], {
    home: '/home/tester',
    resolvePath: resolveMock,
    sessionStartedMs: t1000 + 30_000,
    getCreatedMs: async (a) => (a === 't2' ? t1000 : a === 't6' ? t1000 + 20_000 : null),
  }), null);
  // Session started 121s after terminal creation -> outside launch window -> null.
  assert.equal(await findCodexTerminal('~/link-proj', twoCodex.slice(0, 2), {
    home: '/home/tester', resolvePath: resolveMock, sessionStartedMs: t1000 + 121_000, getCreatedMs: getCreatedMock,
  }), null);
  // Session started at 10:00:05 (5s after t2 creation) -> unambiguous match t2.
  assert.deepEqual(plain(await findCodexTerminal('~/link-proj', twoCodex, {
    home: '/home/tester', resolvePath: resolveMock, sessionStartedMs: t1000 + 5000, getCreatedMs: getCreatedMock,
  })), { address: 't2', parent: 't1' });
  // Session closed and replaced by a newer terminal (created_ms > sessionStartedMs) -> null.
  assert.equal(await findCodexTerminal('~/link-proj', [
    { address: 't5', agent: 'claude-code', cwd: '/real/proj', state: 'live' },
    { address: 't6', agent: 'codex', cwd: '/real/proj', parent: 't5', state: 'live' },
  ], { home: '/home/tester', resolvePath: resolveMock, sessionStartedMs: t1000 + 2000, getCreatedMs: getCreatedMock }), null);
  // Missing sessionStartedMs or missing created_ms for one matching terminal -> null.
  assert.equal(await findCodexTerminal('~/link-proj', twoCodex.slice(0, 2), {
    home: '/home/tester', resolvePath: resolveMock, sessionStartedMs: null, getCreatedMs: getCreatedMock,
  }), null);
  assert.equal(await findCodexTerminal('~/link-proj', twoCodex, {
    home: '/home/tester', resolvePath: resolveMock, sessionStartedMs: t1000 + 2000, getCreatedMs: async (a) => (a === 't2' ? t1000 : null),
  }), null);

  // O3: missing parent, parent absent from live list, finished parent, and self-parent -> null.
  assert.equal(await findCodexTerminal('~/no-parent', [
    { address: 't3', agent: 'codex', cwd: '/real/no-parent', state: 'live' },
  ], { home: '/home/tester', resolvePath: resolveMock, sessionStartedMs: t1000 + 2000, getCreatedMs: getCreatedMock }), null);
  assert.equal(await findCodexTerminal('~/link-proj', [
    { address: 't2', agent: 'codex', cwd: '/real/proj', parent: 't-gone', state: 'live' },
  ], { home: '/home/tester', resolvePath: resolveMock, sessionStartedMs: t1000 + 2000, getCreatedMs: getCreatedMock }), null);
  assert.equal(await findCodexTerminal('~/link-proj', [
    { address: 't1', agent: 'claude-code', cwd: '/real/proj', state: 'finished' },
    { address: 't2', agent: 'codex', cwd: '/real/proj', parent: 't1', state: 'live' },
  ], { home: '/home/tester', resolvePath: resolveMock, sessionStartedMs: t1000 + 2000, getCreatedMs: getCreatedMock }), null);
  assert.equal(await findCodexTerminal('~/link-proj', [
    { address: 't7', agent: 'codex', cwd: '/real/proj', parent: 't7', state: 'live' },
  ], { home: '/home/tester', resolvePath: resolveMock, sessionStartedMs: t1000 + 2000, getCreatedMs: getCreatedMock }), null);
  assert.equal(await findCodexTerminal('~/missing', [
    { address: 't1', agent: 'claude-code', cwd: '/real/proj', state: 'live' },
    { address: 't2', agent: 'codex', cwd: '/real/proj', parent: 't1', state: 'live' },
  ], { home: '/home/tester', resolvePath: resolveMock, sessionStartedMs: t1000 + 2000, getCreatedMs: getCreatedMock }), null);

  const prevHcHandler = hcHandler;
  const prevReadHandler = readFileHandler;
  const prevWriteHandler = writeFileHandler;
  const prevConfig = limitsService.config;
  const prevMem = limitsService.guardNotified;
  const guardPath = '/tmp/fake-herdr-home/data/prodsovet/codex-guard.json';
  const hcCalls = [];
  let lsResponse = {
    code: 0,
    stdout: JSON.stringify({
      terminals: [
        { address: 't10', agent: 'claude-code', cwd: '/home/tester/app', state: 'live', where: 'Demo App / Claude Code' },
        { address: 't20', agent: 'codex', cwd: '/home/tester/app', parent: 't10', state: 'live', where: 'Demo App / Codex' },
        { address: 't21', agent: 'codex', cwd: '/home/tester/orphan', state: 'live' },
      ],
    }),
    stderr: '',
  };
  let getResponses = {
    t20: { code: 0, stdout: JSON.stringify({ address: 't20', created_ms: t1000 }), stderr: '' },
    t21: { code: 0, stdout: JSON.stringify({ address: 't21', created_ms: t1000 }), stderr: '' },
  };
  let sendResponse = { code: 0, stdout: 'sent', stderr: '' };
  let sendThrow = null;
  try {
    files.clear();
    limitsService.guardNotified = {};
    limitsService.config = { ...cfg.defaultLimitsPanelConfig(), codexSessionWarnTokens: 5000000 };
    readFileHandler = async (p) => (files.has(p) ? files.get(p) : null);
    writeFileHandler = async (p, text) => { files.set(p, text); };
    hcHandler = async (args) => {
      hcCalls.push(args);
      if (args[0] === 'ls') return lsResponse;
      if (args[0] === 'get') return getResponses[args[1]] ?? { code: 1, stdout: '', stderr: 'not found' };
      if (args[0] === 'send') {
        if (sendThrow) throw sendThrow;
        return sendResponse;
      }
      return { code: 1, stdout: '', stderr: 'unknown' };
    };

    // First alert at 5.2M (level 5M); orphan without parent is skipped silently.
    await limitsService.checkCodexGuard({
      codexHeavy: [
        { cwd: '~/app', tokens: 5200000, since: '10:00', session: 'sess-1' },
        { cwd: '~/orphan', tokens: 9000000, since: '10:05', session: 'sess-orphan' },
      ],
      codexHeavyStartedMs: { 'sess-1': t1000 + 2000, 'sess-orphan': t1000 + 2000 },
    });
    const sends1 = hcCalls.filter((c) => c[0] === 'send');
    assert.equal(sends1.length, 1);
    assert.equal(sends1[0][1], 't10');
    assert.equal(sends1[0][2], '⚠ Сторож Codex: сессия t20 (~/app) набрала 5.2M входных токенов. Каждый следующий шаг в ней дороже прежнего и ест общий лимит Codex. Текущий шаг не прерывай. Когда он закончится, запиши итог и оставшиеся исправления в отчёт или файл задачи. Потом закрой эту сессию и продолжай в новой, дав ей этот файл.');
    assert.deepEqual(plain(limitsService.guardInfo.get('sess-1')), { terminal: 't20', project: 'Demo App', sent: true, reason: 'sent' });
    assert.deepEqual(plain(limitsService.guardInfo.get('sess-orphan')), { terminal: 't21', project: '', sent: false, reason: 'no-parent' });
    assert.deepEqual(plain(JSON.parse(files.get(guardPath))), { version: 1, notified: { 'sess-1': 5000000 } });

    // O2 (HPS-V54b): inspectCodexTerminal distinguishes no-parent vs no-terminal while keeping project.
    const noParentRes = await inspectCodexTerminal('~/app', [
      { address: 't20', agent: 'codex', cwd: '/home/tester/app', state: 'live', where: 'Demo App / Codex' },
    ], { home: '/home/tester', resolvePath: async (p) => p, sessionStartedMs: t1000 + 2000, getCreatedMs: async () => t1000 });
    assert.deepEqual(plain(noParentRes), { status: 'no-parent', address: 't20', parent: null, project: 'Demo App' });
    const orphanTip = formatCodexHeavyTooltip(
      [{ cwd: '~/orphan', tokens: 9000000, since: '10:05', session: 'sess-orphan' }],
      limitsService.guardInfo,
    );
    assert.ok(orphanTip.includes('терминал t21'));
    assert.ok(orphanTip.includes('Предупреждение не отправлено: ведущий не найден.'));

    // O1 (HPS-V54b): restart clears in-memory guardInfo & guardNotified -> looks up terminal/project once,
    // does NOT re-send, and tooltip says warning was already sent (never falsely "not sent").
    hcCalls.length = 0;
    limitsService.guardInfo = new Map();
    limitsService.guardNotified = {};
    await limitsService.checkCodexGuard({
      codexHeavy: [{ cwd: '~/app', tokens: 6000000, since: '10:00', session: 'sess-1' }],
      codexHeavyStartedMs: { 'sess-1': t1000 + 2000 },
    });
    assert.equal(hcCalls.filter((c) => c[0] === 'send').length, 0);
    assert.deepEqual(plain(limitsService.guardInfo.get('sess-1')), {
      terminal: 't20',
      project: 'Demo App',
      sent: null,
      reason: 'already-notified',
    });
    const afterRestartTip = formatCodexHeavyTooltip(
      [{ cwd: '~/app', tokens: 6000000, since: '10:00', session: 'sess-1' }],
      limitsService.guardInfo,
    );
    assert.ok(afterRestartTip.includes('Demo App · ~/app'));
    assert.ok(afterRestartTip.includes('терминал t20'));
    assert.ok(afterRestartTip.includes('Предупреждение уже отправлялось.'));
    assert.ok(!afterRestartTip.includes('не отправлено'));

    // Second tick after restart needs zero hc calls (guardInfo already populated).
    hcCalls.length = 0;
    await limitsService.checkCodexGuard({
      codexHeavy: [{ cwd: '~/app', tokens: 6000000, since: '10:00', session: 'sess-1' }],
      codexHeavyStartedMs: { 'sess-1': t1000 + 2000 },
    });
    assert.equal(hcCalls.length, 0);

    // Growth to 8.9M (still < 10M): must NOT re-notify and must NOT call hc ls.
    hcCalls.length = 0;
    await limitsService.checkCodexGuard({
      codexHeavy: [{ cwd: '~/app', tokens: 8900000, since: '10:00', session: 'sess-1' }],
      codexHeavyStartedMs: { 'sess-1': t1000 + 2000 },
    });
    assert.equal(hcCalls.length, 0);

    // Doubling to 16.5M (level 10M), even after memory reset (reads from disk): notifies again once.
    limitsService.guardNotified = {};
    await limitsService.checkCodexGuard({
      codexHeavy: [{ cwd: '~/app', tokens: 16500000, since: '10:00', session: 'sess-1' }],
      codexHeavyStartedMs: { 'sess-1': t1000 + 2000 },
    });
    const sends2 = hcCalls.filter((c) => c[0] === 'send');
    assert.equal(sends2.length, 1);
    assert.ok(sends2[0][2].includes('16.5M'));
    assert.equal(JSON.parse(files.get(guardPath)).notified['sess-1'], 10000000);

    // Still under 20M (19.9M): no repeat.
    hcCalls.length = 0;
    await limitsService.checkCodexGuard({
      codexHeavy: [{ cwd: '~/app', tokens: 19900000, since: '10:00', session: 'sess-1' }],
      codexHeavyStartedMs: { 'sess-1': t1000 + 2000 },
    });
    assert.equal(hcCalls.length, 0);

    // Guard disabled (warnTokens = 0): no hc calls even at 25M.
    limitsService.config = { ...cfg.defaultLimitsPanelConfig(), codexSessionWarnTokens: 0 };
    await limitsService.checkCodexGuard({
      codexHeavy: [{ cwd: '~/app', tokens: 25000000, since: '10:00', session: 'sess-1' }],
      codexHeavyStartedMs: { 'sess-1': t1000 + 2000 },
    });
    assert.equal(hcCalls.length, 0);

    // O1: hc send timeout/throw records threshold before send -> 3 calls send only once.
    limitsService.config = { ...cfg.defaultLimitsPanelConfig(), codexSessionWarnTokens: 5000000 };
    hcCalls.length = 0;
    sendThrow = new Error('timeout');
    for (let i = 0; i < 3; i++) {
      await limitsService.checkCodexGuard({
        codexHeavy: [{ cwd: '~/app', tokens: 6000000, since: '10:00', session: 'sess-timeout' }],
        codexHeavyStartedMs: { 'sess-timeout': t1000 + 2000 },
      });
    }
    assert.equal(hcCalls.filter((c) => c[0] === 'send').length, 1);
    assert.equal(JSON.parse(files.get(guardPath)).notified['sess-timeout'], 5000000);
    assert.equal(limitsService.guardInfo.get('sess-timeout')?.reason, 'unconfirmed');
    sendThrow = null;

    // O1: send returning non-zero with LIVE parent in list keeps recorded threshold -> 1 send across 3 calls.
    hcCalls.length = 0;
    sendResponse = { code: 1, stdout: '', stderr: 'send failed' };
    for (let i = 0; i < 3; i++) {
      await limitsService.checkCodexGuard({
        codexHeavy: [{ cwd: '~/app', tokens: 6000000, since: '10:00', session: 'sess-err' }],
        codexHeavyStartedMs: { 'sess-err': t1000 + 2000 },
      });
    }
    assert.equal(hcCalls.filter((c) => c[0] === 'send').length, 1);
    assert.equal(JSON.parse(files.get(guardPath)).notified['sess-err'], 5000000);
    sendResponse = { code: 0, stdout: 'sent', stderr: '' };

    // O2 round 3: t2 (created 10:00) and t6 (created 10:30) in same cwd; heavy session of t6 started 10:30:02.
    // Step 1 (both live): t2 is outside 120s launch window, so ONLY t6 matches (alert goes to t5 about t6, never t1/t2).
    // Step 2 (t6 closed, only older t2 remains): t2 is outside 120s launch window -> 0 sends.
    files.clear();
    limitsService.guardNotified = {};
    hcCalls.length = 0;
    lsResponse = {
      code: 0,
      stdout: JSON.stringify({
        terminals: [
          { address: 't1', agent: 'claude-code', cwd: '/home/tester/app', state: 'live' },
          { address: 't2', agent: 'codex', cwd: '/home/tester/app', parent: 't1', state: 'live' },
          { address: 't5', agent: 'claude-code', cwd: '/home/tester/app', state: 'live' },
          { address: 't6', agent: 'codex', cwd: '/home/tester/app', parent: 't5', state: 'live' },
        ],
      }),
      stderr: '',
    };
    getResponses = {
      t2: { code: 0, stdout: JSON.stringify({ address: 't2', created_ms: t1000 }), stderr: '' },
      t6: { code: 0, stdout: JSON.stringify({ address: 't6', created_ms: t1030 }), stderr: '' },
    };
    await limitsService.checkCodexGuard({
      codexHeavy: [{ cwd: '~/app', tokens: 6000000, since: '10:30', session: 'sess-t6-live' }],
      codexHeavyStartedMs: { 'sess-t6-live': t1030 + 2000 },
    });
    const t6Sends = hcCalls.filter((c) => c[0] === 'send');
    assert.equal(t6Sends.length, 1);
    assert.equal(t6Sends[0][1], 't5');
    assert.ok(t6Sends[0][2].includes('сессия t6 '));

    hcCalls.length = 0;
    lsResponse = {
      code: 0,
      stdout: JSON.stringify({
        terminals: [
          { address: 't1', agent: 'claude-code', cwd: '/home/tester/app', state: 'live' },
          { address: 't2', agent: 'codex', cwd: '/home/tester/app', parent: 't1', state: 'live' },
        ],
      }),
      stderr: '',
    };
    getResponses = {
      t2: { code: 0, stdout: JSON.stringify({ address: 't2', created_ms: t1000 }), stderr: '' },
    };
    await limitsService.checkCodexGuard({
      codexHeavy: [{ cwd: '~/app', tokens: 6000000, since: '10:30', session: 'sess-t6-closed' }],
      codexHeavyStartedMs: { 'sess-t6-closed': t1030 + 2000 },
    });
    assert.equal(hcCalls.filter((c) => c[0] === 'send').length, 0);

    // Ambiguous case: two terminals both inside the same 120s launch window -> 0 sends.
    hcCalls.length = 0;
    lsResponse = {
      code: 0,
      stdout: JSON.stringify({
        terminals: [
          { address: 't1', agent: 'claude-code', cwd: '/home/tester/app', state: 'live' },
          { address: 't2', agent: 'codex', cwd: '/home/tester/app', parent: 't1', state: 'live' },
          { address: 't5', agent: 'claude-code', cwd: '/home/tester/app', state: 'live' },
          { address: 't6', agent: 'codex', cwd: '/home/tester/app', parent: 't5', state: 'live' },
        ],
      }),
      stderr: '',
    };
    getResponses = {
      t2: { code: 0, stdout: JSON.stringify({ address: 't2', created_ms: t1030 }), stderr: '' },
      t6: { code: 0, stdout: JSON.stringify({ address: 't6', created_ms: t1030 }), stderr: '' },
    };
    await limitsService.checkCodexGuard({
      codexHeavy: [{ cwd: '~/app', tokens: 6000000, since: '10:30', session: 'sess-ambig' }],
      codexHeavyStartedMs: { 'sess-ambig': t1030 + 2000 },
    });
    assert.equal(hcCalls.filter((c) => c[0] === 'send').length, 0);

    // Positive case: single terminal created 5s before session start -> 1 send to its parent.
    hcCalls.length = 0;
    lsResponse = {
      code: 0,
      stdout: JSON.stringify({
        terminals: [
          { address: 't1', agent: 'claude-code', cwd: '/home/tester/app', state: 'live' },
          { address: 't2', agent: 'codex', cwd: '/home/tester/app', parent: 't1', state: 'live' },
        ],
      }),
      stderr: '',
    };
    getResponses = {
      t2: { code: 0, stdout: JSON.stringify({ address: 't2', created_ms: t1000 }), stderr: '' },
    };
    await limitsService.checkCodexGuard({
      codexHeavy: [{ cwd: '~/app', tokens: 6000000, since: '10:00', session: 'sess-t2-ok' }],
      codexHeavyStartedMs: { 'sess-t2-ok': t1000 + 5000 },
    });
    const posSends = hcCalls.filter((c) => c[0] === 'send');
    assert.equal(posSends.length, 1);
    assert.equal(posSends[0][1], 't1');
    assert.ok(posSends[0][2].includes('сессия t2 '));

    // Restore fixture for subsequent O1 tests.
    lsResponse = {
      code: 0,
      stdout: JSON.stringify({
        terminals: [
          { address: 't10', agent: 'claude-code', cwd: '/home/tester/app', state: 'live' },
          { address: 't20', agent: 'codex', cwd: '/home/tester/app', parent: 't10', state: 'live' },
          { address: 't21', agent: 'codex', cwd: '/home/tester/orphan', state: 'live' },
        ],
      }),
      stderr: '',
    };
    getResponses = {
      t20: { code: 0, stdout: JSON.stringify({ address: 't20', created_ms: t1000 }), stderr: '' },
      t21: { code: 0, stdout: JSON.stringify({ address: 't21', created_ms: t1000 }), stderr: '' },
    };

    // O1: unreadable codex-guard.json (read throws) -> 0 sends across 3 calls.
    limitsService.guardNotified = {};
    hcCalls.length = 0;
    readFileHandler = async () => { throw new Error('EACCES'); };
    for (let i = 0; i < 3; i++) {
      await limitsService.checkCodexGuard({
        codexHeavy: [{ cwd: '~/app', tokens: 6000000, since: '10:00', session: 'sess-unreadable' }],
        codexHeavyStartedMs: { 'sess-unreadable': t1000 + 2000 },
      });
    }
    assert.equal(hcCalls.filter((c) => c[0] === 'send').length, 0);

    // O1: corrupt codex-guard.json -> 0 sends and corrupt file is not overwritten.
    limitsService.guardNotified = {};
    hcCalls.length = 0;
    files.set(guardPath, '{corrupt json');
    readFileHandler = async (p) => (files.has(p) ? files.get(p) : null);
    for (let i = 0; i < 3; i++) {
      await limitsService.checkCodexGuard({
        codexHeavy: [{ cwd: '~/app', tokens: 6000000, since: '10:00', session: 'sess-corrupt' }],
        codexHeavyStartedMs: { 'sess-corrupt': t1000 + 2000 },
      });
    }
    assert.equal(hcCalls.filter((c) => c[0] === 'send').length, 0);
    assert.equal(files.get(guardPath), '{corrupt json');

    // O1: unwritable codex-guard.json -> 0 sends across 3 calls.
    files.clear();
    limitsService.guardNotified = {};
    hcCalls.length = 0;
    writeFileHandler = async () => { throw new Error('EROFS'); };
    for (let i = 0; i < 3; i++) {
      await limitsService.checkCodexGuard({
        codexHeavy: [{ cwd: '~/app', tokens: 6000000, since: '10:00', session: 'sess-ro' }],
        codexHeavyStartedMs: { 'sess-ro': t1000 + 2000 },
      });
    }
    assert.equal(hcCalls.filter((c) => c[0] === 'send').length, 0);
    writeFileHandler = async (p, text) => { files.set(p, text); };

    // hc errors / unavailable / bad JSON before send do not throw or record.
    lsResponse = { code: 1, stdout: '', stderr: 'hc down' };
    await limitsService.checkCodexGuard({
      codexHeavy: [{ cwd: '~/app', tokens: 6000000, since: '10:00', session: 'sess-ls-err' }],
      codexHeavyStartedMs: { 'sess-ls-err': t1000 + 2000 },
    });
    lsResponse = { code: 0, stdout: '{bad json', stderr: '' };
    await limitsService.checkCodexGuard({
      codexHeavy: [{ cwd: '~/app', tokens: 6000000, since: '10:00', session: 'sess-ls-err' }],
      codexHeavyStartedMs: { 'sess-ls-err': t1000 + 2000 },
    });
    hcHandler = async () => { throw new Error('hc missing'); };
    await limitsService.checkCodexGuard({
      codexHeavy: [{ cwd: '~/app', tokens: 6000000, since: '10:00', session: 'sess-throw' }],
      codexHeavyStartedMs: { 'sess-throw': t1000 + 2000 },
    });
    assert.equal(files.get(guardPath), undefined);
  } finally {
    hcHandler = prevHcHandler;
    readFileHandler = prevReadHandler;
    writeFileHandler = prevWriteHandler;
    limitsService.config = prevConfig;
    limitsService.guardNotified = prevMem;
  }
});
