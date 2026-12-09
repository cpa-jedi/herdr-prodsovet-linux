// Roles model & service tests: 3-state project keys, click cycle, defaults inheritance,
// HOME before Git, symlinks, linked worktrees, separate git-dir, generic program keys,
// CAS conflicts (two editors + deletions), corrupt/newer files, and rules markdown.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const M = await import(path.join(root, 'mods/prodsovet/roles-model.js'));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'herdr-roles-'));

let n = 0;
async function test(name, fn) { await fn(); console.log(`ok ${++n} - ${name}`); }
const git = (cwd, ...args) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

try {
  // ── Pure model tests ──

  await test('three project key states, defaults inheritance, and 4-step click cycle', () => {
    let data = M.emptyRoles();
    data = M.applyOperations(data, [
      { scope: 'default', agentType: 'claude', value: 'helper' },
      { scope: 'default', agentType: 'agy', value: 'orchestrator' },
    ]);
    const proj = '/work/app';
    // 1) Absent project key -> inherits default
    let res = M.resolveRole(data, 'claude', proj);
    assert.equal(res.role, 'helper');
    assert.equal(res.source, 'default');
    assert.equal(res.projectState, undefined);
    assert.equal(res.defaultRole, 'helper');

    // Click cycle: undefined -> orchestrator -> helper -> null -> undefined
    let s = M.nextProjectState(res.projectState);
    assert.equal(s, 'orchestrator');
    data = M.applyOperations(data, [{ scope: 'project', projectKey: proj, agentType: 'claude', value: s }]);
    res = M.resolveRole(data, 'claude', proj);
    assert.equal(res.role, 'orchestrator');
    assert.equal(res.source, 'project');
    assert.equal(res.projectState, 'orchestrator');

    s = M.nextProjectState(res.projectState);
    assert.equal(s, 'helper');
    data = M.applyOperations(data, [{ scope: 'project', projectKey: proj, agentType: 'claude', value: s }]);
    res = M.resolveRole(data, 'claude', proj);
    assert.equal(res.role, 'helper');
    assert.equal(res.source, 'project');
    assert.equal(res.projectState, 'helper');

    // 3) Explicit null stops inheritance from default ("helper")
    s = M.nextProjectState(res.projectState);
    assert.equal(s, null);
    data = M.applyOperations(data, [{ scope: 'project', projectKey: proj, agentType: 'claude', value: s }]);
    res = M.resolveRole(data, 'claude', proj);
    assert.equal(res.role, null);
    assert.equal(res.source, 'project');
    assert.equal(res.projectState, null);
    assert.equal(res.defaultRole, 'helper');

    // Round-trip serialization preserves explicit null
    const parsed = M.parseRoles(M.serializeRoles(data));
    assert.equal(parsed.status, 'ok');
    assert.equal(parsed.data.projects[proj].claude, null);

    // 4) Back to undefined (inherit default) removes project entry when empty
    s = M.nextProjectState(res.projectState);
    assert.equal(s, undefined);
    data = M.applyOperations(data, [{ scope: 'project', projectKey: proj, agentType: 'claude', value: s }]);
    assert.equal(data.projects[proj], undefined);
    res = M.resolveRole(data, 'claude', proj);
    assert.equal(res.role, 'helper');
    assert.equal(res.source, 'default');
    assert.equal(res.projectState, undefined);
  });

  await test('deleting default removes key and leaves projects unassigned unless overridden', () => {
    let data = M.applyOperations(M.emptyRoles(), [
      { scope: 'default', agentType: 'codex', value: 'helper' },
      { scope: 'project', projectKey: '/work/a', agentType: 'codex', value: 'orchestrator' },
    ]);
    data = M.applyOperations(data, [{ scope: 'default', agentType: 'codex', value: undefined }]);
    assert.equal(data.defaults.codex, undefined);
    assert.equal(M.resolveRole(data, 'codex', '/work/b').role, null);
    assert.equal(M.resolveRole(data, 'codex', '/work/b').source, 'none');
    assert.equal(M.resolveRole(data, 'codex', '/work/a').role, 'orchestrator');
    assert.equal(M.resolveRole(data, 'codex', '/work/a').source, 'project');
  });

  await test('HOME is excluded before Git, remote machines and unverified metadata produce null key', () => {
    const home = '/home/dev';
    // Even if HOME itself has a git repo, HOME is never a project
    assert.equal(M.projectKey({
      cwd: home,
      home,
      meta: { kind: 'git', root: home, repo: `${home}/.git`, main: home },
    }), null);
    assert.equal(M.projectKey({
      cwd: `${home}/`,
      home,
      meta: { kind: 'folder', cwd: home },
    }), null);
    // Subfolder whose git root resolves to HOME is also rejected
    assert.equal(M.projectKey({
      cwd: `${home}/sub`,
      home,
      meta: { kind: 'git', root: home, repo: `${home}/.git`, main: home },
    }), null);
    // Normal subfolder in HOME (not a git repo rooted at HOME) IS a valid folder project
    assert.equal(M.projectKey({
      cwd: `${home}/notes`,
      home,
      meta: { kind: 'folder', cwd: `${home}/notes` },
    }), `${home}/notes`);
    // Remote machine -> null
    assert.equal(M.projectKey({
      cwd: '/srv/app',
      home,
      on: 'vps',
      meta: { kind: 'git', root: '/srv/app', repo: '/srv/app/.git', main: '/srv/app' },
    }), null);
    // Missing, unavailable, or inferred metadata -> null
    assert.equal(M.projectKey({ cwd: '/work/app', home, meta: null }), null);
    assert.equal(M.projectKey({ cwd: '/work/app', home, meta: { kind: 'git', main: '/work/app', unavailable: true } }), null);
    assert.equal(M.projectKey({ cwd: '/work/app', home, meta: { kind: 'git', main: '/work/app', inferred: true } }), null);
  });

  await test('Windows paths normalize case/separators and strip trailing .git identically to project-model', () => {
    const k1 = M.projectKey({
      cwd: 'C:/Work/Project',
      home: 'C:\\Users\\Dev',
      meta: { kind: 'git', repo: 'c:\\work\\project\\.git', root: 'C:/Work/Project' },
    });
    const k2 = M.projectKey({
      cwd: 'c:\\work\\project\\',
      home: 'c:/users/dev',
      meta: { kind: 'git', main: 'C:\\Work\\Project', root: 'c:\\work\\project' },
    });
    assert.equal(k1, 'c:\\work\\project');
    assert.equal(k1, k2);
    // Separate git-dir on Windows keeps git-common-dir
    const sepKey = M.projectKey({
      cwd: 'D:/repos/wt',
      home: 'C:\\Users\\Dev',
      meta: { kind: 'git', repo: 'D:/git/app.git', main: 'D:\\git\\app.git', root: 'D:\\repos\\wt' },
    });
    assert.equal(sepKey, 'd:\\git\\app.git');
    assert.equal(M.projectKey({ cwd: 'C:\\Users\\Dev', home: 'c:/users/dev', meta: { kind: 'folder', cwd: 'C:\\Users\\Dev' } }), null);
  });

  await test('agent type canonicalization: specific key wins, generic key uses app, generic without app is null', () => {
    assert.equal(M.normalizeAgentType('claude-code'), 'claude');
    assert.equal(M.normalizeAgentType('Claude'), 'claude');
    assert.equal(M.normalizeAgentType('antigravity'), 'agy');
    assert.equal(M.normalizeAgentType('antigravity-cli'), 'agy');
    assert.equal(M.normalizeAgentType('agy'), 'agy');
    assert.equal(M.normalizeAgentType('hermes-agent'), 'hermes');
    assert.equal(M.normalizeAgentType('codex'), 'codex');
    assert.equal(M.normalizeAgentType('pi'), 'pi'); // arbitrary specific key preserved
    // Specific key wins over app
    assert.equal(M.normalizeAgentType({ program: { key: 'claude-code' }, app: 'codex' }), 'claude');
    // Generic keys fall back to app
    assert.equal(M.normalizeAgentType({ program: { key: 'agent' }, app: 'claude-code' }), 'claude');
    assert.equal(M.normalizeAgentType({ program: { key: 'program' }, app: 'antigravity-cli' }), 'agy');
    assert.equal(M.normalizeAgentType({ program: { key: 'shell' }, app: 'pi' }), 'pi');
    // Generic keys without trustworthy app -> null
    assert.equal(M.normalizeAgentType({ program: { key: 'agent' }, app: null }), null);
    assert.equal(M.normalizeAgentType({ program: { key: 'program' }, app: '' }), null);
    assert.equal(M.normalizeAgentType({ program: { key: 'agent' }, app: 'agent' }), null);
    assert.equal(M.normalizeAgentType({ program: { key: 'program' }, app: 'bad app!' }), null);
    assert.equal(M.normalizeAgentType(null, null), null);
  });

  await test('parseRoles rejects corrupt JSON, invalid roles, bad shapes, and newer versions', () => {
    assert.equal(M.parseRoles(null).status, 'empty');
    assert.equal(M.parseRoles('').status, 'corrupt');
    assert.equal(M.parseRoles('{').status, 'corrupt');
    assert.equal(M.parseRoles('[]').status, 'corrupt');
    assert.equal(M.parseRoles(JSON.stringify({ defaults: {} })).status, 'corrupt');
    assert.equal(M.parseRoles(JSON.stringify({ version: 2, defaults: {} })).status, 'newer');
    assert.equal(M.parseRoles(JSON.stringify({ version: 1, defaults: { claude: 'boss' } })).status, 'corrupt');
    assert.equal(M.parseRoles(JSON.stringify({ version: 1, defaults: { claude: null } })).status, 'corrupt');
    assert.equal(M.parseRoles(JSON.stringify({ version: 1, projects: { '/x': 'bad' } })).status, 'corrupt');
    assert.equal(M.parseRoles(JSON.stringify({ version: 1, projects: { '/x': { claude: 'boss' } } })).status, 'corrupt');
  });

  await test('roles-rules.md includes required reread sentence, examples, null rule, and stays compact', () => {
    const md = M.renderRulesMarkdown({ dataDir: '/tmp/custom-herdr/data/prodsovet' });
    assert.ok(md.includes('перечитай roles.json и этот файл перед каждой новой задачей'));
    assert.ok(md.includes('/tmp/custom-herdr/data/prodsovet/roles.json'));
    assert.ok(md.includes('Symlink'));
    assert.ok(md.includes('worktree'));
    assert.ok(md.includes('git-dir'));
    assert.ok(md.includes('null'));
    assert.ok(M.byteLength(md) < 16384);
  });

  // ── Service + real filesystem / git / CAS concurrency tests ──

  function makeService({ initialDisk = null, homeDir = temp, appDir = path.join(temp, 'app-home') } = {}) {
    let disk = new Map();
    if (initialDisk !== null) disk.set(path.join(appDir, 'data/prodsovet/roles.json'), initialDisk);
    let now = 10000;
    let notifyCount = 0;
    let readHook = null;
    let writeHook = null;
    const host = {
      appHome: () => appDir,
      home: () => homeDir,
      checking: () => false,
      settings: () => ({}),
      shared: () => undefined,
      setShared: () => {},
      spaces: () => [],
      panes: () => [],
      focused: () => null,
      run: () => {},
      openOverlay: () => {},
      window: () => ({ active: true, platform: process.platform === 'win32' ? 'windows' : 'linux' }),
      readTextFile: async p => {
        if (readHook) await readHook(p, disk);
        return disk.has(p) ? disk.get(p) : null;
      },
      writeTextFile: async (p, text, expected) => {
        if (writeHook) await writeHook(p, text, expected, disk);
        const cur = disk.has(p) ? disk.get(p) : null;
        if (cur !== expected) throw new Error('CAS conflict');
        disk.set(p, text);
        return null;
      },
      exec: async (cmd, args, opts) => {
        if (cmd === 'mkdir') return { code: 0, stdout: '', stderr: '' };
        if (cmd === 'hc') return { code: 1, stdout: '', stderr: 'unavailable' };
        const r = spawnSync(cmd, args, { cwd: opts?.cwd, encoding: 'utf8' });
        return { code: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
      },
    };
    const ctx = vm.createContext({
      console, Date: { now: () => now }, JSON, Object, String, Number, Set, Map, Error, Boolean, Math, Array, Promise, TextEncoder,
      process,
    });
    // Use real Date.now when advancing via helper; replace with controllable clock
    ctx.Date = class extends Date { static now() { return now; } };
    const cache = new Map();
    const synth = (name, exports) => {
      const m = new vm.SyntheticModule(Object.keys(exports), function () {
        for (const [k, v] of Object.entries(exports)) this.setExport(k, v);
      }, { context: ctx, identifier: name });
      cache.set(name, m);
    };
    synth('herdr', host);
    const load = async name => {
      if (cache.has(name)) return cache.get(name);
      const m = new vm.SourceTextModule(fs.readFileSync(name, 'utf8'), { context: ctx, identifier: name });
      cache.set(name, m);
      await m.link((s, ref) => load(s.startsWith('.') ? path.resolve(path.dirname(ref.identifier), s) : s));
      return m;
    };
    const pending = [];
    const envCx = {
      notify: () => { notifyCount++; },
      spawn: fn => { const p = fn(envCx); pending.push(p); return p; },
      get notifies() { return notifyCount; },
    };
    return {
      disk,
      host,
      advance: ms => { now += ms; },
      setReadHook: fn => { readHook = fn; },
      setWriteHook: fn => { writeHook = fn; },
      cx: envCx,
      async flush() { while (pending.length) await Promise.all(pending.splice(0)); },
      async loadRoles() {
        const mod = await load(path.join(root, 'mods/prodsovet/roles.js'));
        await mod.evaluate();
        return mod.namespace;
      },
    };
  }

  await test('real Git: symlink, linked worktree, separate git-dir, and HOME resolve identically across service and model', async () => {
    const fakeHome = path.join(temp, 'home-dir');
    const realRepo = path.join(temp, 'real-repo');
    const wtDir = path.join(temp, 'wt-repo');
    const linkDir = path.join(temp, 'link-to-repo');
    const sepRepo = path.join(temp, 'sep-repo');
    const sepGit = path.join(temp, 'external-git', 'sep.git');
    const sepWt = path.join(temp, 'sep-wt');
    const plainDir = path.join(temp, 'plain-dir');

    fs.mkdirSync(fakeHome);
    fs.mkdirSync(realRepo);
    git(realRepo, 'init', '-q');
    git(realRepo, '-c', 'user.name=Test', '-c', 'user.email=t@e.t', 'commit', '--allow-empty', '-qm', 'init');
    git(realRepo, 'worktree', 'add', '-qb', 'feat', wtDir);
    fs.symlinkSync(realRepo, linkDir);

    fs.mkdirSync(path.dirname(sepGit), { recursive: true });
    fs.mkdirSync(sepRepo);
    git(sepRepo, 'init', '-q', `--separate-git-dir=${sepGit}`);
    git(sepRepo, '-c', 'user.name=Test', '-c', 'user.email=t@e.t', 'commit', '--allow-empty', '-qm', 'init');
    git(sepRepo, 'worktree', 'add', '-qb', 'feat2', sepWt);

    fs.mkdirSync(plainDir);

    const env = makeService({ homeDir: fakeHome });
    const { RolesService } = await env.loadRoles();
    const svc = new RolesService();

    const inspect = async (addr, cwd) => {
      svc.inspectTerminalProject(env.cx, addr, cwd, null);
      await env.flush();
      return svc.inspectTerminalProject(env.cx, addr, cwd, null);
    };

    const rMain = await inspect('t1', realRepo);
    const rWt = await inspect('t2', wtDir);
    const rLink = await inspect('t3', linkDir);
    const rSep = await inspect('t4', sepRepo);
    const rSepWt = await inspect('t5', sepWt);
    const rPlain = await inspect('t6', plainDir);
    const rHome = await inspect('t7', fakeHome);
    const rRemote = svc.inspectTerminalProject(env.cx, 'vps/t8', realRepo, 'vps');

    assert.equal(rMain.status, 'ready');
    assert.equal(rMain.projectKey, fs.realpathSync(realRepo));
    assert.equal(rWt.projectKey, rMain.projectKey);
    assert.equal(rLink.projectKey, rMain.projectKey);

    assert.equal(rSep.status, 'ready');
    assert.equal(rSep.projectKey, fs.realpathSync(sepGit));
    assert.equal(rSepWt.projectKey, rSep.projectKey);

    assert.equal(rPlain.status, 'ready');
    assert.equal(rPlain.projectKey, fs.realpathSync(plainDir));

    assert.equal(rHome.status, 'home');
    assert.equal(rHome.projectKey, null);
    assert.equal(rRemote.status, 'remote');
    assert.equal(rRemote.projectKey, null);
  });

  await test('CAS conflict of two editors preserves deletions and replays only own key operations', async () => {
    const appDir = path.join(temp, 'cas-app');
    const rolesPath = path.join(appDir, 'data/prodsovet/roles.json');
    const initial = M.serializeRoles({
      version: 1,
      defaults: { claude: 'orchestrator', agy: 'helper' },
      projects: { '/work/p1': { claude: 'helper', hermes: 'helper' } },
    });
    const env = makeService({ initialDisk: initial, appDir });
    const { RolesService } = await env.loadRoles();
    const editorA = new RolesService();
    const editorB = new RolesService();

    // Simulate Editor B writing right after Editor A reads `initial` and before Editor A's writeTextFile runs.
    let injected = false;
    env.setWriteHook(async (p) => {
      if (p !== rolesPath || injected) return;
      injected = true;
      await editorB.commit([
        { scope: 'project', projectKey: '/work/p1', agentType: 'hermes', value: undefined }, // B deletes hermes in /work/p1
        { scope: 'default', agentType: 'codex', value: 'helper' },                            // B adds default codex
      ]);
    });

    await editorA.commit([
      { scope: 'default', agentType: 'agy', value: undefined },                             // A deletes default agy
      { scope: 'project', projectKey: '/work/p1', agentType: 'claude', value: null },       // A sets explicit null
    ]);

    const finalDisk = M.parseRoles(env.disk.get(rolesPath)).data;
    assert.deepEqual(finalDisk, {
      version: 1,
      defaults: { claude: 'orchestrator', codex: 'helper' },
      projects: { '/work/p1': { claude: null } },
    });
  });

  await test('same-key concurrent edit: last successfully saved operation wins', async () => {
    const appDir = path.join(temp, 'cas-same');
    const rolesPath = path.join(appDir, 'data/prodsovet/roles.json');
    const initial = M.serializeRoles({
      version: 1,
      defaults: { claude: 'orchestrator' },
      projects: {},
    });
    const env = makeService({ initialDisk: initial, appDir });
    const { RolesService } = await env.loadRoles();
    const editorA = new RolesService();
    const editorB = new RolesService();

    let injected = false;
    env.setWriteHook(async (p) => {
      if (p !== rolesPath || injected) return;
      injected = true;
      await editorB.commit([{ scope: 'default', agentType: 'claude', value: 'helper' }]);
    });

    await editorA.commit([{ scope: 'default', agentType: 'claude', value: undefined }]);
    const finalDisk = M.parseRoles(env.disk.get(rolesPath)).data;
    assert.deepEqual(finalDisk, { version: 1, defaults: {}, projects: {} });
  });

  await test('corrupt or newer-version roles.json is never overwritten and surfaces error', async () => {
    for (const bad of ['{broken json', JSON.stringify({ version: 99, defaults: {} })]) {
      const appDir = path.join(temp, bad.startsWith('{b') ? 'bad-json' : 'bad-ver');
      const rolesPath = path.join(appDir, 'data/prodsovet/roles.json');
      const env = makeService({ initialDisk: bad, appDir });
      const { RolesService } = await env.loadRoles();
      const svc = new RolesService();

      await svc.refresh(env.cx, { force: true });
      assert.equal(svc.readOnly, true);
      assert.ok(svc.error === 'corrupt' || svc.error === 'newer');
      await assert.rejects(() => svc.commit([{ scope: 'default', agentType: 'claude', value: 'helper' }], env.cx));
      assert.equal(env.disk.get(rolesPath), bad);
    }
  });

  await test('roles-rules.md is created/updated via separate CAS only when changed, and focus refresh throttles at 2s', async () => {
    const appDir = path.join(temp, 'rules-app');
    const rolesPath = path.join(appDir, 'data/prodsovet/roles.json');
    const rulesPath = path.join(appDir, 'data/prodsovet/roles-rules.md');
    const env = makeService({ initialDisk: M.serializeRoles(M.emptyRoles()), appDir });
    const { RolesService } = await env.loadRoles();
    const svc = new RolesService();

    await svc.refresh(env.cx, { force: true });
    await new Promise(r => setTimeout(r, 10));
    const rulesText = env.disk.get(rulesPath);
    assert.ok(rulesText && rulesText.includes('перечитай roles.json и этот файл перед каждой новой задачей'));
    // Second ensureRulesFile is a no-op
    assert.equal(await svc.ensureRulesFile(), false);

    // External edit on disk: throttled under 2s, refreshed after 2s
    const updated = M.serializeRoles({ version: 1, defaults: { hermes: 'orchestrator' }, projects: {} });
    env.disk.set(rolesPath, updated);
    env.advance(1000);
    svc.refreshOnFocus(env.cx);
    await new Promise(r => setTimeout(r, 10));
    assert.equal(svc.data.defaults.hermes, undefined);

    env.advance(1500);
    svc.refreshOnFocus(env.cx);
    await new Promise(r => setTimeout(r, 10));
    assert.equal(svc.data.defaults.hermes, 'orchestrator');
  });

  console.log(`${n} role tests passed`);
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
