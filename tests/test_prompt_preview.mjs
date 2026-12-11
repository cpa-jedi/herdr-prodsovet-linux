import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const P = await import(path.join(root, 'mods/prodsovet/prompt-preview.js'));

let n = 0;
async function test(name, fn) {
  await fn();
  console.log(`ok ${++n} - ${name}`);
}

// ── Pure prompt-preview.js tests ──

await test('extracts Claude Code bash permission without earlier prose and masks secrets', () => {
  const screen = [
    'Earlier assistant narration that should not appear',
    '╭──────────────────────────────────────────────────────╮',
    '│ Bash command                                         │',
    '│                                                      │',
    '│   curl -H "Authorization: Bearer supersecret12345" \\ │',
    '│     https://api.example.com/v1/items                 │',
    '│                                                      │',
    '│ Do you want to proceed?                              │',
    '│ ❯ 1. Yes                                             │',
    '│   2. Yes, and don\'t ask again                        │',
    '│   3. No                                              │',
    '╰──────────────────────────────────────────────────────╯',
    'Esc to cancel · Tab to amend',
  ].join('\n');

  const ru = P.formatPromptPreview(screen, { lang: 'ru', maxChars: 160 });
  assert.match(ru, /^Разрешить: curl -H "Authorization: Bearer \*\*\*"/);
  assert.doesNotMatch(ru, /supersecret12345/);
  assert.doesNotMatch(ru, /Earlier assistant narration/);

  const en = P.formatPromptPreview(screen, { lang: 'en', maxChars: 160 });
  assert.match(en, /^Allow: curl -H "Authorization: Bearer \*\*\*"/);
});

await test('extracts Claude Code question prompt and strips footer hints', () => {
  const screen = [
    'Which database driver should we use for tests?',
    '❯ 1. sqlite3 (Recommended)',
    '  2. better-sqlite3',
    '  3. Type something.',
    'Enter to select · ↑/↓ to navigate · Esc to cancel',
  ].join('\n');

  assert.equal(
    P.formatPromptPreview(screen, { lang: 'ru', maxChars: 160 }),
    'Вопрос: Which database driver should we use for tests?',
  );
  assert.equal(
    P.formatPromptPreview(screen, { lang: 'en', maxChars: 160 }),
    'Question: Which database driver should we use for tests?',
  );
});

await test('extracts Agy permission and clarification question prompts', () => {
  const agyPerm = [
    'Run command',
    'npm test -- tests/test_waiting.mjs',
    'Allow once',
    'Allow for session',
    'Deny',
  ].join('\n');
  assert.equal(
    P.formatPromptPreview(agyPerm, { lang: 'ru', maxChars: 160 }),
    'Разрешить: npm test -- tests/test_waiting.mjs',
  );

  const agyQuestion = [
    'Target branch for cherry-pick?',
    '1. local',
    '2. main',
  ].join('\n');
  assert.equal(
    P.formatPromptPreview(agyQuestion, { lang: 'ru', maxChars: 160 }),
    'Вопрос: Target branch for cherry-pick?',
  );
});

await test('extracts Hermes approval and question prompts', () => {
  const hermesApprove = [
    'Approve command:',
    '  API_KEY=mysecretvalue123 python3 deploy.py --token tok987654321',
    '[Allow once]  [Allow always]  [Deny]',
  ].join('\n');
  const got = P.formatPromptPreview(hermesApprove, { lang: 'ru', maxChars: 160 });
  assert.equal(got, 'Разрешить: API_KEY=*** python3 deploy.py --token ***');
  assert.doesNotMatch(got, /mysecretvalue123|tok987654321/);

  const hermesInline = [
    'Command: rm -rf ./build',
    'Proceed? [y/N]',
  ].join('\n');
  assert.equal(
    P.formatPromptPreview(hermesInline, { lang: 'ru', maxChars: 160 }),
    'Разрешить: rm -rf ./build',
  );

  const hermesQuestion = [
    'Question: Provide environment name?',
    '> ',
  ].join('\n');
  assert.equal(
    P.formatPromptPreview(hermesQuestion, { lang: 'ru', maxChars: 160 }),
    'Вопрос: Provide environment name?',
  );
});

await test('puts command first before description/warning in Claude Code and Agy permission prompts', () => {
  const claudeWithWarning = [
    '│ Bash command                                                        │',
    '│                                                                     │',
    '│   ls -la "$TARGET_DIR"                                              │',
    '│   List target directory contents                                    │',
    '│                                                                     │',
    "│ A variable in this command can't be checked before it runs;         │",
    '│ under the read block (permissions.blockReadsOutsideWorkingDirectories) │',
    '│ a command and the shell parser cannot analyze the target paths.     │',
    '│                                                                     │',
    '│ Do you want to proceed?                                             │',
    '│ ❯ 1. Yes                                                            │',
    '│   2. Yes, and don\'t ask again                                       │',
    '│   3. No                                                             │',
  ].join('\n');

  const shortPreview = P.formatPromptPreview(claudeWithWarning, { lang: 'en', maxChars: 70 });
  assert.match(shortPreview, /^Allow: ls -la "\$TARGET_DIR"/);
  assert.doesNotMatch(shortPreview, /blockReadsOutsideWorkingDirectories/);

  const fullPreview = P.formatPromptPreview(claudeWithWarning, { lang: 'ru', maxChars: 240 });
  assert.match(fullPreview, /^Разрешить: ls -la "\$TARGET_DIR" — List target directory contents — A variable in this command/);

  const agyReqPerm = [
    'Requesting permission for:',
    '  git rebase origin/main',
    'Reason: Replay local feature commits onto latest main',
    'Allow once',
    'Deny',
  ].join('\n');
  assert.equal(
    P.formatPromptPreview(agyReqPerm, { lang: 'en', maxChars: 45 }),
    'Allow: git rebase origin/main — Reason: Repl…',
  );
  assert.equal(
    P.formatPromptPreview(agyReqPerm, { lang: 'ru', maxChars: 160 }),
    'Разрешить: git rebase origin/main — Reason: Replay local feature commits onto latest main',
  );
});

await test('extracts new Claude Code sectioned layout with ╌╌╌╌ dividers and │/┆ borders (with and without description)', () => {
  const newClaude = [
    'Bash command',
    'Shallow-clone reference repositories for reading',
    '',
    '╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌',
    ' │ S=/tmp/scratch; mkdir -p $S/ref && cd $S/ref && git clone -q --depth 1',
    ' │ https://example.com/repo.git sample && git clone -q --depth 1',
    ' │ https://example.com/other.git other 2>&1 | tail -15',
    '╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌',
    ' ┆ Brace expansion; under the read block (permissions.blockReadsOutsideWorkingDirectories) a command',
    ' ┆ the shell parser cannot analyze asks the person',
    '',
    'Do you want to proceed?',
    '❯ 1. Yes',
    '  2. No',
    '↑ 79 more lines',
    'Tab to amend · ctrl+x readline',
  ].join('\n');

  const preview = P.formatPromptPreview(newClaude, { lang: 'en', maxChars: 160 });
  assert.match(preview, /^Allow: Shallow-clone reference repositories for reading — S=\/tmp\/scratch; mkdir -p \$S\/ref && cd \$S\/ref && git clone -q --depth 1 https:\/\/example\.com\/repo\.git/);
  assert.doesNotMatch(preview, /[─━╌╍┄┅┈┉│┃┆┇┊┋╎╏▏║]/);
  assert.doesNotMatch(preview, /blockReadsOutsideWorkingDirectories/);

  // Long maxChars includes warning after the joined command
  const full = P.formatPromptPreview(newClaude, { lang: 'ru', maxChars: 500 });
  assert.match(full, /^Разрешить: Shallow-clone reference repositories for reading — S=\/tmp\/scratch.*tail -15 — Brace expansion; under the read block/);

  // Without description: goes straight to the joined command
  const noDesc = [
    'Bash command',
    '┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄',
    ' ┊ npm ci &&',
    ' ╎ npm test',
    'Do you want to proceed?',
    '❯ 1. Yes',
    '  2. No',
  ].join('\n');
  assert.equal(
    P.formatPromptPreview(noDesc, { lang: 'en', maxChars: 160 }),
    'Allow: npm ci && npm test',
  );

  // Scrolled tall command where header scrolled off the top
  const scrolled = [
    ' │ cat > NOTICE.md <<\'EOF\'',
    ' │ uv sync -q 2>&1 | tail -15',
    '╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌',
    ' │ Parser skipped input due to heredoc',
    ' │ (permissions.blockReadsOutsideWorkingDirectories)',
    'Do you want to proceed?',
    '❯ 1. Yes',
    '  2. No',
    '↑ 79 more lines',
  ].join('\n');
  const scrolledPreview = P.formatPromptPreview(scrolled, { lang: 'en', maxChars: 90 });
  assert.match(scrolledPreview, /^Allow: cat > NOTICE\.md <<'EOF' uv sync -q 2>&1 \| tail -15/);
  assert.doesNotMatch(scrolledPreview, /╌/);

  // Line/dot/border-only lines are filtered out
  assert.deepEqual(
    P.cleanScreenLines('───\n╌╌╌\n┄┄┄\n---\n···...\n ▏ actual line\n ┃ second'),
    ['actual line', 'second'],
  );
});

await test('generic fallback, empty screen fallback, secret masking, and ellipsis truncation', () => {
  const generic = ['Compiling crate core...', 'Waiting for user input in /work/app/src/main.js'].join('\n');
  assert.equal(P.formatPromptPreview(generic, { lang: 'ru', maxChars: 160 }), generic);

  assert.equal(
    P.formatPromptPreview('   \n  \n', { lang: 'ru', fallbackMsg: 'Needs approval' }),
    'Needs approval',
  );
  assert.equal(
    P.formatPromptPreview('', { lang: 'ru', fallbackMsg: null }),
    'Ждёт ответа',
  );
  assert.equal(
    P.formatPromptPreview('', { lang: 'en', fallbackMsg: '' }),
    'Needs your input',
  );

  const secretSamples = [
    'MY_TOKEN=abc123456',
    'GITHUB_KEY: "secret_val"',
    "DB_PASSWORD='p@ss'",
    'APP_SECRET=topsecret',
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature123',
    '0123456789abcdef0123456789abcdef01234567',
    'QWxhZGRpbjpvcGVuIHNlc2FtZQ==',
    'path /work/app/src/main.js sha e8cb563',
  ].join(' ');
  const masked = P.maskSecrets(secretSamples);
  assert.doesNotMatch(masked, /abc123456|secret_val|p@ss|topsecret|eyJ|0123456789abcdef0123456789abcdef|QWxhZGRpb/);
  assert.match(masked, /MY_TOKEN=\*\*\*/);
  assert.match(masked, /GITHUB_KEY:\*\*\*/);
  assert.match(masked, /DB_PASSWORD=\*\*\*/);
  assert.match(masked, /APP_SECRET=\*\*\*/);
  assert.match(masked, /\/work\/app\/src\/main\.js/);
  assert.match(masked, /e8cb563/);

  const long = P.truncateText('Разрешить: ' + 'x'.repeat(200), 30);
  assert.equal(Array.from(long).length, 30);
  assert.ok(long.endsWith('…'));
});

// ── Host-mocked tests for user-config.js, needs-tooltip.js, and agents.js ──

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'herdr-needs-tip-'));
const state = new Map([['layout', 'PA-Advanced'], ['ui.lang', 'ru']]);
const storage = new Map();
const disk = new Map();
const writeCalls = [];
let nowMs = 10000;
let windowActive = true;
let sidebarWidth = 280;
let sp = [{ id: 's1', name: 'app', active: true, folder: '/work/app', machine: null, tabs: [{ id: 'tab1', index: 1, name: '1', named: false, active: true }] }];
let ps = [{ pane: 'p1', terminal: 'a1', tab: 'tab1', title: 'Claude', program: { key: 'claude', name: 'Claude Code', agent: true }, cwd: '/work/app', focused: false }];
let ag = [{ address: 'a1', pane: 'p1', space: 's1', space_name: 'app', tab: 'tab1', tab_index: 1, tab_name: '1', status: 'blocked', since: 5000, program: { key: 'claude', name: 'Claude Code', agent: true }, title: 'Claude', pane_name: null, seq: 1, pinned: false, focused: false }];
let ts = [{ address: 'a1', state: 'live', status: 'blocked', report: { app: 'claude-code', state: 'blocked', msg: 'Report fallback' } }];
let rowsByAddr = new Map();
let hcHandler = async () => ({ code: 1, stdout: '', stderr: 'no mock' });
let rowsCalls = 0;
let hcCalls = 0;
let nextTimerId = 0;
const timers = new Map();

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
          if (key === 'on_mouse_down') node.events[`${key}_${args[0]}`] = args.at(-1);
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
  machines: () => [{ name: null, layout: 'ready' }],
  focused: () => ({ space: 's1', tab: 'tab1', pane: 'p1', terminal: 'a1', agent: null }),
  shared: (k) => state.get(k),
  setShared: (k, v) => state.set(k, v),
  home: () => '/home/test',
  appHome: () => temp,
  checking: () => false,
  readTextFile: async (p) => (disk.has(p) ? disk.get(p) : null),
  writeTextFile: async (p, text) => { writeCalls.push({ p, text }); },
  settings: () => ({ dark: true }),
  window: () => ({ active: windowActive, platform: 'linux' }),
  layout: () => ({ id: 'sidebar', size: { px: sidebarWidth } }),
  setAgentOrder: () => {},
  theme,
  run: () => {},
  notify: () => {},
  playSound: () => {},
  openOverlay: () => {},
  closeOverlay: () => {},
  knownAgents: async () => [],
  pickFolder: async () => null,
  keys: () => [],
  exec: async () => ({ code: 1, stdout: '', stderr: '' }),
  hc: async (args) => {
    hcCalls++;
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

const configMod = await load(path.join(root, 'mods/prodsovet/user-config.js'));
await configMod.evaluate();
const tooltipMod = await load(path.join(root, 'mods/prodsovet/needs-tooltip.js'));
await tooltipMod.evaluate();
const agentsMod = await load(path.join(root, 'mods/prodsovet/agents.js'));
await agentsMod.evaluate();

const { parseUserConfig, DEFAULT_USER_CONFIG, userConfig } = configMod.namespace;
const { readTerminalRowsText } = tooltipMod.namespace;
const { Agents } = agentsMod.namespace;

const pendingTasks = [];
function makeCx(stateRef = { notifies: 0 }) {
  const cx = {
    notify() { stateRef.notifies++; },
    stop_propagation() {},
    focus_handle: () => ({ focus() {} }),
    sleep: () => new Promise(() => {}),
    timer: {
      every() { return { cancel() {}, is_done: () => false }; },
      after(ms, fn) {
        const id = ++nextTimerId;
        const rec = { id, ms, fn, cancelled: false, done: false };
        timers.set(id, rec);
        return {
          cancel() { rec.cancelled = true; rec.done = true; },
          is_done: () => rec.done,
        };
      },
    },
    spawn(fn) {
      let done = false;
      let cancelled = false;
      const p = Promise.resolve(fn(cx)).finally(() => { done = true; });
      pendingTasks.push(p);
      return {
        cancel() { cancelled = true; done = true; },
        is_done: () => done || cancelled,
      };
    },
  };
  return cx;
}

async function flushAll() {
  while (pendingTasks.length) {
    const batch = pendingTasks.splice(0);
    await Promise.allSettled(batch);
  }
}

function fireTimer(id) {
  const rec = timers.get(id);
  assert.ok(rec, `timer ${id} exists`);
  if (rec.cancelled) return false;
  rec.done = true;
  rec.fn(makeCx());
  return true;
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

function collectText(node) {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  return (node._children ?? []).map(collectText).join('');
}

const configPath = path.join(temp, 'data/prodsovet/config.json');

try {
  await test('readTerminalRowsText reconstructs empty space cells, wide Cyrillic/emoji/CJK graphemes, and wrapped lines', () => {
    const toCells = (chars) => chars.map((ch) => (ch === '' ? { text: '', wide: false } : { text: ch, wide: [...ch].some((c) => c.codePointAt(0) > 0x2e7f) }));
    rowsByAddr.set('wide-test', [
      {
        cells: toCells(['A', '', 'v', 'a', 'r', 'i', 'a', 'b', 'l', 'e', '']),
        wrapped: true,
      },
      {
        cells: [
          ...toCells(['п', 'р', 'о', 'в', 'е', 'р', 'к', 'а', '', '🚀']),
          { text: '', spacer: true },
          ...toCells(['', '中', '文', '', '', '']),
        ],
        wrapped: false,
      },
    ]);

    const text = readTerminalRowsText('wide-test');
    assert.equal(text, 'A variable проверка 🚀 中文');
    assert.doesNotMatch(text, /Avariable/);
  });

  await test('userConfig parses defaults, invalid JSON, out-of-range bounds, and throttles 2s reload without writing', async () => {
    const plain = (x) => JSON.parse(JSON.stringify(x));
    assert.deepEqual(plain(parseUserConfig(null)), plain(DEFAULT_USER_CONFIG));
    assert.deepEqual(plain(parseUserConfig('{broken')), plain(DEFAULT_USER_CONFIG));
    assert.deepEqual(plain(parseUserConfig('[]')), plain(DEFAULT_USER_CONFIG));
    assert.deepEqual(
      plain(parseUserConfig(JSON.stringify({ needsYouTooltipDelayMs: -10, needsYouTooltipMaxChars: 0 }))),
      plain(DEFAULT_USER_CONFIG),
    );
    assert.deepEqual(
      plain(parseUserConfig(JSON.stringify({ needsYouTooltipDelayMs: 99999, needsYouTooltipMaxChars: 5 }))),
      { needsYouTooltipDelayMs: 5000, needsYouTooltipMaxChars: 20 },
    );

    const cx = makeCx();
    await userConfig.refresh(cx, { force: true });
    assert.deepEqual(plain(userConfig.get()), { needsYouTooltipDelayMs: 200, needsYouTooltipMaxChars: 160 });

    // Edit on disk -> within 2s throttled, after 2s reloaded
    disk.set(configPath, JSON.stringify({ needsYouTooltipDelayMs: 350, needsYouTooltipMaxChars: 90 }));
    nowMs += 1000;
    userConfig.refreshOnFocus(cx);
    await flushAll();
    assert.equal(userConfig.get().needsYouTooltipDelayMs, 200);

    nowMs += 1500;
    userConfig.refreshOnFocus(cx);
    await flushAll();
    assert.deepEqual(plain(userConfig.get()), { needsYouTooltipDelayMs: 350, needsYouTooltipMaxChars: 90 });
    assert.equal(writeCalls.length, 0);

    // Reset to defaults for UI tests
    disk.delete(configPath);
    nowMs += 3000;
    await userConfig.refresh(cx, { force: true });
  });

  await test('Agents card badge opens after delay via terminalRows, caches, and cancels on early hover exit', async () => {
    const view = new Agents();
    const cx = makeCx();
    view.init({}, cx);
    await flushAll();

    rowsCalls = 0;
    hcCalls = 0;
    rowsByAddr.set('a1', [
      { cells: [...'Bash command'].map((text) => ({ text, wide: false })), wrapped: false },
      { cells: [...'git status '].map((text) => ({ text, wide: false })), wrapped: true },
      { cells: [...'--short'].map((text) => ({ text, wide: false })), wrapped: false },
      { cells: [...'❯ 1. Yes'].map((text) => ({ text, wide: false })), wrapped: false },
    ]);

    let tree = view.render(cx);
    // Rendering never triggers terminalRows or hc
    assert.equal(rowsCalls, 0);
    assert.equal(hcCalls, 0);

    const trig = findById(tree, 'needs-card-trig-a1');
    assert.ok(trig);

    // Hover then leave before 200ms -> timer cancelled, nothing read, popup stays closed
    timers.clear();
    trig.events.on_hover(true, cx);
    assert.equal(timers.size, 1);
    const [t1Id, t1Rec] = [...timers.entries()][0];
    assert.equal(t1Rec.ms, 200);
    trig.events.on_hover(false, cx);
    assert.equal(t1Rec.cancelled, true);
    assert.equal(rowsCalls, 0);
    assert.equal(findById(view.render(cx), 'needs-card-a1').attrs.content, undefined);

    // Hover and let 200ms fire -> reads terminalRows (joins wrapped row) and opens Popup
    timers.clear();
    trig.events.on_hover(true, cx);
    const [t2Id] = [...timers.entries()][0];
    fireTimer(t2Id);
    assert.ok(rowsCalls > 0);
    tree = view.render(cx);
    const popup = findById(tree, 'needs-card-a1');
    assert.ok(popup.attrs.content, 'popup content must open after delay');
    assert.equal(collectText(popup.attrs.content), 'Разрешить: git status --short');

    // Leave and re-hover same (address, since) -> uses memory cache (no extra terminalRows call)
    const callsAfterFirst = rowsCalls;
    trig.events.on_hover(false, cx);
    timers.clear();
    trig.events.on_hover(true, cx);
    const [t3Id] = [...timers.entries()][0];
    fireTimer(t3Id);
    assert.equal(rowsCalls, callsAfterFirst);
    assert.equal(collectText(findById(view.render(cx), 'needs-card-a1').attrs.content), 'Разрешить: git status --short');

    await view.close(cx);
  });

  await test('subRow pill uses hc read fallback, shows loading text, ignores compact !, and blocks during drag', async () => {
    state.set('agents.sort', 'grouped');
    const view = new Agents();
    const cx = makeCx();
    view.init({}, cx);
    await flushAll();

    // Parent a1 is working, pane-less sub-agent s1 is blocked; compact ! exists only in folded/rail, not on expanded subRow
    ag = [{ address: 'a1', pane: 'p1', space: 's1', space_name: 'app', tab: 'tab1', tab_index: 1, tab_name: '1', status: 'working', since: 5000, program: { key: 'claude', name: 'Claude Code', agent: true }, title: 'Claude', pane_name: null, seq: 1, pinned: false, focused: false }];
    ts = [
      { address: 'a1', state: 'live', status: 'working' },
      { address: 's1', state: 'live', parent: 'a1', status: 'blocked', name: 'Helper', status_ms: 6000, report: { msg: 'Sub fallback' } },
    ];
    rowsByAddr.clear(); // No attached view for pane-less sub-agent

    let resolveHc;
    hcCalls = 0;
    hcHandler = () => new Promise((r) => { resolveHc = r; });

    let tree = view.render(cx);
    const subTrig = findById(tree, 'needs-sub-trig-s1');
    assert.ok(subTrig, 'subRow Needs you pill trigger must render');

    timers.clear();
    subTrig.events.on_hover(true, cx);
    const [timerId] = [...timers.entries()][0];
    fireTimer(timerId);
    assert.equal(hcCalls, 1);

    // While hc read is pending -> shows loading text
    tree = view.render(cx);
    assert.equal(collectText(findById(tree, 'needs-sub-s1').attrs.content), 'Ждёт ответа…');

    // Resolve hc read -> updates to extracted command
    resolveHc({ code: 0, stdout: JSON.stringify({ complete: true, text: 'Approve command:\n  npm run build\n[Allow once] [Deny]' }), stderr: '' });
    await flushAll();
    tree = view.render(cx);
    assert.equal(collectText(findById(tree, 'needs-sub-s1').attrs.content), 'Разрешить: npm run build');

    // Collapsed rail (!) and priority compact (!) must NOT wrap in a Popup
    sidebarWidth = 44;
    ag[0].status = 'blocked';
    const railTree = view.render(cx);
    assert.equal(findById(railTree, 'needs-card-a1'), null);
    assert.equal(findById(railTree, 'needs-sub-s1'), null);
    sidebarWidth = 280;
    state.set('agents.sort', 'priority');
    const prioTree = view.render(cx);
    assert.equal(findById(prioTree, 'needs-sub-s1'), null);
    state.set('agents.sort', 'grouped');

    // Hover during drag -> blocked
    view.needsTip.clear();
    view.projects = { pressed: { kind: 'agent', id: 'a1' } };
    timers.clear();
    subTrig.events.on_hover(true, cx);
    assert.equal(timers.size, 0);
    assert.equal(view.needsTip.openKey, null);

    // Nothing ever persisted to localStorage for prompt preview
    for (const k of storage.keys()) {
      assert.doesNotMatch(String(storage.get(k)), /npm run build|git status/);
    }
    assert.equal(writeCalls.length, 0);

    await view.close(cx);
  });
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
