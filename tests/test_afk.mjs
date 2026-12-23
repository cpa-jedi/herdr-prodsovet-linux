import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// afk.js alone, on a mock host: what the popup's buttons store and launch.
const state = new Map(), disk = new Map(), runs = [], nodes = new Map();
const FILE = '/app/data/prodsovet/afk.json';
let folder = '/repo/sub';
const element = () => {
  const el = new Proxy({ events: {} }, { get: (o, k) => k === 'events' ? o.events : k === 'then' ? undefined : (...a) => {
    if (k === 'id') nodes.set(a[0], el);
    else if (k === 'when') { if (a[0]) a[1](el); }
    else if (String(k).startsWith('on_')) o.events[k] = a.at(-1);
    return el;
  } });
  return el;
};
const mocks = {
  'gpui-kit': { View: class {}, div: element },
  'gpui-base': { h_flex: element, v_flex: element },
  herdr: {
    appHome: () => '/app', readTextFile: async f => disk.get(f) ?? null,
    writeTextFile: async (f, text, was) => { assert.equal(disk.get(f) ?? null, was); disk.set(f, text); },
    shared: k => state.get(k), setShared: (k, v) => state.set(k, v), theme: () => ({}),
    props: () => ({ root: '/repo', name: 'repo', space: 's1', overlay: 'o' }),
    spaces: () => [{ id: 's1', folder }],
    run: (name, args) => runs.push({ name, args }), openOverlay() {}, closeOverlay() {},
    knownAgents: async () => [{ key: 'claude', installed: true, run: ['claude'] }],
  },
  './appearance.js': { L: en => en, radius: n => n, fontSize: () => 12 },
  './filesystem.js': {
    safeTheme: t => t, samePath: (a, b) => a === b, within: (a, b) => a === b || a.startsWith(b + '/'), native: p => p, isWindowsPath: () => false,
    python: async () => ({ code: 0, stdout: JSON.stringify({ project: '/repo', root: '/repo', local: 'dev', remote: 'hub', branch: 'release', url: 'host:x', urlSha: 'abc' }) }),
  },
  './roles.js': { roles: { data: {}, refresh() {} } },
  './roles-model.js': { normalizeAgentType: a => a.key },
  './agent-launch.js': { launchSpec: (_d, _t, _p, argv) => [...argv, '--model', 'm'] },
  './storage.js': { isRecord: v => v !== null && typeof v === 'object' && !Array.isArray(v) },
};
const context = vm.createContext({});
const projectModel = new vm.SourceTextModule(fs.readFileSync(new URL('../mods/prodsovet/project-model.js', import.meta.url), 'utf8'), { context });
await projectModel.link(name => new vm.SyntheticModule(Object.keys(mocks[name]), function () { for (const [k, v] of Object.entries(mocks[name])) this.setExport(k, v); }, { context }));
const mod = new vm.SourceTextModule(fs.readFileSync(new URL('../mods/prodsovet/afk.js', import.meta.url), 'utf8'), { context });
await mod.link(name => name === './project-model.js' ? projectModel : new vm.SyntheticModule(Object.keys(mocks[name]), function () {
  for (const [k, v] of Object.entries(mocks[name])) this.setExport(k, v);
}, { context }));
await mod.evaluate();
const { AfkMenu, afkLabel } = mod.namespace;

let pending;
const cx = { focus_handle: () => ({ focus() {} }), spawn: body => { pending = body(cx); }, notify() {}, stop_propagation() {} };
const view = new AfkMenu();
view.init(null, cx);
await pending;
const press = async id => {
  nodes.clear(); view.render(cx);
  pending = null; nodes.get(id).events.on_click({}, cx); await pending;
  assert.equal(view.error, null);
};
const record = () => JSON.parse(disk.get(FILE)).projects['/repo'];
const hours = ms => Math.round((ms - Date.now()) / 3600000);

// The push button stores what was shown, without the address, and does not turn the mode on.
await press('afk-push-90');
assert.deepEqual({ ...record().push, until: 0 }, { until: 0, local: 'dev', remote: 'hub', branch: 'release', urlSha: 'abc' });
assert.equal(record().until, undefined);
assert.match(afkLabel('/repo').text, /^↑\d\d:\d\d$/);
assert.match(afkLabel('/repo').tip, /^PUSH until \d\d:\d\d$/);
console.log('ok 1 - push window opens on its own');

// Any whole number of hours from 1 to 24.
for (let i = 0; i < 30; i++) await press('afk-more');
assert.equal(view.hours, 24);
await press('afk-10');
await press('afk-less');
await press('afk-start');
assert.equal(hours(record().until), 9);
assert.match(afkLabel('/repo').text, /^\d\d:\d\d$/);
assert.match(afkLabel('/repo').tip, /^AFK until \d\d:\d\d$/);
const tab = runs.find(r => r.name === 'tab.new').args;
assert.deepEqual([tab.space, tab.folder], ['s1', '/repo/sub']);
folder = '/repo'; await view.start(); assert.equal(runs.filter(r => r.name === 'tab.new').at(-1).args.folder, '/repo');
assert.deepEqual([...tab.argv.slice(0, -1)], ['claude', '--model', 'm', '--permission-mode', 'auto', '--settings', '{"permissions":{"denyInsteadOfPrompting":true}}']);
assert.match(tab.argv.at(-1), /AFK Mode is on[\s\S]*afk\.py status/);
console.log('ok 2 - start stores the chosen hours and opens a lead that never waits');

await press('afk-off');
assert.deepEqual(JSON.parse(disk.get(FILE)).projects, {});
assert.equal(afkLabel('/repo'), null);
console.log('ok 3 - turn off closes the mode and the push window');
