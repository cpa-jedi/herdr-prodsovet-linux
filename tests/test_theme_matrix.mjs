import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

// Built-in Herdr presets documented in AGENTS.md / herdr.d.ts / win98 README, plus
// derived edge-case themes (Atom One Dark with 8-digit translucent tokens, minimal partial theme).
const BUILTIN_THEMES = [
  {
    name: 'graphite',
    light: false,
    colors: {
      canvas: '#121417', chrome: '#16191d', background: '#1b1f24', surface: '#20252b',
      popover: '#22272e', raised: '#282e36', hover: '#2c333c', selected: '#313944',
      border: '#343b45', input: '#454e5b', foreground: '#e6ebf2', muted: '#a3adb9',
      dim: '#737d8a', accent: '#7da1d4', accent_foreground: '#0d1117',
      solid: '#e6ebf2', solid_foreground: '#121417', selection: '#2c3d55',
      working: '#e0b163', blocked: '#e06c75', done: '#7cc68d', idle: '#737d8a', unknown: '#737d8a',
      ansi0: '#282e36', ansi1: '#e06c75', ansi2: '#7cc68d', ansi3: '#e0b163',
      ansi4: '#7da1d4', ansi5: '#c18ee0', ansi6: '#62b8c4', ansi7: '#d0d7e2',
      ansi8: '#5a6370', ansi9: '#ea858d', ansi10: '#95d4a3', ansi11: '#ebc47f',
      ansi12: '#98b6e2', ansi13: '#d0a7ea', ansi14: '#7fc9d3', ansi15: '#f3f6fb',
    },
  },
  {
    name: 'ink',
    light: false,
    colors: {
      canvas: '#07080a', chrome: '#0b0d10', background: '#101318', surface: '#14181f',
      popover: '#161b22', raised: '#1d232c', hover: '#212832', selected: '#252d39',
      border: '#2c333f', input: '#3d4654', foreground: '#edf1f7', muted: '#9ea6b3',
      dim: '#6e7682', accent: '#8ab4f8', accent_foreground: '#080b10',
      solid: '#edf1f7', solid_foreground: '#07080a', selection: '#253956',
      working: '#f0b866', blocked: '#f2777a', done: '#76d9a2', idle: '#6e7682', unknown: '#6e7682',
      ansi0: '#1d232c', ansi1: '#f2777a', ansi2: '#76d9a2', ansi3: '#f0b866',
      ansi4: '#8ab4f8', ansi5: '#c594f9', ansi6: '#66d1df', ansi7: '#cfd6e0',
      ansi8: '#555d68', ansi9: '#f79597', ansi10: '#93e4b7', ansi11: '#f5ca89',
      ansi12: '#a6c6fa', ansi13: '#d4affa', ansi14: '#89dde8', ansi15: '#ffffff',
    },
  },
  {
    name: 'moss',
    light: false,
    colors: {
      canvas: '#0b100d', chrome: '#0f1612', background: '#141d17', surface: '#18231c',
      popover: '#1b271f', raised: '#223127', hover: '#26372c', selected: '#2c4134',
      border: '#314638', input: '#445e4d', foreground: '#e8efe9', muted: '#9fb2a4',
      dim: '#6d8072', accent: '#7fd196', accent_foreground: '#09120c',
      solid: '#e8efe9', solid_foreground: '#0b100d', selection: '#274934',
      working: '#e2b963', blocked: '#e57873', done: '#7fd196', idle: '#6d8072', unknown: '#6d8072',
      ansi0: '#223127', ansi1: '#e57873', ansi2: '#7fd196', ansi3: '#e2b963',
      ansi4: '#7ab2e8', ansi5: '#c496e5', ansi6: '#6bc9bf', ansi7: '#cad6cd',
      ansi8: '#55685a', ansi9: '#ec928e', ansi10: '#9adfad', ansi11: '#ebd086',
      ansi12: '#98c4ef', ansi13: '#d3b0ec', ansi14: '#8ad8cf', ansi15: '#f4f9f5',
    },
  },
  {
    name: 'paper',
    light: true,
    colors: {
      canvas: '#eae8e1', chrome: '#f0eee8', background: '#f8f6f0', surface: '#f3f1eb',
      popover: '#fcfbf7', raised: '#ffffff', hover: '#e9e6de', selected: '#dfdcd2',
      border: '#ccc8bc', input: '#989385', foreground: '#1c1b18', muted: '#59564e',
      dim: '#757168', accent: '#255c99', accent_foreground: '#ffffff',
      solid: '#1c1b18', solid_foreground: '#f8f6f0', selection: '#cfe0f5',
      working: '#9b5e00', blocked: '#c2342c', done: '#1c7348', idle: '#757168', unknown: '#757168',
      ansi0: '#1c1b18', ansi1: '#c2342c', ansi2: '#1c7348', ansi3: '#9b5e00',
      ansi4: '#255c99', ansi5: '#7c3ea3', ansi6: '#146f78', ansi7: '#d8d4ca',
      ansi8: '#6f6b62', ansi9: '#d1433b', ansi10: '#258455', ansi11: '#ab6c0c',
      ansi12: '#336eae', ansi13: '#8e4fb5', ansi14: '#1d828c', ansi15: '#ffffff',
    },
  },
  {
    name: 'win98-partial',
    light: true,
    // Intentionally omits canvas/chrome/selected/solid/solid_foreground/ansi0..15 just like raw win98.json
    colors: {
      background: '#000000', foreground: '#000000', surface: '#c0c0c0', popover: '#c0c0c0',
      raised: '#dfdfdf', hover: '#dfdfdf', border: '#808080', input: '#ffffff',
      muted: '#404040', dim: '#808080', accent: '#000080', accent_foreground: '#ffffff',
      working: '#808000', blocked: '#ff0000', done: '#0000ff', idle: '#808080', unknown: '#808080',
      ansi: [
        '#555555', '#aa0000', '#00aa00', '#aa5500', '#0000bb', '#aa00aa', '#00aaaa', '#aaaaaa',
        '#555555', '#ff5555', '#55ff55', '#ffff55', '#5555ff', '#ff55ff', '#55ffff', '#ffffff',
      ],
    },
  },
  {
    name: 'atom-one-dark-alpha8',
    light: false,
    // Models Herdr's derived runtime colors for Atom One Dark (including 8-digit translucent tokens).
    colors: {
      canvas: '#1b1e23', chrome: '#1e2228', background: '#21252b', surface: '#252a31',
      popover: '#282c34', raised: '#2c313c', hover: '#ffffff0f', selected: '#323844',
      border: '#ffffff1e', input: '#ffffff24', foreground: '#abb2bf', muted: '#848b98',
      dim: '#5c6370', accent: '#61afef', accent_foreground: '#21252b',
      solid: '#abb2bf', solid_foreground: '#21252b', selection: '#323844',
      working: '#e5c07b', blocked: '#e06c75', done: '#98c379', idle: '#5c6370', unknown: '#5c6370',
      ansi0: '#454c59', ansi1: '#e06c75', ansi2: '#98c379', ansi3: '#e5c07b',
      ansi4: '#61afef', ansi5: '#c678dd', ansi6: '#56b6c2', ansi7: '#abb2bf',
      ansi8: '#767676', ansi9: '#e06c75', ansi10: '#98c379', ansi11: '#e5c07b',
      ansi12: '#61afef', ansi13: '#c678dd', ansi14: '#56b6c2', ansi15: '#abb2bf',
    },
  },
  {
    name: 'minimal-partial',
    light: false,
    colors: {
      background: '#18181b', foreground: '#f4f4f5', accent: '#38bdf8',
    },
  },
];

function flattenThemeJson(name, raw) {
  const colors = { ...(raw.colors ?? {}) };
  if (!colors.background && raw.background) colors.background = raw.background;
  if (!colors.foreground && raw.foreground) colors.foreground = raw.foreground;
  if (!colors.selection && raw.selection) colors.selection = raw.selection;
  if (Array.isArray(raw.ansi)) {
    for (let i = 0; i < 16; i++) {
      if (!colors[`ansi${i}`] && raw.ansi[i]) colors[`ansi${i}`] = raw.ansi[i];
    }
  }
  const bg = colors.background ?? '#000000';
  const r = parseInt(bg.slice(1, 3), 16) || 0;
  const g = parseInt(bg.slice(3, 5), 16) || 0;
  const b = parseInt(bg.slice(5, 7), 16) || 0;
  const light = (0.299 * r + 0.587 * g + 0.114 * b) > 128;
  return { name, light, colors, terminalForeground: raw.foreground, terminalBackground: raw.background };
}

function loadJsonThemes(dir, sourceLabel) {
  const out = [];
  let entries;
  try {
    entries = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort();
  } catch {
    return out;
  }
  for (const file of entries) {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      const base = file.replace(/\.json$/i, '');
      out.push(flattenThemeJson(`${sourceLabel}:${base}`, raw));
    } catch {
      // Unreadable user theme file is skipped gracefully.
    }
  }
  return out;
}

const repoThemes = ['themes', 'extras/themes'].flatMap(dir => loadJsonThemes(path.join(root, dir), 'repo'));
const EXPECTED_REPO_THEMES = [
  ['repo:PA-Advanced-Day', true],
  ['repo:PA-Advanced-Night', false],
  ['repo:PA-Light-Day', true],
  ['repo:PA-Light-Night', false],
  ['repo:Catppuccin-Latte', true],
  ['repo:Catppuccin-Frappe', false],
  ['repo:Catppuccin-Macchiato', false],
  ['repo:Catppuccin-Mocha', false],
  ['repo:Tokyo-Night', false],
  ['repo:Tokyo-Night-Storm', false],
  ['repo:Tokyo-Night-Moon', false],
  ['repo:Tokyo-Night-Day', true],
  ['repo:Everforest-Dark', false],
  ['repo:Everforest-Light', true],
  ['repo:Rose-Pine-Moon', false],
  ['repo:Rose-Pine-Dawn', true],
  ['repo:Gruvbox-Material-Dark', false],
  ['repo:Gruvbox-Material-Light', true],
  ['repo:Nord', false],
  ['repo:Dracula', false],
  ['repo:Kanagawa-Wave', false],
  ['repo:One-Dark', false],
  ['repo:Solarized-Dark', false],
  ['repo:Ayu-Mirage', false],
  ['repo:Night-Owl', false],
  ['repo:Nightfox', false],
  ['repo:GitHub-Dark-Dimmed', false],
  ['repo:Flexoki-Dark', false],
  ['repo:Kanagawa-Lotus', true],
  ['repo:One-Light', true],
  ['repo:Solarized-Light', true],
  ['repo:Ayu-Light', true],
  ['repo:Light-Owl', true],
  ['repo:Dayfox', true],
  ['repo:GitHub-Light', true],
  ['repo:Flexoki-Light', true],
  ['repo:Alabaster', true],
  ['repo:PaperColor-Light', true],
];
for (const [expectedName, expectedLight] of EXPECTED_REPO_THEMES) {
  const found = repoThemes.find(t => t.name === expectedName);
  assert.ok(found, `missing repo theme ${expectedName}`);
  assert.equal(found.light, expectedLight, `${expectedName}: unexpected light/dark classification`);
}

const userThemesDir = path.join(process.env.HERDR_APP_HOME || path.join(os.homedir(), '.config', 'herdr-app'), 'themes');
const userThemes = loadJsonThemes(userThemesDir, 'user');
const ALL_THEMES = [...BUILTIN_THEMES, ...repoThemes, ...userThemes];

// Color-recording element & widget mocks
const colorEvents = [];
function recordColor(prop, value, ctxLabel) {
  colorEvents.push({ prop, value, ctxLabel });
}

function makeElement(tag = 'div', ctxLabel = 'root') {
  const node = { tag, attrs: {}, _children: [], events: {} };
  const proxy = new Proxy(node, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (prop === 'then') return undefined;
      if (prop === 'child') return (c) => { if (c != null) target._children.push(c); return proxy; };
      if (prop === 'children') return (cs) => { for (const c of cs ?? []) if (c != null) target._children.push(c); return proxy; };
      if (prop === 'when') return (cond, fn) => (cond ? fn(proxy) : proxy);
      if (prop === 'hover') {
        return (fn) => {
          if (typeof fn === 'function') fn(makeElement('hover', `${ctxLabel}:hover`));
          return proxy;
        };
      }
      if (prop === 'content') {
        return (c) => { if (c != null) target._children.push(c); return proxy; };
      }
      if (String(prop).startsWith('on_')) {
        return (...args) => {
          const fn = args.find(a => typeof a === 'function');
          const key = args.length > 1 && typeof args[0] === 'string' ? `${prop}_${args[0]}` : prop;
          if (fn) target.events[key] = fn;
          return proxy;
        };
      }
      return (...args) => {
        const val = args.length <= 1 ? (args[0] ?? true) : args;
        if (prop === 'bg' || prop === 'text_color' || prop === 'border_color') {
          recordColor(prop, val, ctxLabel);
        }
        target.attrs[prop] = val;
        return proxy;
      };
    },
  });
  return proxy;
}

let activeTheme = ALL_THEMES[0];
let activeLayoutName = 'PA-Advanced';
let activeLang = 'ru';
let activeProps = { role: 'status' };
const sharedState = new Map([
  ['space.colors', { s1: 'ansi4', s2: 'ansi1' }],
  ['prodsovet.limits.v1', {
    fetchedAt: Date.now(),
    claude: { '5h': { used: 42, resets: Date.now() / 1000 + 3600 }, '7d': { used: 85, resets: Date.now() / 1000 + 86400 } },
    codex: { '5h': { used: 10, resets: Date.now() / 1000 + 7200 }, '7d': { used: 60, resets: Date.now() / 1000 + 172800 } },
    antigravity: { '5h': { used: 0, resets: Date.now() / 1000 + 1800 }, '7d': { used: 5, resets: Date.now() / 1000 + 259200 } },
    providers: {
      closerouter: { balance: 12.5, D: { cost: 1.2, prompt_tokens: 1500, completion_tokens: 300, requests: 4 }, '7D': { cost: 5.0 }, '30D': { cost: 18.0 } },
    },
  }],
  ['prodsovet.limitsCollapsed', false],
  ['files.clipboard', { path: '/repo/README.md', on: null, cut: false }],
  ['projects.view.v1', 'projects'],
]);
const storage = new Map();
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'herdr-theme-matrix-'));
const repoDir = path.join(temp, 'repo');
fs.mkdirSync(repoDir, { recursive: true });
const sampleFile = path.join(repoDir, 'sample.md');
fs.writeFileSync(sampleFile, '# Heading\n\nSome text\n', 'utf8');

const layoutTree = JSON.parse(fs.readFileSync(path.join(root, 'layouts/PA-Advanced.json'), 'utf8'));
const spacesList = [
  { id: 's1', name: 'herdr-app', folder: repoDir, active: true, machine: null, status: 'blocked', branch: 'main', tabs: [{ id: 'tab1', name: '1', active: true, status: 'working' }, { id: 'tab2', name: '2', active: false, status: 'blocked' }, { id: 'tab3', name: '3', active: false, status: 'done' }] },
  { id: 's2', name: '~', folder: os.homedir(), active: false, machine: null, status: 'idle', tabs: [{ id: 'tab4', name: '4', active: false, status: 'idle' }] },
];
const panesList = [
  { pane: 'p1', tab: 'tab1', terminal: 't1', cwd: repoDir, focused: true, status: 'working', title: 'Claude', program: { key: 'claude', name: 'Claude Code', agent: true } },
  { pane: 'p2', tab: 'tab2', terminal: 't2', cwd: repoDir, focused: false, status: 'blocked', title: 'Codex', program: { key: 'codex', name: 'Codex', agent: true } },
  { pane: 'p3', tab: 'tab3', terminal: 't3', cwd: repoDir, focused: false, status: 'done', title: 'Agy', program: { key: 'antigravity', name: 'Antigravity', agent: true } },
  { pane: 'p4', tab: 'tab4', terminal: 't4', cwd: os.homedir(), focused: false, status: null, title: 'zsh', program: { key: 'zsh', name: 'zsh', shell: true } },
];
const terminalsList = [
  { address: 't1', state: 'live', cwd: repoDir, status: 'working', turn: 1, created_ms: 1000, program: { key: 'claude', name: 'Claude Code', agent: true }, labels: {} },
  { address: 't2', state: 'live', cwd: repoDir, status: 'blocked', turn: 2, created_ms: 1001, status_ms: 2000, program: { key: 'codex', name: 'Codex', agent: true }, labels: {}, report: { msg: 'Permission required' } },
  { address: 't3', state: 'live', cwd: repoDir, status: 'done', turn: 3, created_ms: 1002, program: { key: 'antigravity', name: 'Antigravity', agent: true }, labels: {} },
  { address: 't3-sub', state: 'live', parent: 't3', cwd: repoDir, status: 'working', created_ms: 1003, program: { key: 'shell', name: 'shell', shell: true }, labels: {} },
  { address: 't4', state: 'live', cwd: os.homedir(), status: null, created_ms: 1004, program: { key: 'zsh', name: 'zsh', shell: true }, labels: {} },
];
const agentsList = [
  { address: 't1', pane: 'p1', space: 's1', space_name: 'herdr-app', tab: 'tab1', tab_index: 0, tab_name: '1', status: 'working', focused: true, seq: 1, program: { key: 'claude', name: 'Claude Code', agent: true } },
  { address: 't2', pane: 'p2', space: 's1', space_name: 'herdr-app', tab: 'tab2', tab_index: 1, tab_name: '2', status: 'blocked', focused: false, seq: 2, since: 2000, program: { key: 'codex', name: 'Codex', agent: true } },
  { address: 't3', pane: 'p3', space: 's1', space_name: 'herdr-app', tab: 'tab3', tab_index: 2, tab_name: '3', status: 'done', focused: false, seq: 3, program: { key: 'antigravity', name: 'Antigravity', agent: true } },
];

let currentRenderLabel = 'init';
const host = {
  agents: () => agentsList.map(a => ({ ...a })),
  panes: () => panesList.map(p => ({ ...p })),
  terminals: () => terminalsList.map(t => ({ ...t })),
  spaces: () => spacesList.map(s => ({ ...s, tabs: s.tabs.map(t => ({ ...t })) })),
  machines: () => [{ name: null, layout: 'ready' }],
  focused: () => ({ space: 's1', tab: 'tab1', pane: 'p1', terminal: 't1', agent: 't1', cwd: repoDir }),
  props: () => activeProps,
  layout: () => layoutTree,
  window: () => ({ active: true, visible: true, platform: 'linux', titlebar: 'none', buttons: true, maximized: false, fullscreen: false }),
  home: () => os.homedir(),
  appHome: () => root,
  checking: () => true,
  shared: (k) => (k === 'layout' ? activeLayoutName : k === 'ui.lang' ? activeLang : sharedState.get(k)),
  setShared: (k, v) => sharedState.set(k, v),
  theme: () => activeTheme.colors,
  themes: () => ALL_THEMES,
  settings: () => ({
    dark: !activeTheme.light,
    zoom: 1,
    font_family: 'JetBrains Mono',
    theme_dark: activeTheme.light ? 'PA-Advanced-Night' : activeTheme.name.replace(/^(?:repo|user):/, ''),
    theme_light: activeTheme.light ? activeTheme.name.replace(/^(?:repo|user):/, '') : 'PA-Advanced-Day',
  }),
  keys: () => [{ section: 'global', keys: 'cmd-k', action: 'app.palette' }],
  knownAgents: async () => [
    { key: 'claude', name: 'Claude Code', installed: true, run: ['claude'] },
    { key: 'codex', name: 'Codex', installed: true, run: ['codex'] },
    { key: 'gemini', name: 'Gemini CLI', installed: true, run: ['gemini'] },
  ],
  run: () => null,
  notify: () => null,
  playSound: () => null,
  openOverlay: () => null,
  closeOverlay: () => null,
  setAgentOrder: () => null,
  pickFolder: async () => null,
  watchFolder: () => Object.assign(new Promise(() => {}), { cancel() {} }),
  readTextFile: async (p) => (p === sampleFile ? '# Hello\n' : null),
  writeTextFile: async () => null,
  nextCommand: () => new Promise(() => {}),
  exec: async () => ({ code: 1, stdout: '', stderr: '' }),
  hc: async () => ({ code: 1, stdout: '', stderr: '' }),
  terminalRows: () => null,
};

const gpuiKit = {
  View: class {},
  div: () => makeElement('div', currentRenderLabel),
  svg: (p) => makeElement('svg', currentRenderLabel).path(p),
  image: (p) => makeElement('image', currentRenderLabel).path(p),
};

let rendering = false;

const stateFactory = (extra = {}) => ({
  new(opts) {
    if (rendering) throw Error('InputState.new(...) cannot run during render; create state in init() or in an event handler and keep it on the view');
    if (opts?.syntax) {
      for (const [k, v] of Object.entries(opts.syntax)) recordColor(`editor.syntax.${k}`, v, `${currentRenderLabel}:editor`);
    }
    return { value: () => '', set_value() {}, set_loading() {}, set_selected_range() {}, focus() {}, release() {}, on() {}, ...extra };
  },
});

const gpuiBase = {
  v_flex: () => makeElement('v_flex', currentRenderLabel),
  h_flex: () => makeElement('h_flex', currentRenderLabel),
  v_virtual_list: (_id, count, _h, _k, fn) => { fn({ start: 0, end: Math.min(count, 3) }); return makeElement('v_virtual_list', currentRenderLabel); },
  InputState: stateFactory(),
  TextareaState: stateFactory(),
  EditorState: stateFactory(),
  Input: { new: () => makeElement('Input', currentRenderLabel) },
  Textarea: { new: () => makeElement('Textarea', currentRenderLabel) },
  Editor: { new: () => makeElement('Editor', currentRenderLabel) },
  TextView: { markdown: () => makeElement('TextView', currentRenderLabel) },
  Popup: { new: () => makeElement('Popup', currentRenderLabel) },
  Scrollbar: { vertical: () => makeElement('Scrollbar', currentRenderLabel) },
  ScrollHandle: { new: () => ({ scroll_to_item() {}, offset: () => ({ x: 0, y: 0 }) }) },
  set_theme: (cfg) => {
    if (cfg?.tokens?.colors) {
      for (const [k, v] of Object.entries(cfg.tokens.colors)) {
        if (v != null) recordColor(`set_theme.${k}`, v, `${currentRenderLabel}:set_theme`);
      }
    }
  },
};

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
}
synthetic('herdr', host);
synthetic('gpui-kit', gpuiKit);
synthetic('gpui-base', gpuiBase);

const loading = new Map();
async function linkModule(file) {
  if (cache.has(file)) return cache.get(file);
  const abs = path.resolve(file);
  if (cache.has(abs)) return cache.get(abs);
  if (loading.has(abs)) return loading.get(abs);
  const p = (async () => {
    const m = new vm.SourceTextModule(fs.readFileSync(abs, 'utf8'), { context: ctx, identifier: abs });
    await m.link((spec, ref) => linkModule(spec.startsWith('.') ? path.resolve(path.dirname(ref.identifier), spec) : spec));
    cache.set(abs, m);
    return m;
  })();
  loading.set(abs, p);
  return p;
}
async function load(file) {
  const m = await linkModule(file);
  await m.evaluate();
  return m;
}

const prodsovetMain = (await load(path.join(root, 'mods/prodsovet/main.js'))).namespace;
const limitsMod = (await load(path.join(root, 'mods/prodsovet/limits-ui.js'))).namespace;
const agentsMod = (await load(path.join(root, 'mods/prodsovet/agents.js'))).namespace;
const spacesMod = (await load(path.join(root, 'mods/prodsovet/spaces.js'))).namespace;
const pickerMod = (await load(path.join(root, 'mods/prodsovet/picker.js'))).namespace;
const openProjectMod = (await load(path.join(root, 'mods/prodsovet/open-project.js'))).namespace;
const githubMod = (await load(path.join(root, 'mods/prodsovet/github.js'))).namespace;
const issuesMod = (await load(path.join(root, 'mods/prodsovet/issues.js'))).namespace;
const changesMod = (await load(path.join(root, 'mods/prodsovet/changes.js'))).namespace;
const tooltipMod = (await load(path.join(root, 'mods/prodsovet/needs-tooltip.js'))).namespace;
const fileTabsMod = (await load(path.join(root, 'mods/prodsovet/file-tabs.js'))).namespace;
const newMenuMod = (await load(path.join(root, 'mods/prodsovet/file-new-menu.js'))).namespace;
const tabMenuMod = (await load(path.join(root, 'mods/prodsovet/file-tab-menu.js'))).namespace;
const subMenuMod = (await load(path.join(root, 'mods/prodsovet/sub-menu.js'))).namespace;
const renameMod = (await load(path.join(root, 'mods/prodsovet/session-rename.js'))).namespace;
const paletteMod = (await load(path.join(root, 'mods/prodsovet/palette.js'))).namespace;
const spaceColorsMod = (await load(path.join(root, 'mods/prodsovet/space-colors.js'))).namespace;
const fsMod = (await load(path.join(root, 'mods/prodsovet/filesystem.js'))).namespace;
const filesMod = (await load(path.join(root, 'mods/my-files/main.js'))).namespace;
const fileDialogsMod = (await load(path.join(root, 'mods/my-files/dialogs.js'))).namespace;
const fileTabMod = (await load(path.join(root, 'mods/file-tab/main.js'))).namespace;
const mdPreviewMod = (await load(path.join(root, 'mods/file-tab/md-preview.js'))).namespace;
const findMod = (await load(path.join(root, 'mods/find/main.js'))).namespace;
const forkMod = (await load(path.join(root, 'mods/session_fork/main.js'))).namespace;

const cx = {
  focus_handle: () => ({ focus() {} }),
  notify() {},
  stop_propagation() {},
  theme: () => ({ appearance: activeTheme.light ? 'light' : 'dark', colors: { accent: activeTheme.colors.accent ?? '#000000' }, spacing: {}, radius: {} }),
  timer: { after: () => ({ cancel() {} }), every: () => ({ cancel() {} }) },
  spawn: () => ({ cancel() {} }),
};

function renderView(view, ...args) {
  rendering = true;
  try { return view.render(...args); } finally { rendering = false; }
}

function renderAllViews(themeName, profileName) {
  activeLayoutName = profileName;
  const ProdSovet = prodsovetMain.default;

  // 1. LIMITS
  currentRenderLabel = `${themeName}/${profileName}/limits`;
  const lim = new limitsMod.LimitsView();
  lim.init({}, cx);
  renderView(lim, cx);
  lim.collapsed = true;
  renderView(lim, cx);

  // 2. SESSIONS & PROJECTS & ARCHIVE
  for (const viewMode of ['projects', 'sessions', 'archive']) {
    sharedState.set('projects.view.v1', viewMode);
    currentRenderLabel = `${themeName}/${profileName}/agents-${viewMode}`;
    activeProps = { role: profileName === 'PA-Advanced' ? 'projects' : 'agents' };
    const ag = new agentsMod.Agents();
    ag.init(activeProps, cx);
    renderView(ag, cx);
    if (viewMode === 'projects') {
      activeProps = { role: 'agents', sortMenu: true };
      renderView(ag, cx);
    }
  }
  sharedState.set('projects.view.v1', 'projects');

  // 3. Status, Brand, PaneHead, Toast
  for (const [role, p] of [
    ['status', { role: 'status' }],
    ['brand', { role: 'brand' }],
    ['pane-claude', { pane: 'p1', terminal: 't1' }],
    ['pane-agy', { pane: 'p3', terminal: 't3' }],
    ['toast', { title: 'Test', body: 'Message', level: 'error', overlay: 'ov1' }],
  ]) {
    currentRenderLabel = `${themeName}/${profileName}/${role}`;
    activeProps = p;
    const mod = new ProdSovet();
    mod.init(p, cx);
    renderView(mod, cx);
  }

  // 4. Tabs, Spaces, Picker, Menus
  currentRenderLabel = `${themeName}/${profileName}/tabs`;
  activeProps = { role: 'tabs' };
  const tabs = new fileTabsMod.default();
  tabs.init({}, cx);
  renderView(tabs, cx);

  currentRenderLabel = `${themeName}/${profileName}/spaces`;
  const spaces = new spacesMod.Spaces();
  spaces.init({}, cx);
  renderView(spaces, cx);

  currentRenderLabel = `${themeName}/${profileName}/picker`;
  activeProps = { role: 'picker', overlay: 'ov1' };
  const picker = new pickerMod.Picker();
  picker.init({}, cx);
  renderView(picker, cx);

  currentRenderLabel = `${themeName}/${profileName}/new-menu`;
  activeProps = { role: 'new-menu', overlay: 'ov1', space: 's1' };
  const newMenu = new newMenuMod.default();
  newMenu.init({}, cx);
  newMenu.agents = [
    { key: 'claude', name: 'Claude Code', installed: true, run: ['claude'] },
    { key: 'codex', name: 'Codex', installed: false, run: ['codex'] },
  ];
  renderView(newMenu, cx);

  currentRenderLabel = `${themeName}/${profileName}/tab-menu`;
  activeProps = { role: 'tab-menu', overlay: 'ov1', target: { id: 'tab1', space: 's1' } };
  const tabMenu = new tabMenuMod.default();
  tabMenu.init({}, cx);
  renderView(tabMenu, cx);

  currentRenderLabel = `${themeName}/${profileName}/sub-menu`;
  activeProps = { role: 'sub-menu', overlay: 'ov1', terminal: 't3-sub', allowDetach: true };
  const subMenu = new subMenuMod.default();
  subMenu.init({}, cx);
  renderView(subMenu, cx);

  currentRenderLabel = `${themeName}/${profileName}/session-rename`;
  activeProps = { role: 'rename-session', overlay: 'ov1', address: 't1', currentName: 'Test' };
  const renameView = new renameMod.RenameSession();
  renameView.init({}, cx);
  renderView(renameView, cx);

  // 5. OPEN PROJECT
  currentRenderLabel = `${themeName}/${profileName}/open-project`;
  activeProps = { role: 'open-project', overlay: 'ov1' };
  const openProj = new openProjectMod.default();
  openProj.init({}, cx);
  openProj.agents = [
    { key: 'claude', name: 'Claude Code', installed: true, run: ['claude'] },
    { key: 'codex', name: 'Codex', installed: true, run: ['codex'] },
  ];
  openProj.loading = false;
  openProj.error = 'Sample error';
  openProj.roleDraft.set('claude', { roles: ['orchestrator'], none: false, models: {}, asDefault: true });
  renderView(openProj, cx);

  // 6. GitHub, Issues, Changes
  currentRenderLabel = `${themeName}/${profileName}/github`;
  const gh = new githubMod.GitHub();
  gh.init({}, cx);
  gh.data = {
    root: repoDir, repo: { nameWithOwner: 'org/repo', url: 'https://github.com/org/repo' },
    branch: 'feat/test', ahead: 2, behind: 1, subject: 'commit msg', when: new Date().toISOString(),
    current: { number: 10, title: 'PR', url: 'https://github.com/org/repo/pull/10', isDraft: false, reviewDecision: 'APPROVED', statusCheckRollup: [{ conclusion: 'SUCCESS' }] },
    createdBy: [], needsReview: [], others: [],
    runs: [{ status: 'completed', conclusion: 'failure', workflowName: 'CI', headBranch: 'main', url: 'https://github.com', createdAt: new Date().toISOString() }],
    issues: [{ number: 5, title: 'Issue', url: 'https://github.com', updatedAt: new Date().toISOString() }],
  };
  renderView(gh, cx);

  currentRenderLabel = `${themeName}/${profileName}/issues`;
  const iss = new issuesMod.Issues();
  iss.init({}, cx);
  iss.repo = { nameWithOwner: 'org/repo', hasIssuesEnabled: true };
  iss.list = [{ number: 1, title: 'Bug', state: 'OPEN', updatedAt: new Date().toISOString(), labels: [{ name: 'bug', color: 'ff0000' }], assignees: [{ login: 'dev' }] }];
  iss.labels = [{ name: 'bug', color: 'ff0000' }];
  iss.note = 'Sample note';
  renderView(iss, cx);
  iss.view = 'issue';
  iss.issue = { number: 1, title: 'Bug', body: '# Title\nBody', state: 'OPEN', createdAt: new Date().toISOString(), author: { login: 'dev' }, labels: iss.labels, assignees: [], comments: [{ author: { login: 'rev' }, createdAt: new Date().toISOString(), body: 'LGTM' }] };
  renderView(iss, cx);
  iss.view = 'form';
  renderView(iss, cx);

  currentRenderLabel = `${themeName}/${profileName}/changes`;
  const chg = new changesMod.Changes();
  chg.init({}, cx);
  chg.root = repoDir;
  chg.files = [{ path: 'src/app.js', status: 'M', add: 3, del: 1 }, { path: 'new.md', status: 'A', add: 5, del: 0 }];
  chg.open = 'src/app.js';
  chg.setLines(['@@ -1,1 +1,2 @@', '-old', '+new']);
  renderView(chg, cx);

  // 7. Tooltip
  currentRenderLabel = `${themeName}/${profileName}/tooltip`;
  const tip = new tooltipMod.NeedsYouTooltip();
  tip.openKey = 'card:t2';
  tip.currentText = 'Allow tool?';
  tip.wrap(activeTheme.colors, 'tip-1', makeElement('div', currentRenderLabel), 'card:t2');

  // 8. my-files, file-tab, md-preview, find, session_fork
  currentRenderLabel = `${themeName}/${profileName}/my-files`;
  activeProps = {};
  const files = new filesMod.default();
  files.init({}, cx);
  files.root = repoDir;
  files.entries.set('', [{ name: 'src', dir: true }, { name: 'README.md', dir: false }, { name: 'app.js', dir: false }]);
  files.sel = 'app.js';
  renderView(files, cx);

  currentRenderLabel = `${themeName}/${profileName}/my-files-dialog`;
  activeProps = { overlay: 'ov1', target: { path: sampleFile, dir: false, on: null, space: 's1', action: 'rename' } };
  const fmenu = new fileDialogsMod.FileMenu();
  fmenu.init({}, cx);
  renderView(fmenu, cx);
  const fdialog = new fileDialogsMod.FileDialog();
  fdialog.init({}, cx);
  fdialog.error = 'Sample error';
  renderView(fdialog, cx);

  currentRenderLabel = `${themeName}/${profileName}/file-tab`;
  activeProps = { file: sampleFile, on: null, space: 's1' };
  const ftab = new fileTabMod.default();
  ftab.init({}, cx);
  ftab.editable = true;
  ftab.code = gpuiBase.EditorState.new(ftab.editorOptions());
  ftab.openMenu = true;
  ftab.applySelection(cx, true);
  renderView(ftab, cx);

  currentRenderLabel = `${themeName}/${profileName}/md-preview`;
  const mdp = new mdPreviewMod.MdPreview(repoDir, false);
  mdp.cache.set('v:clip.mp4', { state: 'ready', rel: 'data/md-preview/clip-frame.jpg', w: 640, h: 360 });
  mdp.cache.set('i:img.png', { state: 'loading' });
  renderView(mdp, '![pic](img.png)\n\n![vid](clip.mp4)\n', cx);

  currentRenderLabel = `${themeName}/${profileName}/find`;
  activeProps = { overlay: 'ov1' };
  const find = new findMod.default();
  find.init({}, cx);
  find.root = repoDir;
  find.files = ['app.js', 'README.md'];
  renderView(find, cx);

  currentRenderLabel = `${themeName}/${profileName}/session-fork`;
  activeProps = {};
  const fork = new forkMod.default();
  fork.init({}, cx);
  renderView(fork, cx);
}

function srgbLuminance(hex) {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const ch = v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

function contrastRatio(a, b) {
  const la = srgbLuminance(a);
  const lb = srgbLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

let passed = 0;
try {
  for (const th of ALL_THEMES) {
    activeTheme = th;
    colorEvents.length = 0;
    for (const profile of ['PA-Advanced', 'PA-Light']) {
      renderAllViews(th.name, profile);
    }
    assert.ok(colorEvents.length > 100, `${th.name}: expected many color attributes rendered`);
    for (const ev of colorEvents) {
      assert.equal(typeof ev.value, 'string', `${th.name} [${ev.ctxLabel}] ${ev.prop} expected string, got ${typeof ev.value} (${String(ev.value)})`);
      assert.match(ev.value, HEX_COLOR_RE, `${th.name} [${ev.ctxLabel}] ${ev.prop} invalid color literal: ${JSON.stringify(ev.value)}`);
    }

    // Check non-PA themes do not activate PA-Night terminal pane tinting and produce valid space/kind colors
    const shortName = th.name.replace(/^(?:repo|user):/, '');
    if (!shortName.startsWith('PA-')) {
      assert.equal(paletteMod.panePalette(layoutTree, { app: 'codex', status: 'working' }, !th.light), null, `${th.name}: panePalette should stay disabled`);
    }
    const st = fsMod.safeTheme(th.colors);
    const REQUIRED_KEYS = [
      'background', 'surface', 'canvas', 'chrome', 'popover', 'raised', 'hover', 'selected',
      'border', 'input', 'foreground', 'muted', 'dim', 'accent', 'accent_foreground',
      'solid', 'solid_foreground', 'selection', 'working', 'blocked', 'done', 'idle', 'unknown',
      ...Array.from({ length: 16 }, (_, i) => `ansi${i}`),
    ];
    for (const k of REQUIRED_KEYS) {
      assert.match(st[k] ?? '', HEX_COLOR_RE, `${th.name}: safeTheme.${k} must be valid hex`);
    }
    if (th.name.startsWith('repo:')) {
      const termRatio = contrastRatio(th.terminalForeground, th.terminalBackground);
      assert.ok(termRatio >= 4.5, `${th.name}: terminal foreground ${th.terminalForeground} on background ${th.terminalBackground} contrast ${termRatio.toFixed(2)} < 4.5`);
      for (const bgKey of ['canvas', 'chrome', 'background', 'surface', 'popover', 'raised', 'hover', 'selected']) {
        const ratio = contrastRatio(st.foreground, st[bgKey]);
        assert.ok(ratio >= 4.5, `${th.name}: foreground ${st.foreground} on ${bgKey} ${st[bgKey]} contrast ${ratio.toFixed(2)} < 4.5`);
      }
      assert.ok(contrastRatio(st.muted, st.background) >= 4.5, `${th.name}: muted on background contrast < 4.5`);
      assert.ok(contrastRatio(st.accent_foreground, st.accent) >= 4.5, `${th.name}: accent_foreground on accent contrast < 4.5`);
      assert.ok(contrastRatio(st.solid_foreground, st.solid) >= 4.5, `${th.name}: solid_foreground on solid contrast < 4.5`);
    }
    for (const kind of ['folder', 'code', 'text', 'data', 'media', 'file']) {
      assert.match(fsMod.kindColor(st, kind), HEX_COLOR_RE, `${th.name}: kindColor(${kind})`);
    }
    for (const sp of spacesList) {
      const tileBg = spaceColorsMod.spaceColor(st, sp);
      const tileFg = fsMod.contrastText(st, tileBg);
      assert.match(tileBg, HEX_COLOR_RE, `${th.name}: spaceColor`);
      assert.match(tileFg, HEX_COLOR_RE, `${th.name}: contrastText`);
      assert.notEqual(tileBg.toLowerCase(), tileFg.toLowerCase(), `${th.name}: tile text must differ from background`);
    }
    console.log(`ok ${++passed} - theme ${th.name} (${th.light ? 'light' : 'dark'}): ${colorEvents.length} color attrs validated`);
  }
  console.log(`${passed} theme matrix tests passed (${ALL_THEMES.length} themes across PA-Advanced and PA-Light)`);
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
