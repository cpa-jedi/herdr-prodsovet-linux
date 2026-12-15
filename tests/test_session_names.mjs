import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const S = await import(path.join(root, 'mods/prodsovet/session-names.js'));

let n = 0;
async function test(name, fn) {
  await fn();
  console.log(`ok ${++n} - ${name}`);
}

await test('normalizeSessionName trims, flattens line breaks, and caps at 60 code points safely', () => {
  assert.equal(S.normalizeSessionName('  Fix auth bug  '), 'Fix auth bug');
  assert.equal(S.normalizeSessionName('line1\n\tline2'), 'line1 line2');
  assert.equal(S.normalizeSessionName('   \t\n  '), '');
  assert.equal(S.normalizeSessionName(null), '');
  const long65 = 'a'.repeat(65);
  assert.equal(S.normalizeSessionName(long65).length, 60);
  const emoji62 = '🚀'.repeat(62);
  assert.equal([...S.normalizeSessionName(emoji62)].length, 60);
});

await test('customSessionName guards against invalid/prototype keys and returns null for blanks', () => {
  const map = S.sanitizeSessionNames({ t1: '  API worker ', t2: '   ', vps_t3: 123 });
  assert.deepEqual(map, { t1: 'API worker' });
  assert.equal(S.customSessionName(map, 't1'), 'API worker');
  assert.equal(S.customSessionName(map, 'constructor'), null);
  assert.equal(S.customSessionName(map, 'missing'), null);
  assert.equal(S.customSessionName(null, 't1'), null);
});

await test('applySessionNameUpdate sets, updates, skips no-ops, and deletes on empty reset', () => {
  const r1 = S.applySessionNameUpdate({}, 't1', '  Deploy PR  ');
  assert.equal(r1.changed, true);
  assert.equal(r1.name, 'Deploy PR');
  assert.deepEqual(r1.nextMap, { t1: 'Deploy PR' });

  const r2 = S.applySessionNameUpdate(r1.nextMap, 't1', 'Deploy PR   ');
  assert.equal(r2.changed, false);

  const r3 = S.applySessionNameUpdate(r1.nextMap, 't1', '   ');
  assert.equal(r3.changed, true);
  assert.equal(r3.name, '');
  assert.deepEqual(r3.nextMap, {});
});

await test('resolveSessionDisplayName respects priority: custom > manual tab.name > auto', () => {
  const manualTab = { id: 'tb1', name: 'Old manual', named: true };
  const autoProgramTab = { id: 'tb2', name: 'Codex', named: true };
  const numericTab = { id: 'tb3', name: '2', named: false };

  assert.equal(S.resolveSessionDisplayName({
    customName: 'Custom session',
    tab: manualTab,
    programName: 'Codex',
    autoName: 'Conversation title',
  }), 'Custom session');

  assert.equal(S.resolveSessionDisplayName({
    customName: '',
    tab: manualTab,
    programName: 'Codex',
    autoName: 'Conversation title',
  }), 'Old manual');

  // Auto-created `tab: "Codex"` is not treated as a manual override over conversation/live titles
  assert.equal(S.resolveSessionDisplayName({
    customName: '',
    tab: autoProgramTab,
    programName: 'Codex',
    autoName: 'Fix tests',
  }), 'Fix tests');

  assert.equal(S.resolveSessionDisplayName({
    customName: null,
    tab: numericTab,
    programName: 'Claude Code',
    autoName: 'Claude Code',
  }), 'Claude Code');
});

await test('tabLeadPane picks first agent terminal pane in split tabs, else first terminal pane', () => {
  const panes = [
    { pane: 'p0', tab: 'tb1', terminal: null, mod: 'files' },
    { pane: 'p1', tab: 'tb1', terminal: 't1', program: { agent: false, shell: true } },
    { pane: 'p2', tab: 'tb1', terminal: 't2', program: { agent: true } },
    { pane: 'p3', tab: 'tb1', terminal: 't3', program: { agent: true } },
  ];
  assert.equal(S.tabLeadPane(panes, 'tb1')?.terminal, 't2');
  assert.equal(S.tabLeadPane([{ pane: 'p4', tab: 'tb2', terminal: 't4', program: { agent: false } }], 'tb2')?.terminal, 't4');
  assert.equal(S.tabLeadPane(panes, 'tb-none'), null);
});

await test('pruneSessionNames removes stale dead entries while keeping live, archived, and offline remote keys', () => {
  const map = {
    t1: 'Live local',
    t2: 'Archived local',
    t3: 'Dead local',
    'vps/t4': 'Offline remote',
    'box/t5': 'Ready dead remote',
  };
  const { nextMap, removed } = S.pruneSessionNames(map, {
    liveAddresses: ['t1'],
    keepAddresses: ['t2'],
    readyMachines: ['', 'box'],
  });
  assert.equal(removed, 2);
  assert.deepEqual(nextMap, {
    t1: 'Live local',
    t2: 'Archived local',
    'vps/t4': 'Offline remote',
  });
});
