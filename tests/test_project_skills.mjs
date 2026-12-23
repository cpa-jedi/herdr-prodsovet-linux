import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const S = await import(path.join(root, 'mods/prodsovet/skills-model.js'));
const scriptPath = path.join(root, 'mods/prodsovet/project-skills.py');

let n = 0;
async function test(name, fn) {
  await fn();
  console.log(`ok ${++n} - ${name}`);
}

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'herdr-project-skills-'));

function runPy(payload) {
  const r = spawnSync('python3', [scriptPath, JSON.stringify(payload)], { encoding: 'utf8' });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { json = null; }
  return { code: r.status ?? 1, stdout: r.stdout, stderr: r.stderr, json };
}

function writeSkill(baseDir, folder, content) {
  const dir = path.join(baseDir, folder);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), content, 'utf8');
}

function git(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

try {
  // ── Pure model tests ──
  await test('parseFrontmatterName handles quotes, comments, CRLF, BOM, nested keys and fallback', () => {
    assert.equal(S.parseFrontmatterName('---\nname: hallmark\n---\n# body', 'dir'), 'hallmark');
    assert.equal(S.parseFrontmatterName('---\r\nname: "my-skill"\r\n---\r\n', 'dir'), 'my-skill');
    assert.equal(S.parseFrontmatterName("---\nname: 'single-skill' # comment\n---\n", 'dir'), 'single-skill');
    assert.equal(S.parseFrontmatterName('\ufeff---\nname: bom-skill  # note\n---\n', 'dir'), 'bom-skill');
    assert.equal(S.parseFrontmatterName('---\ndescription: x\nmetadata:\n  name: nested\n---\n', 'folder-name'), 'folder-name');
    assert.equal(S.parseFrontmatterName('---\nname: |\n  folded\n---\n', 'folder-name'), 'folder-name');
    assert.equal(S.parseFrontmatterName('---\nname: \n---\n', 'folder-name'), 'folder-name');
    assert.equal(S.parseFrontmatterName('# no frontmatter', 'fallback'), 'fallback');
  });

  await test('parseSkillOverrides handles missing, valid and corrupt inputs', () => {
    assert.deepEqual(S.parseSkillOverrides(null), { status: 'missing', data: {}, overrides: {} });
    assert.deepEqual(S.parseSkillOverrides('{}'), { status: 'ok', data: {}, overrides: {} });
    const ok = S.parseSkillOverrides(JSON.stringify({
      permissions: { allow: ['Bash(ls)'] },
      skillOverrides: { a: 'off', b: 'user-invocable-only', c: 'name-only', d: 'on' },
    }));
    assert.equal(ok.status, 'ok');
    assert.equal(S.effectiveSkillState(ok.overrides, 'a'), 'off');
    assert.equal(S.effectiveSkillState(ok.overrides, 'b'), 'user-invocable-only');
    assert.equal(S.effectiveSkillState(ok.overrides, 'c'), 'name-only');
    assert.equal(S.effectiveSkillState(ok.overrides, 'd'), 'on');
    assert.equal(S.effectiveSkillState(ok.overrides, 'missing'), 'on');
    for (const bad of ['', '   ', '{broken', '[]', 'null', '123', '"str"', '{"skillOverrides": []}', '{"skillOverrides": null}', '{"skillOverrides": "off"}']) {
      assert.equal(S.parseSkillOverrides(bad).status, 'corrupt', `expected corrupt for: ${bad}`);
    }
  });

  await test('mergeSkillLists deduplicates project over user and sorts by name', () => {
    const merged = S.mergeSkillLists(
      [
        { dir: 'zeta', scope: 'user', frontmatter: '---\nname: Zeta\n---\n' },
        { dir: 'shared', scope: 'user', frontmatter: '---\nname: shared\n---\n' },
      ],
      [
        { dir: 'shared-local', scope: 'project', frontmatter: '---\nname: shared\n---\n' },
        { dir: 'alpha', scope: 'project', frontmatter: '' },
      ],
    );
    assert.deepEqual(merged, [
      { name: 'alpha', dir: 'alpha', scope: 'project' },
      { name: 'shared', dir: 'shared-local', scope: 'project' },
      { name: 'Zeta', dir: 'zeta', scope: 'user' },
    ]);
  });

  await test('computeSkillChanges and applySkillOverrides preserve foreign keys, untouched overrides and drop empty skillOverrides', () => {
    const orig = JSON.stringify({
      env: { FOO: 'bar' },
      permissions: { allow: ['Read'] },
      skillOverrides: { 'plugin-skill': 'off', kept: 'name-only', target: 'off' },
    }, null, 2) + '\n';
    const changes = S.computeSkillChanges(
      { 'plugin-skill': 'off', kept: 'name-only', target: 'off' },
      new Map([['target', 'on'], ['added', 'user-invocable-only'], ['untouched-on', 'on']]),
    );
    assert.deepEqual(changes, { target: 'on', added: 'user-invocable-only' });
    const next = S.applySkillOverrides(orig, changes);
    assert.equal(next.status, 'ok');
    assert.equal(next.changed, true);
    assert.deepEqual(JSON.parse(next.text), {
      env: { FOO: 'bar' },
      permissions: { allow: ['Read'] },
      skillOverrides: { 'plugin-skill': 'off', kept: 'name-only', added: 'user-invocable-only' },
    });

    // Removing the last key drops `skillOverrides` completely while preserving foreign keys.
    const cleared = S.applySkillOverrides(
      JSON.stringify({ custom: 42, skillOverrides: { only: 'off' } }),
      { only: 'on' },
    );
    assert.equal(cleared.changed, true);
    assert.deepEqual(JSON.parse(cleared.text), { custom: 42 });

    // Missing file + empty changes does not create output.
    const noop = S.applySkillOverrides(null, { a: 'on' });
    assert.equal(noop.changed, false);
    assert.equal(noop.text, null);

    // Corrupt JSON is never overwritten.
    const corrupt = S.applySkillOverrides('{broken', { a: 'off' });
    assert.equal(corrupt.status, 'corrupt');
    assert.equal(corrupt.changed, false);
    assert.equal(corrupt.text, '{broken');
  });

  // ── project-skills.py filesystem tests ──
  await test('project-skills.py scans user/project skills, skips hidden and nested synced dirs, writes atomically and preserves keys', () => {
    const fakeHome = path.join(temp, 'home-py');
    const proj = path.join(temp, 'proj-py');
    fs.mkdirSync(proj, { recursive: true });
    writeSkill(path.join(fakeHome, '.claude/skills'), 'user-a', '---\nname: alpha\n---\n');
    writeSkill(path.join(fakeHome, '.claude/skills'), '.trash/removed', '---\nname: removed\n---\n');
    writeSkill(path.join(fakeHome, '.claude/skills'), 'synced/bucket/nested', '---\nname: nested\n---\n');
    writeSkill(path.join(proj, '.claude/skills'), 'proj-b', '---\nname: beta\n---\n');
    writeSkill(path.join(proj, '.claude/skills'), 'plain-dir', '# no frontmatter\n');

    const loaded = runPy({ action: 'load', home: fakeHome, projectRoot: proj });
    assert.equal(loaded.code, 0, loaded.stderr);
    assert.equal(loaded.json.ok, true);
    assert.equal(loaded.json.settingsText, null);
    assert.deepEqual(loaded.json.userSkills.map(s => s.dir), ['user-a']);
    assert.deepEqual(loaded.json.projectSkills.map(s => s.dir), ['plain-dir', 'proj-b']);

    // Missing file + "on" creates neither .claude/ nor settings.local.json
    const settingsPath = path.join(proj, '.claude/settings.local.json');
    const noopWrite = runPy({ action: 'write', projectRoot: proj, changes: { alpha: 'on' } });
    assert.equal(noopWrite.code, 0, noopWrite.stderr);
    assert.equal(noopWrite.json.changed, false);
    assert.equal(fs.existsSync(settingsPath), false);

    // Writing overrides creates .claude/settings.local.json atomically (no leftover .tmp)
    const w1 = runPy({ action: 'write', projectRoot: proj, changes: { alpha: 'off', beta: 'user-invocable-only' } });
    assert.equal(w1.code, 0, w1.stderr);
    assert.equal(w1.json.changed, true);
    assert.deepEqual(JSON.parse(fs.readFileSync(settingsPath, 'utf8')), {
      skillOverrides: { alpha: 'off', beta: 'user-invocable-only' },
    });
    assert.deepEqual(fs.readdirSync(path.join(proj, '.claude')).filter(f => f.endsWith('.tmp')), []);

    // Preserve foreign keys + Unicode + untouched overrides + POSIX permissions
    fs.writeFileSync(settingsPath, JSON.stringify({
      custom: { note: 'Привет' },
      permissions: { allow: ['Read'] },
      skillOverrides: { alpha: 'off', beta: 'user-invocable-only', pluginX: 'name-only' },
    }, null, 2) + '\n', 'utf8');
    if (process.platform !== 'win32') fs.chmodSync(settingsPath, 0o600);
    const w2 = runPy({ action: 'write', projectRoot: proj, changes: { alpha: 'on', 'plain-dir': 'off' } });
    assert.equal(w2.code, 0, w2.stderr);
    assert.deepEqual(JSON.parse(fs.readFileSync(settingsPath, 'utf8')), {
      custom: { note: 'Привет' },
      permissions: { allow: ['Read'] },
      skillOverrides: { beta: 'user-invocable-only', pluginX: 'name-only', 'plain-dir': 'off' },
    });
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(settingsPath).mode & 0o777, 0o600);
    }

    // Removing all overrides deletes `skillOverrides` key completely
    const w3 = runPy({ action: 'write', projectRoot: proj, changes: { beta: 'on', pluginX: 'on', 'plain-dir': 'on' } });
    assert.equal(w3.code, 0, w3.stderr);
    assert.deepEqual(JSON.parse(fs.readFileSync(settingsPath, 'utf8')), {
      custom: { note: 'Привет' },
      permissions: { allow: ['Read'] },
    });
  });

  await test('project-skills.py refuses corrupt JSON and symlinks without modifying target', () => {
    const proj = path.join(temp, 'proj-corrupt');
    const claudeDir = path.join(proj, '.claude');
    fs.mkdirSync(claudeDir, { recursive: true });
    const settingsPath = path.join(claudeDir, 'settings.local.json');
    for (const raw of ['{not valid json', '["array"]', '{"skillOverrides":"bad"}']) {
      fs.writeFileSync(settingsPath, raw, 'utf8');
      const res = runPy({ action: 'write', projectRoot: proj, changes: { a: 'off' } });
      assert.equal(res.code, 1);
      assert.equal(res.json.error, 'corrupt');
      assert.equal(fs.readFileSync(settingsPath, 'utf8'), raw);
    }

    if (process.platform !== 'win32') {
      const symProj = path.join(temp, 'proj-sym');
      const symClaude = path.join(symProj, '.claude');
      const outside = path.join(temp, 'outside-target.json');
      fs.mkdirSync(symClaude, { recursive: true });
      fs.writeFileSync(outside, '{"keep":true}\n', 'utf8');
      fs.symlinkSync(outside, path.join(symClaude, 'settings.local.json'));
      const loaded = runPy({ action: 'load', home: path.join(temp, 'empty-home'), projectRoot: symProj });
      assert.equal(loaded.code, 0);
      assert.equal(loaded.json.settingsError, 'symlink');
      const written = runPy({ action: 'write', projectRoot: symProj, changes: { a: 'off' } });
      assert.equal(written.code, 1);
      assert.equal(written.json.error, 'symlink');
      assert.equal(fs.readFileSync(outside, 'utf8'), '{"keep":true}\n');
    }
  });

  // ── OPEN PROJECT UI integration tests ──
  const fakeHome = path.join(temp, 'ui-home');
  const fakeApp = path.join(temp, 'ui-app');
  const realHome = (fs.mkdirSync(fakeHome, { recursive: true }), fs.realpathSync(fakeHome));
  fs.mkdirSync(path.join(fakeApp, 'data/prodsovet'), { recursive: true });
  // Ensure `appHome()/mods/prodsovet/project-skills.py` resolves to the repo script.
  fs.mkdirSync(path.join(fakeApp, 'mods/prodsovet'), { recursive: true });
  fs.copyFileSync(scriptPath, path.join(fakeApp, 'mods/prodsovet/project-skills.py'));

  const state = new Map([['layout', 'PA-Advanced'], ['ui.lang', 'ru']]);
  const storage = new Map();
  const calls = [];
  const pending = [];
  const rolesDisk = new Map();
  let sp = [];
  let machineList = [{ name: null, layout: 'ready' }];
  let pr = { role: 'open-project' };
  let rendering = false;
  let ioDuringRender = 0;

  function element(type = 'div') {
    const node = { type, _children: [], events: {}, attrs: {} };
    const proxy = new Proxy(node, {
      get(target, key) {
        if (key in target) return target[key];
        if (key === 'then') return undefined;
        return (...args) => {
          if (key === 'when') { if (args[0]) args[1](proxy); }
          else if (key === 'child') node._children.push(args[0]);
          else if (key === 'children') node._children.push(...args[0]);
          else if (String(key).startsWith('on_')) node.events[key] = args.at(-1);
          else node.attrs[key] = args.length === 1 ? args[0] : args;
          return proxy;
        };
      },
    });
    return proxy;
  }

  const themeObj = new Proxy({}, { get: () => '#777777' });
  const host = {
    spaces: () => sp,
    panes: () => [],
    terminals: () => [],
    agents: () => [],
    props: () => pr,
    machines: () => machineList,
    focused: () => ({}),
    shared: k => state.get(k),
    setShared: (k, v) => state.set(k, v),
    home: () => realHome,
    appHome: () => fakeApp,
    checking: () => false,
    readTextFile: async p => {
      if (rendering) { ioDuringRender++; throw Error('readTextFile during render'); }
      return rolesDisk.has(p) ? rolesDisk.get(p) : null;
    },
    writeTextFile: async (p, text, expected) => {
      if (rendering) { ioDuringRender++; throw Error('writeTextFile during render'); }
      const cur = rolesDisk.has(p) ? rolesDisk.get(p) : null;
      if (cur !== expected) throw Error('CAS conflict');
      rolesDisk.set(p, text);
      return null;
    },
    settings: () => ({ dark: true }),
    window: () => ({ active: true, visible: true, platform: process.platform === 'win32' ? 'windows' : 'linux' }),
    theme: () => themeObj,
    layout: () => ({ id: 'open-project', size: { px: 640 } }),
    run: (name, args) => calls.push({ name, args }),
    notify: x => calls.push({ notify: x }),
    playSound: x => calls.push({ sound: x }),
    openOverlay: x => calls.push({ overlay: x }),
    closeOverlay: id => calls.push({ close: id }),
    knownAgents: async () => [{ key: 'claude', name: 'Claude Code', run: ['claude'], installed: true }],
    pickFolder: async () => null,
    keys: () => [],
    exec: async (cmd, args, opts) => {
      if (rendering) { ioDuringRender++; throw Error('exec during render'); }
      if (cmd === 'pwd' && opts?.on === 'remote') return { code: 0, stdout: '/home/remote\n', stderr: '' };
      if (['py', 'python', 'python3'].includes(cmd)) {
        const r = spawnSync(cmd, args, { encoding: 'utf8' });
        return { code: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? String(r.error ?? '') };
      }
      if (opts?.cwd) {
        const r = spawnSync(cmd, args, { cwd: opts.cwd, encoding: 'utf8' });
        return { code: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? String(r.error ?? '') };
      }
      return { code: 1, stdout: '', stderr: 'unavailable' };
    },
  };

  const ctx = vm.createContext({
    console, Date, JSON, Object, String, Number, Set, Map, Error, Boolean, Math, TextEncoder,
    localStorage: { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v), removeItem: k => storage.delete(k) },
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
  synth('gpui-kit', { View: class {}, div: () => element(), svg: p => element('svg').path(p), image: p => element('image').path(p) });
  synth('gpui-base', {
    v_flex: () => element('v'),
    h_flex: () => element('h'),
    Input: { new: () => element('input') },
    InputState: {
      new: ({ value }) => {
        if (rendering) throw Error('InputState.new during render');
        return { text: value, events: {}, value() { return this.text; }, set_value(v) { this.text = v; }, on(ev, fn) { this.events[ev] = fn; }, focus() {} };
      },
    },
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

  const openerModule = await load(path.join(root, 'mods/prodsovet/open-project.js'));
  await openerModule.evaluate();
  const OpenProject = openerModule.namespace.default;
  const origRender = OpenProject.prototype.render;
  OpenProject.prototype.render = function (...args) {
    rendering = true;
    try { return origRender.apply(this, args); } finally { rendering = false; }
  };

  const cx = {
    notify() {},
    stop_propagation() {},
    timer: { every() {}, after() {} },
    focus_handle: () => ({ focus() {} }),
    spawn: fn => {
      let done = false;
      const p = Promise.resolve().then(() => fn(cx)).finally(() => { done = true; });
      pending.push(p);
      return { cancel() { done = true; }, is_done: () => done };
    },
  };
  const flush = async () => { while (pending.length) await Promise.all(pending.splice(0)); };
  const nodes = node => (typeof node === 'object' && node ? [node, ...node._children.flatMap(nodes)] : []);
  const byId = (tree, id) => nodes(tree).find(el => el.attrs?.id === id);
  const text = node => (typeof node === 'string' || typeof node === 'number' ? String(node) : node?._children?.map(text).join(' ') ?? '');

  // Seed user skills
  writeSkill(path.join(realHome, '.claude/skills'), 'herdr-team', '---\nname: herdr-team\n---\n');
  writeSkill(path.join(realHome, '.claude/skills'), 'ub-mode', '---\nname: ub-mode\n---\n');
  writeSkill(path.join(realHome, '.claude/skills'), 'hallmark', '---\nname: hallmark\n---\n');
  for (let i = 0; i < 12; i++) {
    writeSkill(path.join(realHome, '.claude/skills'), `extra-${i}`, `---\nname: extra-${String(i).padStart(2, '0')}\n---\n`);
  }

  await test('OPEN PROJECT loads skills, has zero IO/InputState in render, saves 3 states atomically, and preserves foreign keys', async () => {
    const proj = path.join(temp, 'ui-proj');
    fs.mkdirSync(proj, { recursive: true });
    const realProj = fs.realpathSync(proj);
    writeSkill(path.join(proj, '.claude/skills'), 'proj-local', '---\nname: proj-local\n---\n');
    const settingsPath = path.join(proj, '.claude/settings.local.json');
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    fs.writeFileSync(settingsPath, JSON.stringify({
      permissions: { allow: ['Bash(git status)'] },
      skillOverrides: { hallmark: 'off', 'ub-mode': 'name-only', 'plugin-keep': 'off' },
    }, null, 2) + '\n', 'utf8');

    ioDuringRender = 0;
    const dialog = new OpenProject();
    dialog.init({}, cx);
    await flush();

    // At HOME, shows hint without touching ~/.claude/settings.local.json
    const homeUi = dialog.render();
    assert.ok(byId(homeUi, 'open-project-skills'));
    assert.equal(dialog.skillStatus, 'home');
    assert.equal(fs.existsSync(path.join(realHome, '.claude/settings.local.json')), false);

    // Switch to project folder
    dialog.input.set_value(proj);
    dialog.input.events.change({}, cx);
    await flush();

    const ui = dialog.render();
    assert.equal(ioDuringRender, 0);
    assert.ok(byId(ui, 'open-project-skills-list'));
    assert.equal(byId(ui, 'open-project-skills-list').attrs.max_h, 190);
    assert.equal(dialog.displayedSkillState('hallmark'), 'off');
    assert.equal(dialog.displayedSkillState('ub-mode'), 'name-only');
    assert.equal(dialog.displayedSkillState('herdr-team'), 'on');
    assert.equal(dialog.displayedSkillState('proj-local'), 'on');
    assert.ok(text(byId(ui, 'open-project-skill-ub-mode')).includes('name-only'));

    // Toggle all 3 positions: hallmark off -> on (delete), herdr-team on -> /name, proj-local on -> off
    byId(ui, 'open-project-skill-hallmark-on').events.on_click({}, cx);
    byId(dialog.render(), 'open-project-skill-herdr-team-user-invocable-only').events.on_click({}, cx);
    byId(dialog.render(), 'open-project-skill-proj-local-off').events.on_click({}, cx);
    assert.equal(ioDuringRender, 0);

    // Section ordering keeps 01..04 intact with skills between roles and folder
    const body = byId(dialog.render(), 'open-project-body');
    const items = body._children.map(c => c.attrs?.id ? `#${c.attrs.id}` : text(c)).filter(Boolean);
    const idx03 = items.findIndex(s => s.includes('03') && s.includes('РОЛИ'));
    const idxRoles = items.indexOf('#open-project-roles');
    const idxSkills = items.indexOf('#open-project-skills');
    const idx04 = items.findIndex(s => s.includes('04') && s.includes('ПАПКА'));
    assert.ok(idx03 >= 0 && idxRoles > idx03 && idxSkills > idxRoles && idx04 > idxSkills);

    calls.length = 0;
    dialog.submit(cx);
    await flush();
    assert.ok(!dialog.error, dialog.error);
    assert.equal(calls.find(c => c.name === 'space.new')?.args.folder, realProj);
    assert.deepEqual(JSON.parse(fs.readFileSync(settingsPath, 'utf8')), {
      permissions: { allow: ['Bash(git status)'] },
      skillOverrides: {
        'ub-mode': 'name-only',
        'plugin-keep': 'off',
        'herdr-team': 'user-invocable-only',
        'proj-local': 'off',
      },
    });
    assert.equal(ioDuringRender, 0);
    dialog.close();
  });

  await test('OPEN PROJECT shows corrupt JSON error, disables edits, never overwrites corrupt file, and hides block on remote', async () => {
    const proj = path.join(temp, 'ui-corrupt');
    const settingsPath = path.join(proj, '.claude/settings.local.json');
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    const broken = '{broken json';
    fs.writeFileSync(settingsPath, broken, 'utf8');

    const dialog = new OpenProject();
    dialog.init({}, cx);
    await flush();
    dialog.input.set_value(proj);
    dialog.input.events.change({}, cx);
    await flush();

    const ui = dialog.render();
    assert.equal(dialog.skillStatus, 'corrupt');
    assert.equal(dialog.displayedSkillState('herdr-team'), 'on');
    assert.ok(byId(ui, 'open-project-skills-error'));
    assert.ok(text(ui).includes('БИТЫЙ JSON'));
    assert.equal(byId(ui, 'open-project-skill-herdr-team-off').events.on_click, undefined);

    calls.length = 0;
    dialog.submit(cx);
    await flush();
    assert.equal(fs.readFileSync(settingsPath, 'utf8'), broken);
    assert.ok(calls.some(c => c.name === 'space.new'));

    // File corrupted on disk AFTER load blocks submit and keeps draft without overwriting
    const projRace = path.join(temp, 'ui-race');
    const raceSettings = path.join(projRace, '.claude/settings.local.json');
    fs.mkdirSync(projRace, { recursive: true });
    const d2 = new OpenProject();
    d2.init({}, cx);
    await flush();
    d2.input.set_value(projRace);
    d2.input.events.change({}, cx);
    await flush();
    byId(d2.render(), 'open-project-skill-herdr-team-off').events.on_click({}, cx);
    fs.mkdirSync(path.dirname(raceSettings), { recursive: true });
    fs.writeFileSync(raceSettings, '{corrupt later', 'utf8');
    calls.length = 0;
    d2.submit(cx);
    await flush();
    assert.ok(d2.error);
    assert.equal(d2.skillStatus, 'corrupt');
    assert.equal(fs.readFileSync(raceSettings, 'utf8'), '{corrupt later');
    assert.equal(calls.some(c => c.name === 'space.new' || 'close' in c), false);

    // Remote hides skills block completely
    machineList = [{ name: null, layout: 'ready' }, { name: 'remote', layout: 'ready' }];
    d2.machine('remote', cx);
    await flush();
    const remoteUi = d2.render();
    assert.equal(byId(remoteUi, 'open-project-skills'), undefined);
    assert.equal(byId(remoteUi, 'open-project-skills-list'), undefined);
    assert.equal(ioDuringRender, 0);
    machineList = [{ name: null, layout: 'ready' }];
    d2.close();
  });

  await test('OPEN PROJECT targets linked worktree root for .claude/settings.local.json', async () => {
    const mainRepo = path.join(temp, 'wt-main');
    const wtDir = path.join(temp, 'wt-linked');
    fs.mkdirSync(mainRepo, { recursive: true });
    git(mainRepo, 'init', '-q');
    git(mainRepo, '-c', 'user.name=T', '-c', 'user.email=t@e', 'commit', '--allow-empty', '-qm', 'init');
    git(mainRepo, 'worktree', 'add', '-qb', 'feat/skills', wtDir);
    const realWt = fs.realpathSync(wtDir);

    const dialog = new OpenProject();
    dialog.init({}, cx);
    await flush();
    dialog.input.set_value(wtDir);
    dialog.input.events.change({}, cx);
    await flush();
    byId(dialog.render(), 'open-project-skill-herdr-team-off').events.on_click({}, cx);
    calls.length = 0;
    dialog.submit(cx);
    await flush();
    assert.ok(!dialog.error, dialog.error);
    assert.equal(fs.existsSync(path.join(mainRepo, '.claude/settings.local.json')), false);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(realWt, '.claude/settings.local.json'), 'utf8')), {
      skillOverrides: { 'herdr-team': 'off' },
    });
    dialog.close();
  });

  console.log(`${n} project skills tests passed`);
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
