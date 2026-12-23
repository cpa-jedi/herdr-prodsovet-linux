// Agent launch flags tests: per-agent model/effort flags, validation reuse,
// immutable argv composition, launchSpec resolution, and rules table consistency.
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const L = await import(path.join(root, 'mods/prodsovet/agent-launch.js'));
const M = await import(path.join(root, 'mods/prodsovet/roles-model.js'));

let n = 0;
async function test(name, fn) {
  await fn();
  console.log(`ok ${++n} - ${name}`);
}

await test('constants expose flags, efforts and model suggestions for every agent', () => {
  assert.deepEqual({ ...L.MODEL_FLAGS }, {
    claude: '--model M --effort E',
    codex: '-m M -c model_reasoning_effort="E"',
    agy: '--model M --effort E',
    pi: '--model M --thinking E',
    hermes: '-m M',
  });
  assert.deepEqual({ ...L.EFFORTS }, {
    claude: ['low', 'medium', 'high', 'xhigh', 'max'],
    codex: ['minimal', 'low', 'medium', 'high', 'xhigh'],
    agy: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
    pi: ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
    hermes: [],
  });
  assert.deepEqual(L.MODEL_SUGGESTIONS.claude, ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5', 'claude-fable-5-2']);
  assert.deepEqual(L.MODEL_SUGGESTIONS.codex, ['gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna']);
  assert.deepEqual(L.MODEL_SUGGESTIONS.agy, ['Gemini Helium (High)', 'Gemini Helium (XHigh)', 'Gemini Hydrogen (High)', 'Gemini Neon (High)']);
  assert.deepEqual(L.MODEL_SUGGESTIONS.pi, [
    'deepseek/deepseek-v4.1-flash-1214', 'z-ai/glm-5.4', 'z-ai/glm-5.3-flash',
    'moonshotai/kimi-k3.1-pro', 'moonshotai/kimi-k3',
  ]);
  const md = M.renderRulesMarkdown();
  for (const [type, flags] of Object.entries(L.MODEL_FLAGS)) {
    assert.ok(md.includes(`| \`${type}\` | \`${flags}\``), `rules table flags for ${type}`);
  }
});

await test('withModelFlags appends validated flags for all five agents without mutating argv', () => {
  const base = ['agent', '--flag'];
  const cases = [
    ['claude', { model: 'claude-opus-5-6', effort: 'high' }, ['--model', 'claude-opus-5-6', '--effort', 'high']],
    ['codex', { model: 'gpt-6.2-sol', effort: 'xhigh' }, ['-m', 'gpt-6.2-sol', '-c', 'model_reasoning_effort="xhigh"']],
    ['agy', { model: 'Gemini Helium (High)', effort: 'max' }, ['--model', 'Gemini Helium (High)', '--effort', 'max']],
    ['pi', { model: 'deepseek/deepseek-v4.1-flash-1214', effort: 'off' }, ['--model', 'deepseek/deepseek-v4.1-flash-1214', '--thinking', 'off']],
    ['hermes', { model: 'hermes-4-405b', effort: 'high' }, ['-m', 'hermes-4-405b']],
  ];
  for (const [type, opts, flags] of cases) {
    const res = L.withModelFlags(type, base, opts);
    assert.deepEqual(res, [...base, ...flags], type);
    assert.notEqual(res, base);
    assert.deepEqual(base, ['agent', '--flag']);
  }
});

await test('withModelFlags copies argv without a model and adds valid effort independently', () => {
  const argv = ['claude'];
  const copy = L.withModelFlags('claude', argv);
  assert.deepEqual(copy, argv);
  assert.notEqual(copy, argv);
  assert.deepEqual(L.withModelFlags('claude', argv, {}), argv);
  assert.deepEqual(L.withModelFlags('claude', argv, { effort: 'high' }), ['claude', '--effort', 'high']);
  assert.deepEqual(L.withModelFlags('codex', ['codex'], { effort: 'minimal' }), ['codex', '-c', 'model_reasoning_effort="minimal"']);
  assert.deepEqual(L.withModelFlags('hermes', ['hermes'], { effort: 'high' }), ['hermes']);
});

await test('withModelFlags drops an effort not allowed for the agent and ignores unknown agents', () => {
  assert.deepEqual(L.withModelFlags('claude', ['claude'], { model: 'claude-opus-5-6', effort: 'minimal' }), ['claude', '--model', 'claude-opus-5-6']);
  assert.deepEqual(L.withModelFlags('codex', ['codex'], { model: 'gpt-6.2-sol', effort: 'max' }), ['codex', '-m', 'gpt-6.2-sol']);
  assert.deepEqual(L.withModelFlags('pi', ['pi'], { model: 'z-ai/glm-5.4', effort: 'HIGH' }), ['pi', '--model', 'z-ai/glm-5.4']);
  assert.deepEqual(L.withModelFlags('agy', ['agy'], { model: 'Gemini Neon (High)', effort: 'turbo' }), ['agy', '--model', 'Gemini Neon (High)']);
  assert.deepEqual(L.withModelFlags('unknown', ['x'], { model: 'valid-model', effort: 'high' }), ['x']);
  assert.deepEqual(L.withModelFlags(null, ['x'], { model: 'valid-model', effort: 'high' }), ['x']);
});

await test('withModelFlags ignores prototype keys and returns a fresh argv copy', () => {
  for (const type of ['constructor', '__proto__', 'toString']) {
    const argv = ['x'];
    const res = L.withModelFlags(type, argv, { model: 'valid-model', effort: 'high' });
    assert.deepEqual(res, ['x'], type);
    assert.notEqual(res, argv, type);
    argv.push('changed');
    assert.deepEqual(res, ['x'], type);
  }
  for (const table of [L.MODEL_FLAGS, L.EFFORTS, L.MODEL_SUGGESTIONS]) {
    assert.equal(Object.getPrototypeOf(table), null);
    for (const key of ['constructor', '__proto__', 'toString']) {
      assert.equal(Object.hasOwn(table, key), false);
      assert.equal(table[key], undefined);
    }
  }
});

await test('withModelFlags drops invalid model or effort strings using roles-model validation', () => {
  assert.deepEqual(L.withModelFlags('claude', ['claude'], { model: ' bad', effort: 'high' }), ['claude', '--effort', 'high']);
  assert.deepEqual(L.withModelFlags('claude', ['claude'], { model: 'a'.repeat(101) }), ['claude']);
  assert.deepEqual(L.withModelFlags('claude', ['claude'], { model: 'bad;model' }), ['claude']);
  assert.deepEqual(L.withModelFlags('claude', ['claude'], { model: '' }), ['claude']);
  assert.deepEqual(L.withModelFlags('claude', ['claude'], { model: 'claude-opus-5-6', effort: 'HIGH' }), ['claude', '--model', 'claude-opus-5-6']);
  assert.deepEqual(L.withModelFlags('claude', ['claude'], { model: 'claude-opus-5-6', effort: 'high ' }), ['claude', '--model', 'claude-opus-5-6']);
  for (const bad of [' bad', 'bad;model', 'a'.repeat(101)]) {
    const res = M.parseRoles(JSON.stringify({
      version: 2, defaults: {}, projects: { '/p': { claude: { roles: ['helper'], models: { helper: { model: bad } } } } },
    }));
    assert.equal(res.error, 'invalid-model');
  }
});

await test('launchSpec uses the primary role models from project, default, or none', () => {
  const data = M.parseRoles(JSON.stringify({
    version: 2,
    defaults: { pi: { roles: ['helper'], models: { helper: { model: 'deepseek/deepseek-v4.1-flash-1214', effort: 'medium' } } } },
    projects: {
      '/work/app': {
        claude: {
          roles: ['helper', 'orchestrator'],
          models: {
            orchestrator: { model: 'claude-opus-5-6', effort: 'high' },
            helper: { model: 'claude-sonnet-5-6', effort: 'medium' },
          },
        },
        codex: { roles: ['reviewer', 'orchestrator'], models: { reviewer: { model: 'gpt-6.2-sol', effort: 'high' } } },
      },
      '/work/off': { claude: null },
    },
  })).data;
  assert.deepEqual(
    L.launchSpec(data, 'claude', '/work/app', ['claude']),
    ['claude', '--model', 'claude-opus-5-6', '--effort', 'high']
  );
  // Primary role (orchestrator) has no model: no flags even though helper has one
  assert.deepEqual(L.launchSpec(data, 'codex', '/work/app', ['codex']), ['codex']);
  // Default fallback
  assert.deepEqual(
    L.launchSpec(data, 'pi', '/work/other', ['pi']),
    ['pi', '--model', 'deepseek/deepseek-v4.1-flash-1214', '--thinking', 'medium']
  );
  // Explicit null role
  const off = ['claude'];
  const offSpec = L.launchSpec(data, 'claude', '/work/off', off);
  assert.deepEqual(offSpec, off);
  assert.notEqual(offSpec, off);
  // No assignment at all
  assert.deepEqual(L.launchSpec(data, 'claude', '/work/unknown', ['claude']), ['claude']);
  // Agent alias resolves through normalizeAgentType
  assert.deepEqual(
    L.launchSpec(data, 'claude-code', '/work/app', ['claude']),
    ['claude', '--model', 'claude-opus-5-6', '--effort', 'high']
  );
});

console.log(`${n} agent launch tests passed`);
