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

  await test('three project key states, defaults inheritance, and 5-step click cycle (including reviewer)', () => {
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

    // Click cycle: undefined -> orchestrator -> helper -> reviewer -> null -> undefined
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

    // 3) reviewer role parses, serializes, and resolves explicitly
    s = M.nextProjectState(res.projectState);
    assert.equal(s, 'reviewer');
    data = M.applyOperations(data, [{ scope: 'project', projectKey: proj, agentType: 'claude', value: s }]);
    res = M.resolveRole(data, 'claude', proj);
    assert.equal(res.role, 'reviewer');
    assert.equal(res.source, 'project');
    assert.equal(res.projectState, 'reviewer');
    const parsedRev = M.parseRoles(M.serializeRoles(data));
    assert.equal(parsedRev.status, 'ok');
    assert.equal(parsedRev.data.projects[proj].claude, 'reviewer');

    // 4) Explicit null stops inheritance from default ("helper")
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

    // 5) Back to undefined (inherit default) removes project entry when empty
    s = M.nextProjectState(res.projectState);
    assert.equal(s, undefined);
    data = M.applyOperations(data, [{ scope: 'project', projectKey: proj, agentType: 'claude', value: s }]);
    assert.equal(data.projects[proj], undefined);
    res = M.resolveRole(data, 'claude', proj);
    assert.equal(res.role, 'helper');
    assert.equal(res.source, 'default');
    assert.equal(res.projectState, undefined);

    // Legacy roles.json (only orchestrator/helper/null) still parses and resolves identically
    const legacy = M.parseRoles(JSON.stringify({
      version: 1,
      defaults: { claude: 'orchestrator' },
      projects: { '/work/old': { claude: 'helper', agy: null } },
    }));
    assert.equal(legacy.status, 'ok');
    assert.equal(M.resolveRole(legacy.data, 'claude', '/work/old').role, 'helper');
    assert.equal(M.resolveRole(legacy.data, 'agy', '/work/old').role, null);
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
    assert.equal(M.normalizeAgentType('pi'), 'pi');
    assert.equal(M.normalizeAgentType('Pi'), 'pi');
    assert.equal(M.normalizeAgentType('pi-coding-agent'), 'pi');
    // Specific key wins over app
    assert.equal(M.normalizeAgentType({ program: { key: 'claude-code' }, app: 'codex' }), 'claude');
    assert.equal(M.normalizeAgentType({ program: { key: 'pi-coding-agent' }, app: 'codex' }), 'pi');
    // Generic keys fall back to app
    assert.equal(M.normalizeAgentType({ program: { key: 'agent' }, app: 'claude-code' }), 'claude');
    assert.equal(M.normalizeAgentType({ program: { key: 'program' }, app: 'antigravity-cli' }), 'agy');
    assert.equal(M.normalizeAgentType({ program: { key: 'shell' }, app: 'pi' }), 'pi');
    assert.equal(M.normalizeAgentType({ program: { key: 'agent' }, app: 'pi-coding-agent' }), 'pi');
    // Generic keys without trustworthy app -> null
    assert.equal(M.normalizeAgentType({ program: { key: 'agent' }, app: null }), null);
    assert.equal(M.normalizeAgentType({ program: { key: 'program' }, app: '' }), null);
    assert.equal(M.normalizeAgentType({ program: { key: 'agent' }, app: 'agent' }), null);
    assert.equal(M.normalizeAgentType({ program: { key: 'program' }, app: 'bad app!' }), null);
    assert.equal(M.normalizeAgentType(null, null), null);
    // Prototype property names (e.g. "constructor") are safe specific keys and survive save -> parse -> resolve
    assert.equal(M.normalizeAgentType('constructor'), 'constructor');
    const protoData = M.applyOperations(M.emptyRoles(), [
      { scope: 'default', agentType: 'constructor', value: 'orchestrator' },
      { scope: 'project', projectKey: '/work/proto', agentType: 'constructor', value: 'helper' },
    ]);
    const protoParsed = M.parseRoles(M.serializeRoles(protoData));
    assert.equal(protoParsed.status, 'ok');
    assert.equal(M.resolveRole(protoParsed.data, 'constructor', '/work/other').role, 'orchestrator');
    assert.equal(M.resolveRole(protoParsed.data, 'constructor', '/work/proto').role, 'helper');
  });

  await test('parseRoles rejects corrupt JSON, invalid roles, bad shapes, relative/duplicate keys, and newer versions', () => {
    assert.equal(M.parseRoles(null).status, 'empty');
    assert.equal(M.parseRoles('').status, 'corrupt');
    assert.equal(M.parseRoles('{').status, 'corrupt');
    assert.equal(M.parseRoles('[]').status, 'corrupt');
    assert.equal(M.parseRoles(JSON.stringify({ defaults: {} })).status, 'corrupt');
    assert.equal(M.parseRoles(JSON.stringify({ version: 3, defaults: {} })).status, 'newer');
    assert.equal(M.parseRoles(JSON.stringify({ version: 1, defaults: { claude: 'boss' } })).status, 'corrupt');
    assert.equal(M.parseRoles(JSON.stringify({ version: 1, defaults: { claude: null } })).status, 'corrupt');
    assert.equal(M.parseRoles(JSON.stringify({ version: 1, projects: { '/x': 'bad' } })).status, 'corrupt');
    assert.equal(M.parseRoles(JSON.stringify({ version: 1, projects: { '/x': { claude: 'boss' } } })).status, 'corrupt');
    // Relative project key and duplicate normalized keys are rejected as corrupt
    assert.equal(M.parseRoles(JSON.stringify({ version: 1, projects: { 'rel/path': { claude: 'helper' } } })).status, 'corrupt');
    assert.equal(M.parseRoles(JSON.stringify({ version: 1, projects: { '/work/app': { claude: 'helper' }, '/work/app/': { agy: 'helper' } } })).status, 'corrupt');
    assert.equal(M.parseRoles(JSON.stringify({ version: 1, defaults: { claude: 'helper', 'claude-code': 'orchestrator' } })).status, 'corrupt');
    assert.equal(M.parseRoles(JSON.stringify({ version: 1, defaults: { pi: 'helper', 'pi-coding-agent': 'orchestrator' } })).status, 'corrupt');
    assert.equal(M.projectKey({ cwd: '/work/app', home: null, meta: { kind: 'folder', cwd: '/work/app' } }), null);
    assert.equal(M.projectKey({ cwd: 'rel/app', home: '/home/dev', meta: { kind: 'folder', cwd: 'rel/app' } }), null);
  });

  await test('pi roles resolve from roles.json defaults, project overrides, null override, and pi-coding-agent alias', () => {
    const parsed = M.parseRoles(JSON.stringify({
      version: 1,
      defaults: { 'pi-coding-agent': 'helper' },
      projects: {
        '/work/coder': { pi: 'orchestrator' },
        '/work/muted': { 'pi-coding-agent': null },
      },
    }));
    assert.equal(parsed.status, 'ok');
    assert.equal(parsed.data.defaults.pi, 'helper');
    assert.equal(parsed.data.projects['/work/coder'].pi, 'orchestrator');
    assert.equal(parsed.data.projects['/work/muted'].pi, null);

    // Default fallback
    assert.deepEqual(M.resolveRole(parsed.data, 'pi', '/work/other'), {
      type: 'pi', role: 'helper', roles: ['helper'], models: {}, source: 'default', projectState: undefined, defaultRole: 'helper',
    });
    assert.equal(M.resolveRole(parsed.data, 'pi-coding-agent', '/work/other').role, 'helper');
    // Project override
    assert.deepEqual(M.resolveRole(parsed.data, { program: { key: 'pi' } }, '/work/coder'), {
      type: 'pi', role: 'orchestrator', roles: ['orchestrator'], models: {}, source: 'project', projectState: 'orchestrator', defaultRole: 'helper',
    });
    // Explicit null disables role despite default
    assert.deepEqual(M.resolveRole(parsed.data, { program: { key: 'pi-coding-agent' } }, '/work/muted'), {
      type: 'pi', role: null, roles: [], models: {}, source: 'project', projectState: null, defaultRole: 'helper',
    });
    // Serialization normalizes to canonical `pi` key
    const roundTrip = M.parseRoles(M.serializeRoles(parsed.data));
    assert.equal(roundTrip.status, 'ok');
    assert.deepEqual(roundTrip.data, parsed.data);
  });

  await test('roles.json v1 reads without loss and serializes as v2; v2 single-role objects write as strings', () => {
    const v1 = JSON.stringify({
      version: 1,
      defaults: { claude: 'orchestrator', pi: 'helper' },
      projects: { '/work/old': { claude: 'helper', codex: null } },
    });
    const parsed = M.parseRoles(v1);
    assert.equal(parsed.status, 'ok');
    assert.equal(parsed.data.version, 2);
    const out = JSON.parse(M.serializeRoles(parsed.data));
    assert.equal(out.version, 2);
    assert.deepEqual(out.defaults, { claude: 'orchestrator', pi: 'helper' });
    assert.deepEqual(out.projects, { '/work/old': { claude: 'helper', codex: null } });

    const withObj = M.applyOperations(M.emptyRoles(), [
      { scope: 'project', projectKey: '/work/p', agentType: 'claude', value: { roles: ['helper'], models: {} } },
      { scope: 'project', projectKey: '/work/p', agentType: 'pi', value: { roles: ['helper'], models: { helper: { model: 'deepseek/deepseek-v4.1-flash-1214' } } } },
    ]);
    assert.equal(withObj.projects['/work/p'].claude, 'helper');
    assert.deepEqual(withObj.projects['/work/p'].pi, {
      roles: ['helper'], models: { helper: { model: 'deepseek/deepseek-v4.1-flash-1214' } },
    });
    const round = JSON.parse(M.serializeRoles(withObj));
    assert.equal(round.version, 2);
    assert.equal(round.projects['/work/p'].claude, 'helper');
    assert.deepEqual(round.projects['/work/p'].pi, withObj.projects['/work/p'].pi);
    assert.deepEqual(M.parseRoles(JSON.stringify(round)).data, withObj);

    // Raw single-role objects normalize to strings on parse and serialize
    const raw = { version: 1, defaults: {}, projects: { '/work/p': { claude: { roles: ['helper'], models: {} } } } };
    assert.equal(M.parseRoles(JSON.stringify(raw)).data.projects['/work/p'].claude, 'helper');
    assert.equal(JSON.parse(M.serializeRoles(raw)).projects['/work/p'].claude, 'helper');
  });

  await test('entry helpers normalize roles/models and empty role lists delete entries', () => {
    assert.equal(M.makeEntry(['helper'], {}), 'helper');
    assert.equal(M.makeEntry(['helper'], { helper: {} }), 'helper');
    assert.deepEqual(M.makeEntry(['reviewer', 'orchestrator', 'helper', 'orchestrator'], {
      orchestrator: { model: 'claude-opus-5-6', effort: 'high' },
      helper: { model: 'claude-sonnet-5-6', effort: '' },
      reviewer: {},
      agy: { model: 'x' },
    }), {
      roles: ['orchestrator', 'helper', 'reviewer'],
      models: {
        orchestrator: { model: 'claude-opus-5-6', effort: 'high' },
        helper: { model: 'claude-sonnet-5-6' },
      },
    });
    assert.equal(M.makeEntry([], {}), undefined);
    assert.deepEqual(M.entryRoles('helper'), ['helper']);
    assert.deepEqual(M.entryRoles({ roles: ['reviewer', 'orchestrator'] }), ['orchestrator', 'reviewer']);
    assert.deepEqual(M.entryRoles(null), []);
    assert.deepEqual(M.entryModels({
      roles: ['helper'],
      models: { helper: { model: 'm1', effort: 'low' }, reviewer: { model: 'm2' } },
    }), { helper: { model: 'm1', effort: 'low' } });
    assert.deepEqual(M.entryModels('helper'), {});
    assert.equal(M.primaryRole(['helper', 'reviewer']), 'helper');
    assert.equal(M.primaryRole(['reviewer', 'helper', 'orchestrator']), 'orchestrator');
    assert.equal(M.primaryRole([]), null);

    // Empty roles list deletes the entry (like undefined); explicit null stays null
    const data = M.applyOperations(M.emptyRoles(), [
      { scope: 'project', projectKey: '/work/p', agentType: 'claude', value: 'helper' },
      { scope: 'project', projectKey: '/work/p', agentType: 'claude', value: { roles: [], models: {} } },
      { scope: 'default', agentType: 'pi', value: { roles: [], models: {} } },
    ]);
    assert.equal(data.projects['/work/p'], undefined);
    assert.deepEqual(data.defaults, {});
    const parsedEmpty = M.parseRoles(JSON.stringify({
      version: 2,
      defaults: { pi: { roles: [] } },
      projects: { '/work/p': { claude: { roles: [] }, codex: null } },
    }));
    assert.equal(parsedEmpty.status, 'ok');
    assert.deepEqual(parsedEmpty.data.defaults, {});
    assert.deepEqual(parsedEmpty.data.projects['/work/p'], { codex: null });
  });

  await test('invalid model, effort and role shapes are corrupt with specific errors', () => {
    const parse = value => M.parseRoles(JSON.stringify({
      version: 2, defaults: {}, projects: { '/work/p': { claude: value } },
    }));
    for (const model of [' bad', 'model;rm', 'a'.repeat(101), 'bad\nmodel', 123]) {
      const res = parse({ roles: ['helper'], models: { helper: { model } } });
      assert.equal(res.status, 'corrupt');
      assert.equal(res.error, 'invalid-model');
    }
    for (const effort of ['HIGH', 'high ', 'verylongeffort', '1', 7]) {
      const res = parse({ roles: ['helper'], models: { helper: { effort } } });
      assert.equal(res.status, 'corrupt');
      assert.equal(res.error, 'invalid-effort');
    }
    for (const bad of [{}, { roles: 'helper' }, { roles: ['boss'] }, { roles: ['helper'], models: 'x' }, 'boss', 42, []]) {
      const res = parse(bad);
      assert.equal(res.status, 'corrupt');
      assert.equal(res.error, 'invalid-role');
    }
    const badModelEntry = parse({ roles: ['helper'], models: { helper: 'x' } });
    assert.equal(badModelEntry.status, 'corrupt');
    assert.equal(badModelEntry.error, 'invalid-model');
    assert.equal(M.parseRoles(JSON.stringify({ version: 2, defaults: { claude: null }, projects: {} })).error, 'invalid-role');
    assert.throws(() => M.applyOperations(M.emptyRoles(), [{
      scope: 'project', projectKey: '/work/p', agentType: 'claude', value: { roles: ['helper'], models: { helper: { model: 'bad model!' } } },
    }]), /invalid-model/);
    assert.throws(() => M.makeEntry(['helper'], { helper: { effort: 'HIGH' } }), /invalid-effort/);
  });

  await test('resolveRole returns roles, models, and the primary role for multi-role entries', () => {
    const parsed = M.parseRoles(JSON.stringify({
      version: 2,
      defaults: { pi: { roles: ['helper'], models: { helper: { model: 'deepseek/deepseek-v4.1-flash-1214' } } } },
      projects: {
        '/work/multi': {
          claude: {
            roles: ['helper', 'orchestrator', 'helper'],
            models: {
              orchestrator: { model: 'claude-opus-5-6', effort: 'high' },
              helper: { model: 'claude-sonnet-5-6' },
            },
          },
        },
      },
    }));
    assert.equal(parsed.status, 'ok');
    const multi = M.resolveRole(parsed.data, 'claude', '/work/multi');
    assert.equal(multi.role, 'orchestrator');
    assert.deepEqual(multi.roles, ['orchestrator', 'helper']);
    assert.deepEqual(multi.models, {
      orchestrator: { model: 'claude-opus-5-6', effort: 'high' },
      helper: { model: 'claude-sonnet-5-6' },
    });
    assert.equal(multi.source, 'project');
    const def = M.resolveRole(parsed.data, 'pi', '/work/other');
    assert.equal(def.role, 'helper');
    assert.deepEqual(def.roles, ['helper']);
    assert.deepEqual(def.models, { helper: { model: 'deepseek/deepseek-v4.1-flash-1214' } });
    assert.equal(def.source, 'default');
  });

  await test('nextProjectState skips multi-role entries and carries models across single-role cycling', () => {
    assert.equal(M.nextProjectState({ roles: ['orchestrator', 'helper'] }), 'multi');
    assert.equal(M.nextProjectState({ roles: ['orchestrator', 'helper'], models: { helper: { model: 'm' } } }), 'multi');
    assert.deepEqual(
      M.nextProjectState({ roles: ['helper'], models: { helper: { model: 'claude-sonnet-5-6', effort: 'medium' } } }),
      { roles: ['reviewer'], models: { reviewer: { model: 'claude-sonnet-5-6', effort: 'medium' } } }
    );
    assert.equal(M.nextProjectState({ roles: ['reviewer'], models: { reviewer: { model: 'm' } } }), null);
    assert.equal(M.nextProjectState('orchestrator'), 'helper');
    assert.equal(M.nextProjectState('helper'), 'reviewer');
    assert.equal(M.nextProjectState('reviewer'), null);
    assert.equal(M.nextProjectState(null), undefined);
    assert.equal(M.nextProjectState(undefined), 'orchestrator');
  });

  await test('roles-rules.md includes reviewer role, delegated approvals, cleanup section, and drops old approval ban', () => {
    const md = M.renderRulesMarkdown({ dataDir: '/tmp/custom-herdr/data/prodsovet' });
    assert.ok(md.includes('перечитай roles.json и этот файл перед каждой новой задачей'));
    assert.ok(md.includes('/tmp/custom-herdr/data/prodsovet/roles.json'));
    assert.ok(md.includes('Symlink'));
    assert.ok(md.includes('worktree'));
    assert.ok(md.includes('git-dir'));
    assert.ok(md.includes('null'));
    assert.ok(md.includes('проверь повторно'));
    assert.ok(md.includes('not a git repository'));
    assert.ok(md.includes('--show-toplevel'));
    assert.ok(md.includes('--is-bare-repository'));
    assert.ok(md.includes('Не делает `git push` и не запускает других агентов.'));
    assert.ok(!md.includes('без явного задания'));
    assert.ok(!md.includes('одобряет только пользователь'));
    assert.ok(md.includes('Одобряет рутинные запросы разрешений у помощников и ревьюеров сам'));
    assert.ok(md.includes('Спрашивает пользователя'));
    assert.ok(md.includes('### Ревьюер (`reviewer`)'));
    assert.ok(md.includes('`PASS` или `FAIL`'));
    assert.ok(md.includes('## Уборка после задачи'));
    assert.ok(md.includes('**Удалить**'));
    assert.ok(md.includes('**Сохранить**'));
    assert.ok(md.includes('**Спросить пользователя**'));
    // New team rules and sections (HPS-A48).
    assert.ok(md.includes('Каждому, кто правит файлы проекта, выдаёт отдельный `git worktree` и ветку'));
    assert.ok(md.includes('без исключений'));
    assert.ok(md.includes('новую сессию (новый терминал) на **каждый раунд** ревью'));
    assert.ok(!md.includes('в той же сессии можно только следующие раунды'));
    assert.ok(md.includes('Задача на раунд со 2-го содержит только: диапазон коммитов исправлений'));
    assert.ok(md.includes('Длинная сессия перечитывает весь накопленный контекст на каждом шаге, её стоимость растёт быстрее числа шагов'));
    assert.ok(md.includes('Ревьюеру не давать большие файлы целиком (историю ревью, логи, сборки)'));
    assert.ok(md.includes('отчёт прошлого раунда — только раздел обязательных исправлений'));
    assert.ok(md.includes('В задаче на 1-й раунд ревью указывает диапазон коммитов'));
    assert.ok(!md.includes('каждый следующий раунд проверяет только обязательные исправления предыдущего'));
    assert.ok(md.includes('до 4 раундов ревью'));
    assert.ok(md.includes('`git diff --stat`'));
    assert.ok(md.includes('python3 -I /tmp/custom-herdr/mods/prodsovet/team/agent-limits.py <agent>'));
    assert.ok(md.includes('`hc-approve.py`'));
    assert.ok(md.includes('Правит файлы только в выданном `worktree`'));
    assert.ok(md.includes('даже если кажется, что больше никто не правит'));
    assert.ok(md.includes('только слияние и установка'));
    assert.ok(md.includes('Читает только дифф из задачи и названные файлы'));
    assert.ok(md.includes('один раз за раунд, на проверяемом коммите'));
    assert.ok(md.includes('Работает экономно: проверки одной командой, файлы читает нужными участками'));
    assert.ok(md.includes('одна сессия — один раунд'));
    assert.ok(md.includes('перевалила за ~40 шагов — выносит вердикт по проверенному и заканчивает'));
    assert.ok(!md.includes('Примерно после 40 шагов'));
    assert.ok(md.includes('по сути исследование, а не ревью'));
    assert.ok(md.includes('## Лимиты'));
    assert.ok(md.includes('делят один лимит OpenAI'));
    assert.ok(md.includes('## Инструменты'));
    assert.ok(md.includes('/tmp/custom-herdr/mods/prodsovet/team/hc-approve.py'));
    assert.ok(md.includes('/tmp/custom-herdr/mods/prodsovet/team/agent-limits.py'));
    assert.ok(md.includes('/tmp/custom-herdr/mods/prodsovet/team/backlog.py'));
    // Size and proportionality section (HPS-A65).
    assert.ok(md.includes('## Размер и соразмерность'));
    // Project backlog section (HPS-A61).
    assert.ok(md.includes('## Бэклог проекта'));
    assert.ok(md.includes('BACKLOG.local.md'));
    assert.ok(md.includes('BACKLOG.<имя>.local.md'));
    assert.ok(md.includes('не `local` и не `main`'));
    assert.ok(md.includes('на вкладку проекта (space id)'));
    assert.ok(md.includes('data/prodsovet/backlogs.json'));
    assert.ok(md.includes('`python3 -I /tmp/custom-herdr/mods/prodsovet/team/backlog.py list`'));
    assert.ok(md.includes('`current`'));
    assert.ok(md.includes('`use <имя>`'));
    assert.ok(md.includes('`## Новые`, `## Потом`, `## Сделано`'));
    assert.ok(md.includes('`-[ ]` новая, `-[~]` в работе, `-[x]` сделана'));
    assert.ok(md.includes('в git не добавлять'));
    // Fallback and Windows tool paths.
    const fallbackMd = M.renderRulesMarkdown({ dataDir: '/tmp/custom-other' });
    assert.ok(fallbackMd.includes('~/.config/herdr-app/mods/prodsovet/team/hc-approve.py'));
    assert.ok(fallbackMd.includes('~/.config/herdr-app/mods/prodsovet/team/agent-limits.py'));
    assert.ok(fallbackMd.includes('~/.config/herdr-app/mods/prodsovet/team/backlog.py'));
    const winMd = M.renderRulesMarkdown({ dataDir: 'C:\\Users\\dev\\.config\\herdr-app\\data\\prodsovet' });
    assert.ok(winMd.includes('C:\\Users\\dev\\.config\\herdr-app\\mods\\prodsovet\\team\\hc-approve.py'));
    assert.ok(winMd.includes('C:\\Users\\dev\\.config\\herdr-app\\mods\\prodsovet\\team\\agent-limits.py'));
    assert.ok(winMd.includes('C:\\Users\\dev\\.config\\herdr-app\\mods\\prodsovet\\team\\backlog.py'));
    // Hard stop after 4 review rounds & separate round reports (HPS-A54).
    assert.ok(md.includes('Каждый раунд ревью — отдельный файл отчёта (`<ID>-review-r<N>.md`)'));
    assert.ok(md.includes('отчёты не дописываются в один файл'));
    assert.ok(md.includes('После 4-го раунда оркестратор **обязан остановиться**'));
    assert.ok(md.includes('даже если вердикт FAIL; продолжать — только с согласия пользователя'));
    assert.ok(md.includes('Находки, которые не являются обязательными исправлениями прошлого раунда, — новая задача, её решает пользователь'));
    assert.ok(md.includes('Если сторож Codex сообщил о тяжёлой сессии — закрыть её и продолжать в новой'));
    assert.ok(md.includes('Пишет вердикт каждого раунда в отдельный файл'));
    assert.ok(md.includes('со 2-го раунда проверяет только обязательные исправления прошлого раунда и не ищет новое'));
    assert.ok(md.includes('отдельным списком «вне раунда», они не влияют на вердикт'));
    // Multi-role format, session selection, and launch flags (HPS-A55).
    assert.ok(md.includes('**Формат значения агента**'));
    assert.ok(md.includes('claude-opus-5-6'));
    assert.ok(md.includes('claude-sonnet-5-6'));
    assert.ok(md.includes('deepseek/deepseek-v4.1-flash-1214'));
    assert.ok(md.includes('**Если ролей несколько**'));
    assert.ok(md.includes('сессия, которую открыл пользователь (задача пришла не от ведущего), берёт `orchestrator`'));
    assert.ok(md.includes('сессия, запущенная ведущим с задачей (`<hc from=...>` или файл задачи в handoff), берёт роль, названную в файле задачи'));
    assert.ok(md.includes('она должна быть в списке, иначе `BLOCKED`'));
    assert.ok(md.includes('Если в задаче роль не названа — `helper`, если он есть в списке, иначе `reviewer`'));
    assert.ok(md.includes('В каждом файле задачи пиши роль исполнителя (`helper` или `reviewer`)'));
    assert.ok(md.includes('Запуская помощника или ревьюера, бери модель и уровень из `models[<роль>]` этого агента и передавай флагами (параметры `hc run` — до команды агента):'));
    assert.ok(md.includes('| `claude` | `--model M --effort E` |'));
    assert.ok(md.includes('| `codex` | `-m M -c model_reasoning_effort="E"`;'));
    assert.ok(md.includes('вместо `codex` пиши `"$(command -v codex)" --no-daemon` (имя занято шаблоном `hc`) |'));
    assert.ok(md.includes('| `agy` | `--model M --effort E` |'));
    assert.ok(md.includes('| `pi` | `--model M --thinking E` |'));
    assert.ok(md.includes('| `hermes` | `-m M` (уровень не передаётся) |'));
    assert.ok(md.includes('Если модели нет — запускай без флагов (модель агента по умолчанию).'));
    const roleRulesOnly = md.slice(md.indexOf('## Правила ролей'), md.indexOf('## Уборка после задачи')).replace(/^\|.*$/gm, '');
    assert.ok(!new RegExp(`(?:claude|codex|agy|antigravity|hermes|gemini)`, 'i').test(roleRulesOnly.replace(/сторож Codex/g, 'сторож')));
    const rulesPart = md.slice(md.indexOf('## Правила ролей'));
    assert.ok(!rulesPart.includes('/home/'));
    assert.ok(!new RegExp(`(?:${'il' + 'ya'}|${'dan' + 'iel'})`, 'i').test(rulesPart));
    assert.ok(M.byteLength(md) < 24576);
  });

  // ── Service + real filesystem / git / CAS concurrency tests ──

  function makeService({ initialDisk = null, homeDir = temp, appDir = path.join(temp, 'app-home') } = {}) {
    let disk = new Map();
    if (initialDisk !== null) disk.set(path.join(appDir, 'data/prodsovet/roles.json'), initialDisk);
    let now = 10000;
    let notifyCount = 0;
    let readHook = null;
    let writeHook = null;
    let hcFixture = null;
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
        if (cmd === 'hc') return hcFixture ? hcFixture(args) : { code: 1, stdout: '', stderr: 'unavailable' };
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
    const timers = [];
    const allTasks = [];
    const spawnTask = (fn, opts, viewTasks = null) => {
      let done = false;
      let cancelled = false;
      const task = {
        opts,
        cancel() { cancelled = true; done = true; },
        is_done: () => done,
        get cancelled() { return cancelled; },
      };
      allTasks.push(task);
      if (opts?.owner !== null && viewTasks) viewTasks.push(task);
      const p = Promise.resolve().then(async () => {
        if (cancelled) return new Promise(() => {});
        const res = await fn(makeAsyncCx(viewTasks));
        if (cancelled) return new Promise(() => {});
        return res;
      }).finally(() => { done = true; });
      if (!cancelled) pending.push(p);
      // Host Task has no `.then` method
      return { cancel: task.cancel, is_done: task.is_done };
    };
    const makeAsyncCx = (viewTasks = null) => {
      const acx = {
        notify: () => { notifyCount++; },
        timer: {
          every: (ms, fn) => { timers.push({ ms, fn, acx }); return { cancel() {}, is_done: () => false }; },
          after: (ms, fn) => { timers.push({ ms, fn, acx }); return { cancel() {}, is_done: () => false }; },
        },
        spawn: (fn, opts) => spawnTask(fn, opts, viewTasks),
      };
      return acx;
    };
    const makeSyncCx = (viewTasks = null) => {
      let expired = false;
      return {
        notify: () => { if (expired) throw new Error('Sync Context used after return'); notifyCount++; },
        spawn: (fn, opts) => spawnTask(fn, opts, viewTasks),
        expire: () => { expired = true; },
      };
    };
    const makeViewCx = () => {
      const viewTasks = [];
      let closed = false;
      const vcx = {
        notify: () => { if (closed) throw new Error('View closed'); notifyCount++; },
        timer: {
          every: (ms, fn) => { timers.push({ ms, fn, acx: vcx }); return { cancel() {}, is_done: () => closed }; },
          after: (ms, fn) => { timers.push({ ms, fn, acx: vcx }); return { cancel() {}, is_done: () => closed }; },
        },
        spawn: (fn, opts) => spawnTask(fn, opts, viewTasks),
        closeView: ({ forceCancelAll = false } = {}) => {
          closed = true;
          for (const t of forceCancelAll ? allTasks : viewTasks) t.cancel();
        },
        get viewTasks() { return viewTasks; },
      };
      return vcx;
    };
    const envCx = makeAsyncCx();
    return {
      disk,
      host,
      timers,
      allTasks,
      advance: ms => { now += ms; },
      setReadHook: fn => { readHook = fn; },
      setWriteHook: fn => { writeHook = fn; },
      setHcFixture: fn => { hcFixture = fn; },
      cx: envCx,
      makeSyncCx,
      makeAsyncCx,
      makeViewCx,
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
      version: 2,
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
    assert.deepEqual(finalDisk, { version: 2, defaults: {}, projects: {} });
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
    await env.flush();
    const rulesText = env.disk.get(rulesPath);
    assert.ok(rulesText && rulesText.includes('перечитай roles.json и этот файл перед каждой новой задачей'));
    // Second ensureRulesFile is a no-op
    assert.equal(await svc.ensureRulesFile(), false);

    // External edit on disk: throttled under 2s, refreshed after 2s
    const updated = M.serializeRoles({ version: 1, defaults: { hermes: 'orchestrator' }, projects: {} });
    env.disk.set(rolesPath, updated);
    env.advance(1000);
    svc.refreshOnFocus(env.cx);
    await env.flush();
    assert.equal(svc.data.defaults.hermes, undefined);

    env.advance(1500);
    svc.refreshOnFocus(env.cx);
    await env.flush();
    assert.equal(svc.data.defaults.hermes, 'orchestrator');
  });

  await test('host-faithful spawn/AsyncContext: refresh waits for read, never uses expired sync cx, and delayed read does not overwrite newer commit', async () => {
    const appDir = path.join(temp, 'race-app');
    const rolesPath = path.join(appDir, 'data/prodsovet/roles.json');
    const initial = M.serializeRoles({ version: 1, defaults: { claude: 'helper' }, projects: {} });
    const env = makeService({ initialDisk: initial, appDir });
    const { RolesService } = await env.loadRoles();
    const svc = new RolesService();

    // 1) Sync cx expired immediately after calling refresh()
    const syncCx = env.makeSyncCx();
    const refreshP = svc.refresh(syncCx, { force: true });
    syncCx.expire();
    await refreshP;
    assert.equal(svc.loaded, true);
    assert.equal(svc.data.defaults.claude, 'helper');

    // 2) Delayed read starts before commit, finishes after commit -> stale read is discarded
    let releaseRead;
    env.setReadHook(async (p) => {
      if (p === rolesPath && !releaseRead) {
        await new Promise(r => { releaseRead = r; });
      }
    });
    env.advance(5000);
    const slowRefresh = svc.refresh(env.makeSyncCx(), { force: true });
    // Wait a tick so slowRefresh is paused inside readTextFile
    await new Promise(r => setTimeout(r, 10));
    env.setReadHook(null);
    await svc.commit([{ scope: 'default', agentType: 'claude', value: 'orchestrator' }], env.makeAsyncCx());
    const committedAt = svc.lastLoadedAt;
    env.advance(500);
    releaseRead();
    await slowRefresh;
    assert.equal(svc.data.defaults.claude, 'orchestrator');
    assert.equal(svc.lastLoadedAt, committedAt);
  });

  await test('rapid clicks compute cycle from fresh queue state, handle external edits, and notify outside CAS try', async () => {
    const appDir = path.join(temp, 'rapid-app');
    const rolesPath = path.join(appDir, 'data/prodsovet/roles.json');
    const initial = M.serializeRoles({ version: 1, defaults: { claude: 'helper' }, projects: {} });
    const env = makeService({ initialDisk: initial, appDir });
    const { RolesService } = await env.loadRoles();
    const svc = new RolesService();
    await svc.refresh(env.cx, { force: true });

    // Pause first writeTextFile so two clicks queue before first CAS finishes
    let releaseWrite;
    let paused = false;
    env.setWriteHook(async (p) => {
      if (p === rolesPath && !paused) {
        paused = true;
        await new Promise(r => { releaseWrite = r; });
      }
    });
    const click1 = svc.cycleProjectRole('/work/p1', 'claude', env.makeAsyncCx());
    const click2 = svc.cycleProjectRole('/work/p1', 'claude', env.makeAsyncCx());
    await new Promise(r => setTimeout(r, 10));
    releaseWrite();
    await Promise.all([click1, click2]);
    // Click 1: undefined -> orchestrator; Click 2: orchestrator -> helper
    assert.equal(svc.data.projects['/work/p1'].claude, 'helper');

    // External editor changes state to null -> next click sees null and deletes key (back to inherit default)
    env.disk.set(rolesPath, M.serializeRoles({ version: 1, defaults: { claude: 'helper' }, projects: { '/work/p1': { claude: null } } }));
    await svc.cycleProjectRole('/work/p1', 'claude', env.makeAsyncCx());
    assert.equal(svc.data.projects['/work/p1'], undefined);

    // Dead subscriber throwing on notify() does not trigger CAS retry or fail commit
    const deadSub = { notify() { throw new Error('view closed'); } };
    svc.register(deadSub);
    let writeCount = 0;
    env.setWriteHook(async p => { if (p === rolesPath) writeCount++; });
    await svc.cycleProjectRole('/work/p1', 'claude', env.makeAsyncCx());
    assert.equal(writeCount, 1);
    assert.equal(svc.subscribers.has(deadSub), false);
    assert.equal(svc.data.projects['/work/p1'].claude, 'orchestrator');
  });

  await test('click cycle skips multi-role entries without writing and preserves models when cycling a single role', async () => {
    const appDir = path.join(temp, 'multi-cycle-app');
    const rolesPath = path.join(appDir, 'data/prodsovet/roles.json');
    const targetDir = path.join(temp, 'multi-cycle-dir');
    fs.mkdirSync(targetDir, { recursive: true });
    const realTarget = fs.realpathSync(targetDir);
    const initial = M.serializeRoles({
      version: 2,
      defaults: {},
      projects: {
        '/work/multi': { claude: { roles: ['orchestrator', 'helper'], models: { helper: { model: 'claude-sonnet-5-6' } } } },
        '/work/single': { claude: { roles: ['helper'], models: { helper: { model: 'claude-sonnet-5-6', effort: 'high' } } } },
        [realTarget]: { claude: { roles: ['orchestrator', 'helper'], models: { helper: { model: 'claude-sonnet-5-6' } } } },
      },
    });
    const env = makeService({ initialDisk: initial, appDir });
    const { RolesService } = await env.loadRoles();
    const svc = new RolesService();
    await svc.refresh(env.cx, { force: true });
    await env.flush();

    let writes = 0;
    env.setWriteHook(async p => { if (p === rolesPath) writes++; });
    assert.equal(await svc.cycleProjectRole('/work/multi', 'claude', env.makeAsyncCx()), 'multi');
    assert.equal(writes, 0);
    assert.deepEqual(JSON.parse(JSON.stringify(svc.data.projects['/work/multi'].claude)), {
      roles: ['orchestrator', 'helper'], models: { helper: { model: 'claude-sonnet-5-6' } },
    });

    await svc.cycleProjectRole('/work/single', 'claude', env.makeAsyncCx());
    assert.equal(writes, 1);
    assert.deepEqual(JSON.parse(JSON.stringify(svc.data.projects['/work/single'].claude)), {
      roles: ['reviewer'], models: { reviewer: { model: 'claude-sonnet-5-6', effort: 'high' } },
    });

    env.setHcFixture(args => args[0] === 'get' && args[1] === 't-multi'
      ? { code: 0, stdout: JSON.stringify({ address: 't-multi', state: 'live', created_ms: 100, cwd: targetDir }), stderr: '' }
      : { code: 1, stdout: '', stderr: '' });
    const outcome = await svc.verifyAndCycleProjectRole({
      address: 't-multi',
      rawCwd: targetDir,
      machine: null,
      createdMs: 100,
      expectedKey: realTarget,
      agentType: 'claude',
    }, env.cx);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.reason, 'multi');
    assert.equal(writes, 1);
  });

  await test('CAS retry recomputes click on fresh data: concurrent multi-role write returns multi without overwriting', async () => {
    const appDir = path.join(temp, 'click-cas-multi');
    const rolesPath = path.join(appDir, 'data/prodsovet/roles.json');
    const initial = M.serializeRoles({ version: 2, defaults: {}, projects: { '/work/p1': { claude: 'helper' } } });
    const env = makeService({ initialDisk: initial, appDir });
    const { RolesService } = await env.loadRoles();
    const editorA = new RolesService();
    const editorB = new RolesService();
    let injected = false;
    env.setWriteHook(async (p) => {
      if (p !== rolesPath || injected) return;
      injected = true;
      await editorB.commit([{
        scope: 'project', projectKey: '/work/p1', agentType: 'claude',
        value: { roles: ['orchestrator', 'helper'], models: { helper: { model: 'claude-sonnet-5-6' } } },
      }]);
    });
    assert.equal(await editorA.cycleProjectRole('/work/p1', 'claude', env.makeAsyncCx()), 'multi');
    const finalDisk = M.parseRoles(env.disk.get(rolesPath)).data;
    assert.deepEqual(finalDisk.projects['/work/p1'].claude, {
      roles: ['orchestrator', 'helper'], models: { helper: { model: 'claude-sonnet-5-6' } },
    });
  });

  await test('CAS retry carries the fresh single-role model instead of the stale one', async () => {
    const appDir = path.join(temp, 'click-cas-model');
    const rolesPath = path.join(appDir, 'data/prodsovet/roles.json');
    const initial = M.serializeRoles({
      version: 2,
      defaults: {},
      projects: { '/work/p1': { claude: { roles: ['helper'], models: { helper: { model: 'claude-sonnet-5-6', effort: 'medium' } } } } },
    });
    const env = makeService({ initialDisk: initial, appDir });
    const { RolesService } = await env.loadRoles();
    const editorA = new RolesService();
    const editorB = new RolesService();
    let injected = false;
    env.setWriteHook(async (p) => {
      if (p !== rolesPath || injected) return;
      injected = true;
      await editorB.commit([{
        scope: 'project', projectKey: '/work/p1', agentType: 'claude',
        value: { roles: ['helper'], models: { helper: { model: 'claude-opus-5-6', effort: 'high' } } },
      }]);
    });
    await editorA.cycleProjectRole('/work/p1', 'claude', env.makeAsyncCx());
    const finalDisk = M.parseRoles(env.disk.get(rolesPath)).data;
    assert.deepEqual(finalDisk.projects['/work/p1'].claude, {
      roles: ['reviewer'], models: { reviewer: { model: 'claude-opus-5-6', effort: 'high' } },
    });
  });

  await test('verifyAndCycleProjectRole CAS retry sees a concurrent multi-role write and returns multi without overwriting', async () => {
    const appDir = path.join(temp, 'verify-cas-multi');
    const rolesPath = path.join(appDir, 'data/prodsovet/roles.json');
    const targetDir = path.join(temp, 'verify-cas-multi-dir');
    fs.mkdirSync(targetDir, { recursive: true });
    const realTarget = fs.realpathSync(targetDir);
    const initial = M.serializeRoles({ version: 2, defaults: {}, projects: { [realTarget]: { claude: 'helper' } } });
    const env = makeService({ initialDisk: initial, appDir });
    const { RolesService } = await env.loadRoles();
    const svc = new RolesService();
    const editorB = new RolesService();
    await svc.refresh(env.cx, { force: true });
    await env.flush();
    env.setHcFixture(args => args[0] === 'get' && args[1] === 't-verify'
      ? { code: 0, stdout: JSON.stringify({ address: 't-verify', state: 'live', created_ms: 200, cwd: targetDir }), stderr: '' }
      : { code: 1, stdout: '', stderr: '' });
    let injected = false;
    env.setWriteHook(async (p) => {
      if (p !== rolesPath || injected) return;
      injected = true;
      await editorB.commit([{
        scope: 'project', projectKey: realTarget, agentType: 'claude',
        value: { roles: ['orchestrator', 'helper'], models: { helper: { model: 'claude-sonnet-5-6' } } },
      }]);
    });
    const outcome = await svc.verifyAndCycleProjectRole({
      address: 't-verify', rawCwd: targetDir, machine: null, createdMs: 200,
      expectedKey: realTarget, agentType: 'claude',
    }, env.cx);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.reason, 'multi');
    const finalDisk = M.parseRoles(env.disk.get(rolesPath)).data;
    assert.deepEqual(finalDisk.projects[realTarget].claude, {
      roles: ['orchestrator', 'helper'], models: { helper: { model: 'claude-sonnet-5-6' } },
    });
  });

  await test('HOME subfolder in git repo rooted at HOME matches rules, physicalHome failure blocks writes, and generation/TTL caches refresh', async () => {
    const dotfilesHome = path.join(temp, 'dot-home');
    const subFolder = path.join(dotfilesHome, 'sub');
    fs.mkdirSync(subFolder, { recursive: true });
    git(dotfilesHome, 'init', '-q');
    git(dotfilesHome, '-c', 'user.name=T', '-c', 'user.email=t@e', 'commit', '--allow-empty', '-qm', 'init');

    const env = makeService({ homeDir: dotfilesHome });
    const { RolesService } = await env.loadRoles();
    const svc = new RolesService();
    svc.inspectTerminalProject(env.cx, 't-dot', subFolder, null, 100);
    await env.flush();
    const dotRes = svc.inspectTerminalProject(env.cx, 't-dot', subFolder, null, 100);
    assert.equal(dotRes.status, 'home');
    assert.equal(dotRes.projectKey, null);

    // Physical HOME failure never falls back to raw home()
    const brokenEnv = makeService({ homeDir: path.join(temp, 'nonexistent-home') });
    const { RolesService: BrokenSvc } = await brokenEnv.loadRoles();
    const bsvc = new BrokenSvc();
    assert.equal(await bsvc.physicalHome(), null);
    assert.equal(await bsvc.resolveProjectKey({ cwd: subFolder, meta: { kind: 'folder', cwd: subFolder } }), null);

    // Symlink repoint + generation change + TTL refresh
    const repoA = path.join(temp, 'gen-a'), repoB = path.join(temp, 'gen-b'), sym = path.join(temp, 'gen-link');
    fs.mkdirSync(repoA); fs.mkdirSync(repoB);
    fs.symlinkSync(repoA, sym);
    svc.inspectTerminalProject(env.cx, 't-gen', sym, null, 1000);
    await env.flush();
    assert.equal(svc.inspectTerminalProject(env.cx, 't-gen', sym, null, 1000).projectKey, fs.realpathSync(repoA));

    // Repoint symlink; within TTL stays cached, after 15s TTL returns pending immediately and then revalidates to repoB
    fs.unlinkSync(sym); fs.symlinkSync(repoB, sym);
    assert.equal(svc.inspectTerminalProject(env.cx, 't-gen', sym, null, 1000).projectKey, fs.realpathSync(repoA));
    env.advance(16000);
    const inter = svc.inspectTerminalProject(env.cx, 't-gen', sym, null, 1000);
    assert.equal(inter.status, 'pending');
    assert.equal(inter.projectKey, null);
    await env.flush();
    assert.equal(svc.inspectTerminalProject(env.cx, 't-gen', sym, null, 1000).projectKey, fs.realpathSync(repoB));

    // Fallback `hc get` cwd expires with TTL and re-reads hc get
    let hcCwd = repoA;
    env.setHcFixture(args => args[0] === 'get' ? { code: 0, stdout: JSON.stringify({ cwd: hcCwd }), stderr: '' } : { code: 1, stdout: '', stderr: '' });
    svc.inspectTerminalProject(env.cx, 't-hc', null, null, 1500);
    await env.flush();
    assert.equal(svc.inspectTerminalProject(env.cx, 't-hc', null, null, 1500).projectKey, fs.realpathSync(repoA));
    hcCwd = repoB;
    env.advance(16000);
    const interHc = svc.inspectTerminalProject(env.cx, 't-hc', null, null, 1500);
    assert.equal(interHc.status, 'pending');
    await env.flush();
    assert.equal(svc.inspectTerminalProject(env.cx, 't-hc', null, null, 1500).projectKey, fs.realpathSync(repoB));
    env.setHcFixture(null);

    // New generation (createdMs=2000) does not reuse stale fallback cwd from createdMs=1000, checked AFTER flush
    svc.termCwds.set('t-gen2', { createdMs: 1000, cwd: repoA, at: 10000 });
    assert.equal(svc.inspectTerminalProject(env.cx, 't-gen2', null, null, 2000).status, 'pending');
    await env.flush();
    const g2 = svc.inspectTerminalProject(env.cx, 't-gen2', null, null, 2000);
    assert.equal(g2.status, 'unavailable');
    assert.equal(g2.projectKey, null);

    // Click-time verification aborts stale write when symlink moved A -> B before click
    const symClick = path.join(temp, 'click-link');
    fs.symlinkSync(repoA, symClick);
    svc.inspectTerminalProject(env.cx, 't-click', symClick, null, 3000);
    await env.flush();
    assert.equal(svc.inspectTerminalProject(env.cx, 't-click', symClick, null, 3000).projectKey, fs.realpathSync(repoA));
    fs.unlinkSync(symClick); fs.symlinkSync(repoB, symClick);
    env.setHcFixture(args => args[0] === 'get' && args[1] === 't-click'
      ? { code: 0, stdout: JSON.stringify({ address: 't-click', state: 'live', created_ms: 3000, cwd: symClick }), stderr: '' }
      : { code: 1, stdout: '', stderr: '' });
    const clickOutcome = await svc.verifyAndCycleProjectRole({
      address: 't-click',
      rawCwd: symClick,
      machine: null,
      createdMs: 3000,
      expectedKey: fs.realpathSync(repoA),
      agentType: 'claude',
    }, env.cx);
    assert.equal(clickOutcome.ok, false);
    assert.equal(clickOutcome.reason, 'stale-target');
    assert.equal(clickOutcome.actualKey, fs.realpathSync(repoB));
    assert.equal(svc.data.projects[fs.realpathSync(repoA)], undefined);
    assert.equal(svc.inspectTerminalProject(env.cx, 't-click', symClick, null, 3000).projectKey, fs.realpathSync(repoB));
    env.setHcFixture(null);

    // Invalid JSON / error / incomplete hc get with empty terminals() -> rejected, card invalidated, no write
    for (const badHc of [
      { code: 1, stdout: '', stderr: 'not found' },
      { code: 0, stdout: '{invalid json', stderr: '' },
      { code: 0, stdout: JSON.stringify({ address: 't-click', state: 'live', created_ms: 3000, cwd: 'rel/path' }), stderr: '' },
      { code: 0, stdout: JSON.stringify({ address: 'other', state: 'live', created_ms: 3000, cwd: symClick }), stderr: '' },
      { code: 0, stdout: JSON.stringify({ address: 't-click', state: 'finished', created_ms: 3000, cwd: symClick }), stderr: '' },
    ]) {
      svc.termProjects.set('t-click', { createdMs: 3000, rawCwd: symClick, status: 'ready', projectKey: fs.realpathSync(repoB), checkedAt: 10000 });
      env.setHcFixture(() => badHc);
      const badOutcome = await svc.verifyAndCycleProjectRole({
        address: 't-click',
        rawCwd: symClick,
        machine: null,
        createdMs: 3000,
        expectedKey: fs.realpathSync(repoB),
        agentType: 'claude',
      }, env.cx);
      assert.equal(badOutcome.ok, false);
      assert.equal(badOutcome.reason, 'stale-terminal');
      assert.equal(svc.termProjects.has('t-click'), false);
      assert.equal(svc.data.projects[fs.realpathSync(repoB)], undefined);
    }
    env.setHcFixture(null);

    // Terminal replaced after render (hc get reports new created_ms / cwd) -> click rejected without writing
    const symTerm = path.join(temp, 'term-change-link');
    fs.symlinkSync(repoA, symTerm);
    svc.inspectTerminalProject(env.cx, 't-swap', symTerm, null, 4000);
    await env.flush();
    assert.equal(svc.inspectTerminalProject(env.cx, 't-swap', symTerm, null, 4000).projectKey, fs.realpathSync(repoA));
    env.setHcFixture(args => args[0] === 'get' && args[1] === 't-swap'
      ? { code: 0, stdout: JSON.stringify({ address: 't-swap', state: 'live', created_ms: 4001, cwd: symTerm }), stderr: '' }
      : { code: 1, stdout: '', stderr: '' });
    const swapOutcome = await svc.verifyAndCycleProjectRole({
      address: 't-swap',
      rawCwd: symTerm,
      machine: null,
      createdMs: 4000,
      expectedKey: fs.realpathSync(repoA),
      agentType: 'claude',
    }, env.cx);
    assert.equal(swapOutcome.ok, false);
    assert.equal(swapOutcome.reason, 'stale-terminal');
    assert.equal(svc.data.projects[fs.realpathSync(repoA)], undefined);
    env.setHcFixture(null);

    // Symlink redirected A -> B WHILE click was waiting in queue behind a slow write -> no write to A
    const symQueued = path.join(temp, 'queued-link');
    fs.symlinkSync(repoA, symQueued);
    svc.inspectTerminalProject(env.cx, 't-q', symQueued, null, 5000);
    await env.flush();
    assert.equal(svc.inspectTerminalProject(env.cx, 't-q', symQueued, null, 5000).projectKey, fs.realpathSync(repoA));

    let releaseSlow;
    let slowBlocked = false;
    const rolesFile = path.join(temp, 'app-home', 'data/prodsovet/roles.json');
    env.setWriteHook(async p => {
      if (p === rolesFile && !slowBlocked) {
        slowBlocked = true;
        await new Promise(r => { releaseSlow = r; });
      }
    });
    env.setHcFixture(args => args[0] === 'get' && args[1] === 't-q'
      ? { code: 0, stdout: JSON.stringify({ address: 't-q', state: 'live', created_ms: 5000, cwd: symQueued }), stderr: '' }
      : { code: 1, stdout: '', stderr: '' });
    const slowWrite = svc.commit([{ scope: 'default', agentType: 'hermes', value: 'helper' }], env.cx);
    const queuedClick = svc.verifyAndCycleProjectRole({
      address: 't-q',
      rawCwd: symQueued,
      machine: null,
      createdMs: 5000,
      expectedKey: fs.realpathSync(repoA),
      agentType: 'claude',
    }, env.cx);
    await new Promise(r => setTimeout(r, 10));
    // Redirect A -> B while queuedClick is still waiting behind slowWrite
    fs.unlinkSync(symQueued);
    fs.symlinkSync(repoB, symQueued);
    env.setWriteHook(null);
    releaseSlow();
    await slowWrite;
    const queuedOutcome = await queuedClick;
    assert.equal(queuedOutcome.ok, false);
    assert.equal(queuedOutcome.reason, 'stale-target');
    assert.equal(queuedOutcome.actualKey, fs.realpathSync(repoB));
    assert.equal(svc.data.projects[fs.realpathSync(repoA)], undefined);
    assert.equal(svc.inspectTerminalProject(env.cx, 't-q', symQueued, null, 5000).projectKey, fs.realpathSync(repoB));
    env.setHcFixture(null);
  });

  await test('bare repository resolves identically to separate git-dir in UI and rules', async () => {
    const bareDir = path.join(temp, 'bare-repo.git');
    git(temp, 'init', '--bare', '-q', bareDir);
    const env = makeService({ homeDir: path.join(temp, 'bare-home') });
    fs.mkdirSync(path.join(temp, 'bare-home'));
    const { RolesService } = await env.loadRoles();
    const svc = new RolesService();
    svc.inspectTerminalProject(env.cx, 't-bare', bareDir, null, 400);
    await env.flush();
    const res = svc.inspectTerminalProject(env.cx, 't-bare', bareDir, null, 400);
    assert.equal(res.status, 'ready');
    assert.equal(res.projectKey, fs.realpathSync(bareDir));
  });

  await test('view close and forced task cancellation during pending read/write release shared waits cleanly on reopen', async () => {
    const appDir = path.join(temp, 'cancel-app');
    const rolesPath = path.join(appDir, 'data/prodsovet/roles.json');
    const env = makeService({ initialDisk: M.serializeRoles({ version: 1, defaults: { claude: 'helper' }, projects: {} }), appDir });
    const { RolesService } = await env.loadRoles();
    const svc = new RolesService();

    // 1) View close during pending refresh & commit: owner:null tasks survive view close and settle cleanly
    let releaseRead;
    env.setReadHook(async p => { if (p === rolesPath && !releaseRead) await new Promise(r => { releaseRead = r; }); });
    const v1 = env.makeViewCx();
    svc.register(v1);
    const r1 = svc.refresh(v1, { force: true });
    await new Promise(r => setTimeout(r, 5));
    v1.closeView(); // cancels view-owned tasks only
    svc.detach(v1);
    env.setReadHook(null);
    releaseRead();
    await r1;
    assert.equal(svc.loaded, true);

    let releaseWrite;
    env.setWriteHook(async p => { if (p === rolesPath && !releaseWrite) await new Promise(r => { releaseWrite = r; }); });
    const v2 = env.makeViewCx();
    svc.register(v2);
    const c1 = svc.commit([{ scope: 'default', agentType: 'claude', value: 'orchestrator' }], v2);
    await new Promise(r => setTimeout(r, 10));
    v2.closeView();
    svc.detach(v2);
    env.setWriteHook(null);
    releaseWrite();
    await c1;
    assert.equal(svc.data.defaults.claude, 'orchestrator');

    // 2) Forced task cancellation (even of owner:null tasks) recovers waits on detach/next call
    let stuckRead = false;
    env.setReadHook(async p => { if (p === rolesPath && !stuckRead) { stuckRead = true; await new Promise(() => {}); } });
    const v3 = env.makeViewCx();
    const rDead = svc.refresh(v3, { force: true });
    await new Promise(r => setTimeout(r, 5));
    v3.closeView({ forceCancelAll: true });
    svc.detach(v3);
    await rDead; // settled by recoverCancelledWaits()
    env.setReadHook(null);

    const v4 = env.makeViewCx();
    env.disk.set(rolesPath, M.serializeRoles({ version: 1, defaults: { agy: 'orchestrator' }, projects: {} }));
    await svc.refresh(v4, { force: true });
    assert.equal(svc.data.defaults.agy, 'orchestrator');

    // Forced cancellation of active write rejects active, continues ALREADY-QUEUED operation with fresh disk read, and runs new operation
    let stuckWrite = false;
    env.setWriteHook(async p => { if (p === rolesPath && !stuckWrite) { stuckWrite = true; await new Promise(() => {}); } });
    const activeOp = svc.commit([{ scope: 'default', agentType: 'codex', value: 'helper' }], v4);
    const alreadyQueuedOp = svc.commit([{ scope: 'default', agentType: 'hermes', value: 'helper' }], v4);
    await new Promise(r => setTimeout(r, 10));
    env.setWriteHook(null);
    v4.closeView({ forceCancelAll: true });
    svc.detach(v4);
    await assert.rejects(() => activeOp, /cancelled|отменено/i);
    await alreadyQueuedOp; // already-queued op must NOT hang!
    assert.equal(svc.data.defaults.codex, undefined);
    assert.equal(svc.data.defaults.hermes, 'helper');

    const v5 = env.makeViewCx();
    const newOp = svc.commit([{ scope: 'default', agentType: 'codex', value: 'orchestrator' }], v5);
    await newOp;
    assert.equal(svc.data.defaults.codex, 'orchestrator');
    assert.equal(svc.data.defaults.hermes, 'helper');
  });

  await test('ensureRulesFile surfaces errors in rulesError and clears on recovery', async () => {
    const appDir = path.join(temp, 'rules-err-app');
    const rulesPath = path.join(appDir, 'data/prodsovet/roles-rules.md');
    const env = makeService({ initialDisk: M.serializeRoles(M.emptyRoles()), appDir });
    const { RolesService } = await env.loadRoles();
    const svc = new RolesService();

    env.setWriteHook(async p => { if (p === rulesPath) throw new Error('disk full'); });
    await svc.refresh(env.cx, { force: true });
    assert.ok(svc.rulesError && svc.rulesError.includes('disk full'));

    env.setWriteHook(null);
    assert.equal(await svc.ensureRulesFile(), true);
    assert.equal(svc.rulesError, null);
  });

  console.log(`${n} role tests passed`);
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
