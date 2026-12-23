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
const plainEntries = obj => Object.entries(obj ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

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
    const missing = S.parseSkillOverrides(null);
    assert.equal(missing.status, 'missing');
    assert.deepEqual(plainEntries(missing.data), []);
    assert.deepEqual(plainEntries(missing.overrides), []);
    const empty = S.parseSkillOverrides('{}');
    assert.equal(empty.status, 'ok');
    assert.deepEqual(plainEntries(empty.overrides), []);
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
        { dir: 'zeta', scope: 'user', name: 'Zeta' },
        { dir: 'shared', scope: 'user', name: 'shared' },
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
    assert.deepEqual(plainEntries(changes), plainEntries({ target: 'on', added: 'user-invocable-only' }));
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

    // Unknown snapshot keeps explicit "on" so pending removals are not dropped.
    const unknownSnap = S.computeSkillChanges(null, new Map([['hallmark', 'on'], ['other', 'off']]));
    assert.deepEqual(plainEntries(unknownSnap), plainEntries({ hallmark: 'on', other: 'off' }));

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

  await test('fix 6: skills-model handles __proto__ safely without dropping overrides or foreign keys', () => {
    const raw = '{"keep":1,"skillOverrides":{"__proto__":"off","other":"name-only"}}';
    const parsed = S.parseSkillOverrides(raw);
    assert.equal(parsed.status, 'ok');
    assert.equal(Object.hasOwn(parsed.overrides, '__proto__'), true);
    assert.equal(S.effectiveSkillState(parsed.overrides, '__proto__'), 'off');

    const toSlash = S.computeSkillChanges(parsed.overrides, new Map([['__proto__', 'user-invocable-only']]));
    assert.equal(Object.hasOwn(toSlash, '__proto__'), true);
    assert.equal(toSlash['__proto__'], 'user-invocable-only');
    const updated = S.applySkillOverrides(raw, toSlash);
    assert.equal(updated.changed, true);
    assert.equal(JSON.parse(updated.text).skillOverrides['__proto__'], 'user-invocable-only');
    assert.equal(JSON.parse(updated.text).skillOverrides.other, 'name-only');
    assert.equal(JSON.parse(updated.text).keep, 1);

    const toOn = S.computeSkillChanges(JSON.parse(updated.text).skillOverrides, new Map([['__proto__', 'on']]));
    assert.equal(toOn['__proto__'], 'on');
    const removed = S.applySkillOverrides(updated.text, toOn);
    assert.equal(Object.hasOwn(JSON.parse(removed.text).skillOverrides, '__proto__'), false);
    assert.equal(JSON.parse(removed.text).skillOverrides.other, 'name-only');
    assert.equal(JSON.parse(removed.text).keep, 1);
  });

  // ── project-skills.py filesystem tests ──
  await test('project-skills.py scans user/project skills, skips hidden and nested synced dirs, returns minimal data, writes atomically and preserves keys', () => {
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
    assert.equal(loaded.json.settingsStatus, 'missing');
    assert.deepEqual(loaded.json.skillOverrides, {});
    assert.equal('settingsText' in loaded.json, false);
    assert.deepEqual(loaded.json.userSkills, [{ name: 'alpha', dir: 'user-a', scope: 'user' }]);
    assert.deepEqual(loaded.json.projectSkills, [
      { name: 'plain-dir', dir: 'plain-dir', scope: 'project' },
      { name: 'beta', dir: 'proj-b', scope: 'project' },
    ]);

    // Missing file + "on" creates neither .claude/ nor settings.local.json
    const settingsPath = path.join(proj, '.claude/settings.local.json');
    const noopWrite = runPy({ action: 'write', projectRoot: proj, changes: { alpha: 'on' } });
    assert.equal(noopWrite.code, 0, noopWrite.stderr);
    assert.equal(noopWrite.json.changed, false);
    assert.equal('settingsText' in noopWrite.json, false);
    assert.equal(fs.existsSync(settingsPath), false);

    // Writing overrides creates .claude/settings.local.json atomically (no leftover .tmp)
    const w1 = runPy({ action: 'write', projectRoot: proj, changes: { alpha: 'off', beta: 'user-invocable-only' } });
    assert.equal(w1.code, 0, w1.stderr);
    assert.equal(w1.json.changed, true);
    assert.equal('settingsText' in w1.json, false);
    assert.deepEqual(w1.json.skillOverrides, { alpha: 'off', beta: 'user-invocable-only' });
    assert.deepEqual(JSON.parse(fs.readFileSync(settingsPath, 'utf8')), {
      skillOverrides: { alpha: 'off', beta: 'user-invocable-only' },
    });
    assert.deepEqual(fs.readdirSync(path.join(proj, '.claude')).filter(f => f.endsWith('.tmp')), []);

    // Preserve foreign keys + Unicode + untouched overrides + POSIX permissions (and never leak foreign keys in stdout)
    fs.writeFileSync(settingsPath, JSON.stringify({
      custom: { note: 'Привет', secretMarker: 'DO_NOT_RETURN' },
      permissions: { allow: ['Read'] },
      skillOverrides: { alpha: 'off', beta: 'user-invocable-only', pluginX: 'name-only' },
    }, null, 2) + '\n', 'utf8');
    if (process.platform !== 'win32') fs.chmodSync(settingsPath, 0o600);
    const loaded2 = runPy({ action: 'load', home: fakeHome, projectRoot: proj });
    assert.equal(loaded2.stdout.includes('DO_NOT_RETURN'), false);
    assert.equal(loaded2.json.settingsStatus, 'ok');
    const w2 = runPy({ action: 'write', projectRoot: proj, changes: { alpha: 'on', 'plain-dir': 'off' } });
    assert.equal(w2.code, 0, w2.stderr);
    assert.equal(w2.stdout.includes('DO_NOT_RETURN'), false);
    assert.deepEqual(JSON.parse(fs.readFileSync(settingsPath, 'utf8')), {
      custom: { note: 'Привет', secretMarker: 'DO_NOT_RETURN' },
      permissions: { allow: ['Read'] },
      skillOverrides: { beta: 'user-invocable-only', pluginX: 'name-only', 'plain-dir': 'off' },
    });
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(settingsPath).mode & 0o777, 0o600);
    }

    // Removing all overrides deletes `skillOverrides` key completely
    const w3 = runPy({ action: 'write', projectRoot: proj, changes: { beta: 'on', pluginX: 'on', 'plain-dir': 'on' } });
    assert.equal(w3.code, 0, w3.stderr);
    assert.deepEqual(w3.json.skillOverrides, {});
    assert.deepEqual(JSON.parse(fs.readFileSync(settingsPath, 'utf8')), {
      custom: { note: 'Привет', secretMarker: 'DO_NOT_RETURN' },
      permissions: { allow: ['Read'] },
    });
  });

  await test('fix 3: project-skills.py extracts name from frontmatter longer than 4096 bytes', () => {
    const proj = path.join(temp, 'proj-long-fm');
    fs.mkdirSync(proj, { recursive: true });
    const longDesc = 'd'.repeat(5000);
    writeSkill(path.join(proj, '.claude/skills'), 'directory-name', `---\nname: long-fm-skill\ndescription: ${longDesc}\n---\n# body\n`);
    const loaded = runPy({ action: 'load', home: path.join(temp, 'empty-home'), projectRoot: proj });
    assert.equal(loaded.code, 0, loaded.stderr);
    assert.deepEqual(loaded.json.projectSkills, [{ name: 'long-fm-skill', dir: 'directory-name', scope: 'project' }]);
    assert.equal('frontmatter' in loaded.json.projectSkills[0], false);
  });

  await test('fix 4 & 5: project-skills.py refuses symlinks (skill file, skill dir, .claude) and strict NaN/Infinity JSON without touching bytes', () => {
    const proj = path.join(temp, 'proj-corrupt');
    const claudeDir = path.join(proj, '.claude');
    fs.mkdirSync(claudeDir, { recursive: true });
    const settingsPath = path.join(claudeDir, 'settings.local.json');
    for (const raw of [
      '{not valid json',
      '["array"]',
      '{"skillOverrides":"bad"}',
      '{"keep": NaN}',
      '{"keep": Infinity}',
      '{"keep": -Infinity}',
    ]) {
      fs.writeFileSync(settingsPath, raw, 'utf8');
      const loaded = runPy({ action: 'load', home: path.join(temp, 'empty-home'), projectRoot: proj });
      assert.equal(loaded.code, 0);
      assert.equal(loaded.json.settingsStatus, 'corrupt', `expected corrupt on load for: ${raw}`);
      const res = runPy({ action: 'write', projectRoot: proj, changes: { a: 'off' } });
      assert.equal(res.code, 1);
      assert.equal(res.json.error, 'corrupt', `expected corrupt on write for: ${raw}`);
      assert.equal(fs.readFileSync(settingsPath, 'utf8'), raw);
    }

    if (process.platform !== 'win32') {
      const outsideRoot = path.join(temp, 'outside-root');
      const outsideSkillDir = path.join(outsideRoot, 'ext-skill');
      fs.mkdirSync(outsideSkillDir, { recursive: true });
      const secretFile = path.join(outsideRoot, 'secret-skill.md');
      fs.writeFileSync(secretFile, '---\nname: synthetic-secret\n---\n', 'utf8');
      fs.writeFileSync(path.join(outsideSkillDir, 'SKILL.md'), '---\nname: outside-dir-skill\n---\n', 'utf8');

      const symSkillsProj = path.join(temp, 'proj-sym-skills');
      const symSkillsDir = path.join(symSkillsProj, '.claude/skills');
      fs.mkdirSync(path.join(symSkillsDir, 'linked-file'), { recursive: true });
      fs.symlinkSync(secretFile, path.join(symSkillsDir, 'linked-file/SKILL.md'));
      fs.symlinkSync(outsideSkillDir, path.join(symSkillsDir, 'linked-dir'));
      const loadedSkills = runPy({ action: 'load', home: path.join(temp, 'empty-home'), projectRoot: symSkillsProj });
      assert.equal(loadedSkills.code, 0, loadedSkills.stderr);
      assert.deepEqual(loadedSkills.json.projectSkills, []);
      assert.equal(loadedSkills.stdout.includes('synthetic-secret'), false);
      assert.equal(loadedSkills.stdout.includes('outside-dir-skill'), false);

      // .claude itself symlinked outside project
      const outsideClaude = path.join(outsideRoot, 'dot-claude');
      writeSkill(path.join(outsideClaude, 'skills'), 'escape', '---\nname: escaped-claude\n---\n');
      const outsideSettings = path.join(outsideClaude, 'settings.local.json');
      fs.writeFileSync(outsideSettings, '{"keep":true,"skillOverrides":{"escaped-claude":"off"}}\n', 'utf8');
      const symClaudeProj = path.join(temp, 'proj-sym-claude');
      fs.mkdirSync(symClaudeProj, { recursive: true });
      fs.symlinkSync(outsideClaude, path.join(symClaudeProj, '.claude'));
      const loadedClaude = runPy({ action: 'load', home: path.join(temp, 'empty-home'), projectRoot: symClaudeProj });
      assert.equal(loadedClaude.code, 0);
      assert.deepEqual(loadedClaude.json.projectSkills, []);
      assert.equal(loadedClaude.json.settingsError, 'symlink');
      assert.equal(loadedClaude.stdout.includes('escaped-claude'), false);
      const writeClaude = runPy({ action: 'write', projectRoot: symClaudeProj, changes: { a: 'off' } });
      assert.equal(writeClaude.code, 1);
      assert.equal(writeClaude.json.error, 'symlink');
      assert.equal(fs.readFileSync(outsideSettings, 'utf8'), '{"keep":true,"skillOverrides":{"escaped-claude":"off"}}\n');

      // settings.local.json symlinked outside project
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
  let execHook = null;
  let pickFolderHook = async () => null;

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
    pickFolder: () => pickFolderHook(),
    keys: () => [],
    exec: async (cmd, args, opts) => {
      if (rendering) { ioDuringRender++; throw Error('exec during render'); }
      if (execHook) {
        const hooked = await execHook(cmd, args, opts);
        if (hooked !== undefined) return hooked;
      }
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
  const waitTicks = async (count = 10) => { for (let i = 0; i < count; i++) await Promise.resolve(); };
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

  await test('fix 1: repeated same-root load (checkout + subdir) completes and toggles stay disabled while resolving new path', async () => {
    const proj = path.join(temp, 'ui-race-load');
    const sub = path.join(proj, 'sub');
    const other = path.join(temp, 'ui-race-other');
    fs.mkdirSync(sub, { recursive: true });
    fs.mkdirSync(other, { recursive: true });
    git(proj, 'init', '-q');
    git(proj, '-c', 'user.name=T', '-c', 'user.email=t@e', 'commit', '--allow-empty', '-qm', 'init');

    const dialog = new OpenProject();
    dialog.init({}, cx);
    await flush();

    // Delay the Python load response so a second request for the same git root arrives during loading.
    const releaseLoads = [];
    execHook = async (cmd, args) => {
      if (['py', 'python', 'python3'].includes(cmd) && args[1]?.includes('"action":"load"')) {
        const r = spawnSync(cmd, args, { encoding: 'utf8' });
        await new Promise(resolve => { releaseLoads.push(resolve); });
        return { code: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
      }
      return undefined;
    };
    dialog.input.set_value(proj);
    dialog.input.events.change({}, cx);
    await waitTicks(20);
    assert.equal(dialog.skillStatus, 'loading');
    // Request subfolder of the same checkout (bumps pathRequest while skill load is in flight).
    dialog.input.set_value(sub);
    dialog.input.events.change({}, cx);
    await waitTicks(20);
    assert.equal(dialog.skillStatus, 'loading');
    assert.equal(releaseLoads.length, 1);
    execHook = null;
    while (releaseLoads.length) releaseLoads.shift()();
    await flush();
    assert.equal(dialog.skillStatus, 'ready');
    assert.ok(dialog.skillItems.length > 0);
    assert.equal(dialog.skillResolving, false);

    // While resolving a new path, stale toggles from `proj` are locked.
    let releasePwd;
    execHook = async (cmd, _args, opts) => {
      if (cmd === 'pwd' && opts?.cwd === other) {
        await new Promise(resolve => { releasePwd = resolve; });
        return { code: 0, stdout: fs.realpathSync(other) + '\n', stderr: '' };
      }
      return undefined;
    };
    dialog.input.set_value(other);
    dialog.input.events.change({}, cx);
    const resolvingUi = dialog.render();
    assert.equal(dialog.skillResolving, true);
    assert.equal(byId(resolvingUi, 'open-project-skill-herdr-team-off').events.on_click, undefined);
    dialog.setSkillDraft('herdr-team', 'off', cx);
    assert.equal(dialog.skillDrafts.size, 0);
    await waitTicks(10);
    assert.ok(releasePwd, 'expected delayed pwd');
    execHook = null;
    releasePwd();
    await flush();
    assert.equal(dialog.skillResolving, false);
    assert.equal(dialog.skillStatus, 'ready');
    dialog.close();
  });

  await test('fix 2: A(off->On) -> HOME -> A -> Open before load deletes override, and dual role+skill failure preserves drafts', async () => {
    const projA = path.join(temp, 'ui-draft-a');
    const settingsA = path.join(projA, '.claude/settings.local.json');
    fs.mkdirSync(path.dirname(settingsA), { recursive: true });
    fs.writeFileSync(settingsA, JSON.stringify({ keep: 'yes', skillOverrides: { hallmark: 'off' } }, null, 2) + '\n', 'utf8');

    const dialog = new OpenProject();
    dialog.init({}, cx);
    await flush();
    dialog.input.set_value(projA);
    dialog.input.events.change({}, cx);
    await flush();
    assert.equal(dialog.displayedSkillState('hallmark'), 'off');

    // Toggle hallmark off -> On, switch to HOME, then back to A with load held open.
    byId(dialog.render(), 'open-project-skill-hallmark-on').events.on_click({}, cx);
    dialog.input.set_value(realHome);
    dialog.input.events.change({}, cx);
    await flush();

    let releaseLoadA;
    execHook = async (cmd, args) => {
      if (['py', 'python', 'python3'].includes(cmd) && args[1]?.includes('"action":"load"')) {
        const r = spawnSync(cmd, args, { encoding: 'utf8' });
        await new Promise(resolve => { releaseLoadA = resolve; });
        return { code: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
      }
      return undefined;
    };
    dialog.input.set_value(projA);
    dialog.input.events.change({}, cx);
    await waitTicks(20);
    assert.equal(dialog.skillStatus, 'loading');
    // Planned change before reload completes still carries hallmark -> on.
    assert.equal(dialog.getSkillChanges(fs.realpathSync(projA)).hallmark, 'on');

    calls.length = 0;
    dialog.submit(cx);
    await waitTicks(30);
    assert.equal(JSON.parse(fs.readFileSync(settingsA, 'utf8')).keep, 'yes');
    assert.equal('skillOverrides' in JSON.parse(fs.readFileSync(settingsA, 'utf8')), false);
    assert.ok(calls.some(c => c.name === 'space.new'));
    execHook = null;
    if (releaseLoadA) releaseLoadA();
    await flush();
    dialog.close();

    // Dual drafts (role + skill) when skill write fails (corrupt JSON introduced before submit).
    const projDual = path.join(temp, 'ui-dual-err');
    const settingsDual = path.join(projDual, '.claude/settings.local.json');
    fs.mkdirSync(projDual, { recursive: true });
    const dDual = new OpenProject();
    dDual.init({}, cx);
    await flush();
    dDual.input.set_value(projDual);
    dDual.input.events.change({}, cx);
    await flush();
    byId(dDual.render(), 'open-project-role-claude-helper').events.on_click({}, cx);
    byId(dDual.render(), 'open-project-skill-herdr-team-off').events.on_click({}, cx);
    fs.mkdirSync(path.dirname(settingsDual), { recursive: true });
    fs.writeFileSync(settingsDual, '{"keep": NaN}', 'utf8');
    calls.length = 0;
    dDual.submit(cx);
    await flush();
    assert.ok(dDual.error);
    assert.equal(dDual.error, 'Настройки скиллов повреждены — изменения не сохранены');
    assert.equal(dDual.skillStatus, 'corrupt');
    assert.deepEqual(JSON.parse(JSON.stringify(dDual.roleDraft.get('claude').roles)), ['helper']);
    assert.equal(dDual.skillDrafts.get(fs.realpathSync(projDual)).get('herdr-team'), 'off');
    assert.equal(fs.readFileSync(settingsDual, 'utf8'), '{"keep": NaN}');
    assert.equal(calls.some(c => c.name === 'space.new' || 'close' in c), false);

    // Repeating Open after corrupt write failure still refuses to close and keeps both drafts.
    calls.length = 0;
    dDual.submit(cx);
    await flush();
    assert.equal(dDual.error, 'Настройки скиллов повреждены — изменения не сохранены');
    assert.equal(dDual.skillStatus, 'corrupt');
    assert.deepEqual(JSON.parse(JSON.stringify(dDual.roleDraft.get('claude').roles)), ['helper']);
    assert.equal(dDual.skillDrafts.get(fs.realpathSync(projDual)).get('herdr-team'), 'off');
    assert.equal(fs.readFileSync(settingsDual, 'utf8'), '{"keep": NaN}');
    assert.equal(calls.some(c => c.name === 'space.new' || 'close' in c), false);
    dDual.close();

    // A(off->On) -> HOME -> A where reload returns corrupt, then Open: window stays open with error and drafts intact.
    const projCorruptReload = path.join(temp, 'ui-corrupt-reload');
    const settingsReload = path.join(projCorruptReload, '.claude/settings.local.json');
    fs.mkdirSync(path.dirname(settingsReload), { recursive: true });
    fs.writeFileSync(settingsReload, JSON.stringify({ keep: 'yes', skillOverrides: { hallmark: 'off' } }, null, 2) + '\n', 'utf8');
    const dReload = new OpenProject();
    dReload.init({}, cx);
    await flush();
    dReload.input.set_value(projCorruptReload);
    dReload.input.events.change({}, cx);
    await flush();
    byId(dReload.render(), 'open-project-role-claude-helper').events.on_click({}, cx);
    byId(dReload.render(), 'open-project-skill-hallmark-on').events.on_click({}, cx);
    dReload.input.set_value(realHome);
    dReload.input.events.change({}, cx);
    await flush();
    fs.writeFileSync(settingsReload, '{broken after return', 'utf8');
    dReload.input.set_value(projCorruptReload);
    dReload.input.events.change({}, cx);
    await flush();
    assert.equal(dReload.skillStatus, 'corrupt');
    calls.length = 0;
    dReload.submit(cx);
    await flush();
    assert.equal(dReload.error, 'Настройки скиллов повреждены — изменения не сохранены');
    assert.deepEqual(JSON.parse(JSON.stringify(dReload.roleDraft.get('claude').roles)), ['helper']);
    assert.equal(dReload.skillDrafts.get(fs.realpathSync(projCorruptReload)).get('hallmark'), 'on');
    assert.equal(fs.readFileSync(settingsReload, 'utf8'), '{broken after return');
    assert.equal(calls.some(c => c.name === 'space.new' || 'close' in c), false);
    dReload.close();
  });

  await test('fix 6: OPEN PROJECT loads, toggles (/name and On), and saves __proto__ skill safely', async () => {
    const proj = path.join(temp, 'ui-proto');
    const settingsPath = path.join(proj, '.claude/settings.local.json');
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    writeSkill(path.join(proj, '.claude/skills'), '__proto__', '# no frontmatter\n');
    fs.writeFileSync(settingsPath, '{"keep":true,"skillOverrides":{"__proto__":"off","other":"off"}}\n', 'utf8');

    const dialog = new OpenProject();
    dialog.init({}, cx);
    await flush();
    dialog.input.set_value(proj);
    dialog.input.events.change({}, cx);
    await flush();
    assert.equal(dialog.displayedSkillState('__proto__'), 'off');

    byId(dialog.render(), 'open-project-skill-proto-user-invocable-only').events.on_click({}, cx);
    assert.equal(dialog.displayedSkillState('__proto__'), 'user-invocable-only');
    calls.length = 0;
    dialog.submit(cx);
    await flush();
    assert.ok(!dialog.error, dialog.error);
    assert.equal(JSON.parse(fs.readFileSync(settingsPath, 'utf8')).skillOverrides['__proto__'], 'user-invocable-only');
    assert.equal(JSON.parse(fs.readFileSync(settingsPath, 'utf8')).skillOverrides.other, 'off');
    assert.equal(JSON.parse(fs.readFileSync(settingsPath, 'utf8')).keep, true);
    dialog.close();

    // Reload and switch __proto__ back to On (deletes key, preserves other and keep).
    const d2 = new OpenProject();
    d2.init({}, cx);
    await flush();
    d2.input.set_value(proj);
    d2.input.events.change({}, cx);
    await flush();
    assert.equal(d2.displayedSkillState('__proto__'), 'user-invocable-only');
    byId(d2.render(), 'open-project-skill-proto-on').events.on_click({}, cx);
    d2.submit(cx);
    await flush();
    const after = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    assert.equal(after.keep, true);
    assert.equal(Object.hasOwn(after.skillOverrides, '__proto__'), false);
    assert.equal(after.skillOverrides.other, 'off');
    d2.close();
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

  await test('HPS-A64: Choose fills path and loads project roles and skills without auto-opening until Start project is clicked', async () => {
    const proj = path.join(temp, 'ui-choose-no-autoopen');
    fs.mkdirSync(proj, { recursive: true });
    const realProj = fs.realpathSync(proj);
    writeSkill(path.join(proj, '.claude/skills'), 'choose-local', '---\nname: choose-local\n---\n');
    const settingsPath = path.join(proj, '.claude/settings.local.json');
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    fs.writeFileSync(settingsPath, JSON.stringify({
      skillOverrides: { hallmark: 'off' },
    }, null, 2) + '\n', 'utf8');
    const rolesPath = path.join(fakeApp, 'data/prodsovet/roles.json');
    rolesDisk.set(rolesPath, JSON.stringify({
      version: 2,
      defaults: {},
      projects: { [realProj]: { claude: 'reviewer' } },
    }) + '\n');

    const dialog = new OpenProject();
    try {
      dialog.init({}, cx);
      await flush();
      pickFolderHook = async () => proj;
      calls.length = 0;
      ioDuringRender = 0;
      byId(dialog.render(), 'project-browse').events.on_click({}, cx);
      await flush();

      assert.equal(dialog.path, proj);
      assert.equal(dialog.input.value(), proj);
      assert.equal(Boolean(dialog.closed), false);
      assert.equal(calls.some(c => c.name === 'space.new' || c.name === 'space.select' || 'close' in c), false);

      assert.equal(dialog.loadedProjectKey, realProj);
      assert.deepEqual(JSON.parse(JSON.stringify(dialog.roleDraft.get('claude')?.roles ?? [])), ['reviewer']);
      assert.equal(dialog.skillStatus, 'ready');
      assert.equal(dialog.skillProjectRoot, realProj);
      assert.equal(dialog.displayedSkillState('hallmark'), 'off');
      assert.equal(dialog.displayedSkillState('choose-local'), 'on');

      const ui = dialog.render();
      assert.equal(ioDuringRender, 0);
      assert.ok(byId(ui, 'open-project-skill-choose-local'));
      assert.ok(text(byId(ui, 'project-open')).includes('Начать проект'));

      byId(ui, 'project-open').events.on_click({}, cx);
      await flush();
      assert.ok(!dialog.error, dialog.error);
      assert.equal(calls.find(c => c.name === 'space.new')?.args.folder, realProj);
      assert.ok(calls.some(c => 'close' in c));
    } finally {
      pickFolderHook = async () => null;
      rolesDisk.delete(rolesPath);
      dialog.close();
    }
  });

  console.log(`${n} project skills tests passed`);
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
