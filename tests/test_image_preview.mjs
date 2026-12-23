// Image preview in file-tab (PNG, JPG/JPEG, GIF, WebP, SVG, ICO).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const app = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'herdr-image-preview-'));
const appHomeDir = path.join(root, 'app-home');
fs.mkdirSync(appHomeDir, {recursive: true});

const shared = new Map([['ui.lang', 'ru']]);
const storage = new Map();
let props = {};
let platform = 'linux';
let zoom = 1;
let focus = {space: 's1', tab: 'img-tab', terminal: null};
const space = {id: 's1', active: true, folder: root, machine: null, tabs: [{id: 'img-tab', name: 'shot.png'}]};
const allPanes = [{tab: 'img-tab', mod: 'file-tab', cwd: null}];
const execCalls = [];
const readCalls = [];
const writeCalls = [];
const inputNewCalls = [];
const editorNewCalls = [];
const notifyCalls = [];
const setSharedCalls = [];
const sizeHandlers = [];
const clickHandlers = new Map();
let images = [];
let ids = [];
let texts = [];
const textById = new Map();
let statOverride = null;
let lnFail = false;

function recordText(val) {
  if (typeof val === 'string' && val.length > 0) texts.push(val);
}

function makeElement(kind, arg) {
  let id = null;
  const info = {kind, arg, w: null, h: null, maxW: null, maxH: null};
  if (kind === 'image') images.push(info);
  const proxy = new Proxy({}, {
    get(_, key) {
      if (key === 'then') return undefined;
      return (...args) => {
        if (key === 'id') { id = args[0]; ids.push(args[0]); }
        else if (key === 'w') info.w = args[0];
        else if (key === 'h') info.h = args[0];
        else if (key === 'max_w') info.maxW = args[0];
        else if (key === 'max_h') info.maxH = args[0];
        else if (key === 'when' && args[0]) args[1](proxy);
        else if (key === 'child') { recordText(args[0]); if (id && typeof args[0] === 'string') textById.set(id, args[0]); }
        else if (key === 'on_size_change') sizeHandlers.push({id, fn: args[0]});
        else if (key === 'on_click' && id) clickHandlers.set(id, args[0]);
        return proxy;
      };
    },
  });
  return proxy;
}

const theme = () => ({
  background: '#111111', chrome: '#161616', surface: '#1a1a1a', popover: '#222222',
  border: '#333333', selection: '#223344', hover: '#2a2a2a', selected: '#303030',
  foreground: '#eeeeee', muted: '#bbbbbb', dim: '#888888', accent: '#6699cc', blocked: '#cc5555',
});

const host = {
  spaces: () => [space],
  panes: () => allPanes,
  focused: () => focus,
  home: () => os.homedir(),
  shared: k => shared.get(k),
  setShared: (k, v) => { setSharedCalls.push([k, v]); shared.set(k, v); },
  props: () => props,
  theme,
  settings: () => ({font_family: 'mono', zoom}),
  run() {},
  openOverlay() {},
  closeOverlay() {},
  notify: n => notifyCalls.push(n),
  appHome: () => appHomeDir,
  window: () => ({platform}),
  nextCommand: () => new Promise(() => {}),
  watchFolder: () => {
    const p = new Promise(() => {});
    p.cancel = () => {};
    return p;
  },
  readTextFile: async p => {
    readCalls.push(p);
    return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
  },
  writeTextFile: async (p, text) => {
    writeCalls.push(p);
    fs.writeFileSync(p, text);
  },
  exec: async (command, args) => {
    execCalls.push([command, ...args]);
    if (command === 'stat' && statOverride) return statOverride(args);
    if (command === 'ln' && lnFail) return {code: 1, stdout: '', stderr: 'ln failed'};
    if (command === 'python3' && args?.[0]?.endsWith('/mods/file-tab/image-size.py')) {
      const r = spawnSync('python3', ['-I', '-B', path.join(app, 'mods/file-tab/image-size.py'), ...args.slice(1)], {encoding: 'utf8'});
      return {code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? ''};
    }
    if (command === 'python3' && args?.[0]?.endsWith('/mods/my-files/system.py')) {
      return {code: 0, stdout: '{}', stderr: ''};
    }
    const r = spawnSync(command, args, {encoding: 'utf8'});
    return {code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? ''};
  },
};

const ctx = vm.createContext({
  console, Date, JSON, Object, String, Number, Set, Map, Error, Boolean, Math, Promise,
  localStorage: {
    getItem: k => storage.get(k) ?? null,
    setItem: (k, v) => storage.set(k, v),
    removeItem: k => storage.delete(k),
  },
});
const cache = new Map();
function synthetic(name, exports) {
  const m = new vm.SyntheticModule(Object.keys(exports), function () {
    for (const [k, v] of Object.entries(exports)) this.setExport(k, v);
  }, {context: ctx, identifier: name});
  cache.set(name, m);
  return m;
}
synthetic('herdr', host);
synthetic('gpui-kit', {
  View: class {},
  div: () => makeElement('div'),
  svg: p => makeElement('svg', p),
  image: p => makeElement('image', p),
});
synthetic('gpui-base', {
  v_flex: () => makeElement('v_flex'),
  h_flex: () => makeElement('h_flex'),
  ScrollHandle: {new: () => ({})},
  InputState: {new: opts => { inputNewCalls.push(opts); return {value: () => opts?.value ?? '', on() {}, focus() {}, release() {}}; }},
  Input: {new: () => makeElement('Input')},
  EditorState: {new: opts => { editorNewCalls.push(opts); return {value: () => opts?.value ?? '', on() {}, release() {}}; }},
  Editor: {new: () => makeElement('Editor')},
  TextView: {markdown: () => makeElement('markdown')},
  set_theme() {},
});
async function load(name) {
  const resolved = path.isAbsolute(name) ? path.resolve(name) : name;
  if (cache.has(resolved)) return cache.get(resolved);
  const m = new vm.SourceTextModule(fs.readFileSync(resolved, 'utf8'), {context: ctx, identifier: resolved});
  cache.set(resolved, m);
  await m.link((spec, ref) => load(spec.startsWith('.') ? path.resolve(path.dirname(ref.identifier), spec) : spec));
  return m;
}

const ftMod = await load(path.join(app, 'mods/file-tab/main.js'));
await ftMod.evaluate();
const FileTab = ftMod.namespace.default;
const {isImageExt, formatBytes, fitImageSize, MAX_IMAGE_BYTES} = ftMod.namespace;

const newCx = () => {
  let notifyCount = 0;
  const cx = {
    theme: () => ({appearance: 'dark', colors: {accent: '#000000'}, spacing: {}, radius: {}}),
    tasks: [],
    focus_handle: () => ({focus() {}}),
    get notifyCount() { return notifyCount; },
    notify() { notifyCount += 1; },
    stop_propagation() {},
    timer: {after() {}, every() {}},
    spawn(fn) { const p = fn(this); this.tasks.push(p); return p; },
  };
  return cx;
};

function resetObservations() {
  execCalls.length = 0;
  readCalls.length = 0;
  writeCalls.length = 0;
  inputNewCalls.length = 0;
  editorNewCalls.length = 0;
  notifyCalls.length = 0;
  setSharedCalls.length = 0;
  sizeHandlers.length = 0;
  clickHandlers.clear();
  images = [];
  ids = [];
  texts = [];
  textById.clear();
}

function png(w, h) {
  const crc = buf => {
    let c = ~0;
    for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1)); }
    return (~c) >>> 0;
  };
  const chunk = (kind, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(kind), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, c]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(Buffer.alloc(h * (w * 3 + 1)))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function ico(w, h) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  const entry = Buffer.alloc(16);
  entry[0] = w === 256 ? 0 : w;
  entry[1] = h === 256 ? 0 : h;
  return Buffer.concat([header, entry]);
}

async function openTab(file, on = null) {
  storage.clear();
  shared.delete('files.documents');
  shared.delete('file-tab.open');
  space.tabs = [{id: 'img-tab', name: path.basename(file)}];
  props = {file, on, space: 's1'};
  resetObservations();
  const cx = newCx();
  const view = new FileTab();
  view.init({}, cx);
  await cx.tasks[0];
  return {view, cx};
}

let n = 0;
async function test(name, fn) {
  await fn();
  console.log(`ok ${++n} - ${name}`);
}

try {
  await test('helpers classify image extensions, format sizes and fit without upscaling', () => {
    for (const ext of ['png', 'PNG', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico']) {
      assert.equal(isImageExt(ext), true, ext);
    }
    for (const ext of ['txt', 'md', 'js', 'json', 'mp4', '']) {
      assert.equal(isImageExt(ext), false, ext);
    }
    assert.equal(formatBytes(512), '512 Б');
    assert.equal(formatBytes(1536), '1.5 КБ');
    assert.equal(formatBytes(2 * 1024 * 1024), '2.0 МБ');
    assert.deepEqual({...fitImageSize(40, 20, 800, 600)}, {w: 40, h: 20});
    assert.deepEqual({...fitImageSize(1600, 800, 800, 600)}, {w: 800, h: 400});
    assert.deepEqual({...fitImageSize(800, 1600, 800, 600)}, {w: 300, h: 600});
    assert.equal(fitImageSize(0, 100, 800, 600), null);
  });

  await test('PNG opens as fitted symlink preview with caption, Open buttons and zero IO in render', async () => {
    const file = path.join(root, 'shot.png');
    fs.writeFileSync(file, png(1600, 800));
    const {view} = await openTab(file);
    assert.equal(readCalls.length, 0);
    assert.equal(editorNewCalls.length, 0);
    assert.ok(view.image?.rel?.startsWith('data/md-preview/ft-') && view.image.rel.endsWith('.png'));
    const linkPath = path.join(appHomeDir, view.image.rel);
    assert.equal(fs.lstatSync(linkPath).isSymbolicLink(), true);
    assert.equal(fs.readlinkSync(linkPath), file);
    assert.equal(view.image.w, 1600);
    assert.equal(view.image.h, 800);
    assert.equal(shared.get('files.documents')['img-tab'].file, file);

    // Verify render() performs no IO, processes, InputState.new, EditorState.new, setShared or cx.notify.
    resetObservations();
    const renderCx = newCx();
    view.render(renderCx);
    assert.equal(execCalls.length, 0);
    assert.equal(readCalls.length, 0);
    assert.equal(writeCalls.length, 0);
    assert.equal(inputNewCalls.length, 0);
    assert.equal(editorNewCalls.length, 0);
    assert.equal(setSharedCalls.length, 0);
    assert.equal(renderCx.notifyCount, 0);

    assert.equal(images.length, 1);
    assert.equal(images[0].arg, view.image.rel);
    assert.deepEqual([images[0].w, images[0].h], [788, 394]);
    assert.ok(ids.includes('ft-open'));
    assert.ok(ids.includes('ft-open-app'));
    assert.ok(texts.some(t => t.includes('shot.png') && t.includes('1600 × 800')));

    // Resize updates fit using zoom without upscaling small images.
    zoom = 2;
    const resizeHandler = sizeHandlers.find(h => h.id === 'ft-image');
    assert.ok(resizeHandler);
    const resizeCx = newCx();
    resizeHandler.fn({width: 864, height: 600}, resizeCx);
    assert.equal(resizeCx.notifyCount, 1);
    assert.deepEqual({width: view.previewSize.width, height: view.previewSize.height}, {width: 432, height: 300});
    resizeHandler.fn({width: 864, height: 600}, resizeCx);
    assert.equal(resizeCx.notifyCount, 1);
    resetObservations();
    view.render(newCx());
    assert.deepEqual([images[0].w, images[0].h], [400, 200]);
    zoom = 1;

    // "Open in app" button calls system.py open with the file path.
    await clickHandlers.get('ft-open-app')({}, newCx());
    assert.ok(execCalls.some(c => c[0] === 'python3' && c[1]?.endsWith('/mods/my-files/system.py') && JSON.parse(c[2]).action === 'open' && JSON.parse(c[2]).target === file));
  });

  await test('small PNG, SVG, ICO, JPG, JPEG, GIF and WebP preview without upscaling', async () => {
    const cases = [
      ['tiny.png', png(40, 20), 40, 20],
      ['logo.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60"></svg>', 120, 60],
      ['icon.ico', ico(64, 64), 64, 64],
      ['photo.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xd9]), null, null],
      ['alt.jpeg', Buffer.from([0xff, 0xd8, 0xff, 0xd9]), null, null],
      ['anim.gif', Buffer.concat([Buffer.from('GIF89a'), Buffer.from([20, 0, 10, 0]), Buffer.alloc(8)]), 20, 10],
      ['pic.webp', Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.from('VP8X'), Buffer.alloc(8), Buffer.from([99, 0, 0, 49, 0, 0])]), 100, 50],
    ];
    for (const [name, data, ew, eh] of cases) {
      const file = path.join(root, name);
      fs.writeFileSync(file, data);
      const {view} = await openTab(file);
      assert.equal(readCalls.length, 0, name);
      assert.equal(editorNewCalls.length, 0, name);
      assert.equal(view.image.w, ew, name);
      assert.equal(view.image.h, eh, name);
      resetObservations();
      view.render(newCx());
      assert.equal(images.length, 1, name);
      if (ew && eh) assert.deepEqual([images[0].w, images[0].h], [ew, eh], name);
      else assert.ok(images[0].maxW > 0 && images[0].maxH > 0, name);
      const metaText = textById.get('ft-image-meta');
      assert.ok(metaText?.includes(name), name);
      if (ew && eh) assert.ok(metaText.includes(`${ew} × ${eh}`), name);
      else assert.ok(!metaText.includes('×'), name);
    }
  });

  await test('image exactly at 20 MB limit still previews normally', async () => {
    const file = path.join(root, 'exact.png');
    fs.writeFileSync(file, png(12, 8));
    statOverride = () => ({code: 0, stdout: `81a4 ${MAX_IMAGE_BYTES}\n`, stderr: ''});
    try {
      const {view} = await openTab(file);
      assert.equal(view.image.tooLarge, false);
      assert.ok(view.image.rel?.endsWith('.png'));
      resetObservations();
      view.render(newCx());
      assert.equal(images.length, 1);
    } finally {
      statOverride = null;
    }
  });

  await test('image larger than 20 MB skips symlink/probe and keeps caption and buttons', async () => {
    const file = path.join(root, 'huge.png');
    fs.writeFileSync(file, png(10, 10));
    statOverride = () => ({code: 0, stdout: `81a4 ${MAX_IMAGE_BYTES + 1}\n`, stderr: ''});
    try {
      const {view} = await openTab(file);
      assert.equal(view.image.tooLarge, true);
      assert.equal(view.image.rel, null);
      assert.equal(readCalls.length, 0);
      assert.ok(!execCalls.some(c => c[0] === 'ln' || c[0] === 'mkdir' || c[0] === 'python3' || c[0] === 'sips'));
      resetObservations();
      view.render(newCx());
      assert.equal(images.length, 0);
      assert.ok(ids.includes('ft-image-large'));
      assert.ok(ids.includes('ft-open'));
      assert.ok(ids.includes('ft-open-app'));
      assert.ok(texts.some(t => t.includes('huge.png') && t.includes('20.0 МБ')));
    } finally {
      statOverride = null;
    }
  });

  await test('empty image, missing image, directory and ln failure show safe fallback without image()', async () => {
    const empty = path.join(root, 'empty.png');
    fs.writeFileSync(empty, '');
    const e1 = await openTab(empty);
    assert.equal(e1.view.image.empty, true);
    assert.ok(!execCalls.some(c => c[0] === 'ln'));
    resetObservations();
    e1.view.render(newCx());
    assert.equal(images.length, 0);
    assert.ok(ids.includes('ft-image-empty'));

    const missing = await openTab(path.join(root, 'missing.png'));
    assert.equal(missing.view.image, null);
    assert.ok(missing.view.error);

    const dir = path.join(root, 'dir.png');
    fs.mkdirSync(dir);
    const dirRes = await openTab(dir);
    assert.equal(dirRes.view.image, null);
    assert.ok(dirRes.view.error);

    const valid = path.join(root, 'ln-fail.png');
    fs.writeFileSync(valid, png(8, 8));
    lnFail = true;
    try {
      const failed = await openTab(valid);
      assert.equal(failed.view.image.rel, null);
      assert.ok(failed.view.image.error);
      resetObservations();
      failed.view.render(newCx());
      assert.equal(images.length, 0);
      assert.ok(ids.includes('ft-image-error'));
    } finally {
      lnFail = false;
    }
  });

  await test('non-image file uses text editor as before', async () => {
    const file = path.join(root, 'note.txt');
    fs.writeFileSync(file, 'hello world');
    const {view} = await openTab(file);
    assert.equal(view.image, null);
    assert.equal(view.code.value(), 'hello world');
    assert.ok(readCalls.length >= 1);
    assert.ok(!execCalls.some(c => c[0] === 'stat' || c[0] === 'ln'));
    await view.close();
  });

  await test('remote image and Windows keep previous readTextFile behavior', async () => {
    const file = path.join(root, 'remote.png');
    fs.writeFileSync(file, png(16, 16));
    const {view} = await openTab(file, 'builder');
    assert.equal(view.image, null);
    assert.equal(readCalls.length, 1);
    assert.ok(!execCalls.some(c => c[0] === 'stat' || c[0] === 'ln'));
    assert.ok(view.error);

    platform = 'windows';
    try {
      const win = await openTab(file, null);
      assert.equal(win.view.image, null);
      assert.equal(readCalls.length, 1);
      assert.ok(!execCalls.some(c => c[0] === 'stat' || c[0] === 'ln'));
    } finally {
      platform = 'linux';
    }
  });

  console.log(`${n} image preview tests passed`);
} finally {
  fs.rmSync(root, {recursive: true, force: true});
}
