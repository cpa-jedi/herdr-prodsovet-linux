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
const watchCalls = [];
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
let pruneOverride = null;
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
  watchFolder: dir => {
    watchCalls.push(dir);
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
    if (command === 'python3' && args?.[0] === '-I' && args?.[1] === '-B' && args?.[2] === '-c' && pruneOverride) {
      return pruneOverride(args);
    }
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
async function load(name, key = null) {
  const resolved = path.isAbsolute(name) ? path.resolve(name) : name;
  const cacheKey = key ? `${resolved}#${key}` : resolved;
  if (cache.has(cacheKey)) return cache.get(cacheKey);
  const m = new vm.SourceTextModule(fs.readFileSync(resolved, 'utf8'), {context: ctx, identifier: resolved});
  cache.set(cacheKey, m);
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
  watchCalls.length = 0;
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
    assert.equal(fitImageSize(1600, 800, 0, 24), null);
    assert.equal(fitImageSize(1600, 800, 56, -5), null);
    assert.equal(fitImageSize(10000, 10, 50, 50), null);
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
    assert.deepEqual([images[0].w, images[0].h], [786, 393]);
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
    assert.deepEqual([images[0].w, images[0].h], [398, 199]);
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

  await test('R1-1: tiny tab fits within available bounds and hides image when too small, then restores', async () => {
    const file = path.join(root, 'resize.png');
    fs.writeFileSync(file, png(1600, 800));
    const {view} = await openTab(file);
    resetObservations();
    view.render(newCx());
    const resizeHandler = sizeHandlers.find(h => h.id === 'ft-image');
    assert.ok(resizeHandler);

    resizeHandler.fn({width: 90, height: 120}, newCx());
    resetObservations();
    view.render(newCx());
    assert.equal(images.length, 1);
    assert.ok(images[0].w <= 56 && images[0].h <= 24, `expected <= 56x24, got ${images[0].w}x${images[0].h}`);
    assert.deepEqual([images[0].w, images[0].h], [48, 24]);

    // Too little height: hide image instead of clamping up to 80px.
    resizeHandler.fn({width: 90, height: 80}, newCx());
    resetObservations();
    view.render(newCx());
    assert.equal(images.length, 0);
    assert.ok(!ids.includes('ft-image-frame'));
    assert.ok(ids.includes('ft-image-meta'));

    // Grow back: image reappears fitted to the larger area.
    resizeHandler.fn({width: 900, height: 600}, newCx());
    resetObservations();
    view.render(newCx());
    assert.equal(images.length, 1);
    assert.deepEqual([images[0].w, images[0].h], [866, 433]);
    await view.close();
  });

  await test('R1-2: tree rename/move reloads preview off-render, ignores stale replies and switches file type', async () => {
    const oldFile = path.join(root, 'orig.png');
    const movedFile = path.join(root, 'moved.png');
    const txtFile = path.join(root, 'moved.txt');
    const img2File = path.join(root, 'back.png');
    fs.writeFileSync(oldFile, png(200, 100));
    const {view} = await openTab(oldFile);
    const oldLink = path.join(appHomeDir, view.image.rel);
    assert.equal(fs.readlinkSync(oldLink), oldFile);

    // Move on disk and update shared files.documents like my-files tree does.
    fs.renameSync(oldFile, movedFile);
    const docs = {...shared.get('files.documents')};
    docs['img-tab'] = {...docs['img-tab'], file: movedFile};
    shared.set('files.documents', docs);

    // render() itself must do zero IO/process/InputState/EditorState/setShared/notify.
    resetObservations();
    const rCx = newCx();
    view.render(rCx);
    assert.equal(execCalls.length, 0);
    assert.equal(readCalls.length, 0);
    assert.equal(writeCalls.length, 0);
    assert.equal(inputNewCalls.length, 0);
    assert.equal(editorNewCalls.length, 0);
    assert.equal(setSharedCalls.length, 0);
    assert.equal(rCx.notifyCount, 0);
    assert.equal(images.length, 0);
    assert.ok(ids.includes('ft-image-loading'));
    await Promise.all(rCx.tasks);
    assert.equal(view.image.file, movedFile);
    const movedLink = path.join(appHomeDir, view.image.rel);
    assert.equal(fs.readlinkSync(movedLink), movedFile);
    resetObservations();
    view.render(newCx());
    assert.equal(images.length, 1);
    assert.ok(textById.get('ft-image-meta')?.includes('moved.png'));

    // Stale async result must not overwrite a newer path.
    const slowFile = path.join(root, 'slow.png');
    const finalFile = path.join(root, 'final.png');
    fs.writeFileSync(slowFile, png(50, 50));
    fs.writeFileSync(finalFile, png(32, 16));
    let releaseSlow;
    const slowGate = new Promise(resolve => { releaseSlow = resolve; });
    statOverride = async args => {
      if (args.includes(slowFile)) {
        await slowGate;
        return {code: 0, stdout: `81a4 ${fs.statSync(slowFile).size}\n`, stderr: ''};
      }
      const r = spawnSync('stat', args, {encoding: 'utf8'});
      return {code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? ''};
    };
    try {
      shared.set('files.documents', {...shared.get('files.documents'), 'img-tab': {...docs['img-tab'], file: slowFile}});
      const c1 = newCx();
      view.render(c1);
      await new Promise(resolve => setImmediate(resolve));
      shared.set('files.documents', {...shared.get('files.documents'), 'img-tab': {...docs['img-tab'], file: finalFile}});
      const c2 = newCx();
      view.render(c2);
      await Promise.all(c2.tasks);
      assert.equal(view.image.file, finalFile);
      assert.equal(view.image.w, 32);
      releaseSlow();
      await Promise.all(c1.tasks);
      assert.equal(view.image.file, finalFile);
      assert.equal(view.image.w, 32);
    } finally {
      statOverride = null;
    }

    // Switch type: image -> text.
    fs.writeFileSync(txtFile, 'now text');
    shared.set('files.documents', {...shared.get('files.documents'), 'img-tab': {...docs['img-tab'], file: txtFile}});
    const tCx = newCx();
    view.render(tCx);
    await tCx.tasks[0];
    assert.equal(view.image, null);
    assert.equal(view.code.value(), 'now text');

    // Switch type: clean text -> image must do zero IO/process/watch/InputState/EditorState/setShared/notify in render().
    fs.writeFileSync(img2File, png(24, 12));
    shared.set('files.documents', {...shared.get('files.documents'), 'img-tab': {...docs['img-tab'], file: img2File}});
    resetObservations();
    const iCx = newCx();
    view.render(iCx);
    assert.equal(execCalls.length, 0);
    assert.equal(readCalls.length, 0);
    assert.equal(writeCalls.length, 0);
    assert.equal(watchCalls.length, 0);
    assert.equal(inputNewCalls.length, 0);
    assert.equal(editorNewCalls.length, 0);
    assert.equal(setSharedCalls.length, 0);
    assert.equal(iCx.notifyCount, 0);
    await iCx.tasks[0];
    assert.equal(view.code, null);
    assert.equal(view.image.file, img2File);
    assert.equal(view.image.w, 24);
    await view.close();
  });

  await test('R2-2/R2-3: 7-day prune runs once before ln, preserves fresh/Markdown links, and close() deletes nothing', async () => {
    const cacheDir = path.join(appHomeDir, 'data/md-preview');
    fs.mkdirSync(cacheDir, {recursive: true});
    const listFt = () => fs.readdirSync(cacheDir).filter(n => n.startsWith('ft-'));
    for (const n of listFt()) fs.unlinkSync(path.join(cacheDir, n));

    const target = path.join(root, 'prune-target.png');
    fs.writeFileSync(target, png(12, 12));
    const mdLink = path.join(cacheDir, 'deadbeef.png');
    if (!fs.existsSync(mdLink)) fs.symlinkSync(target, mdLink);
    const oldLink = path.join(cacheDir, 'ft-0000000000000001.png');
    const freshLink = path.join(cacheDir, 'ft-0000000000000002.png');
    fs.symlinkSync(target, oldLink);
    fs.symlinkSync(target, freshLink);
    const eightDaysAgo = (Date.now() - 8 * 24 * 60 * 60 * 1000) / 1000;
    const oneDayAgo = (Date.now() - 24 * 60 * 60 * 1000) / 1000;
    fs.lutimesSync(oldLink, eightDaysAgo, eightDaysAgo);
    fs.lutimesSync(freshLink, oneDayAgo, oneDayAgo);

    // Fresh module instance so its module-level prunePromise has not run yet.
    const freshMod = await load(path.join(app, 'mods/file-tab/main.js'), 'r2-prune');
    await freshMod.evaluate();
    const FreshFileTab = freshMod.namespace.default;

    let releasePrune;
    const pruneGate = new Promise(resolve => { releasePrune = resolve; });
    const events = [];
    pruneOverride = async args => {
      events.push('prune-start');
      await pruneGate;
      const r = spawnSync('python3', args, {encoding: 'utf8'});
      events.push('prune-end');
      return {code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? ''};
    };

    try {
      const f1 = path.join(root, 'first-prune.png');
      fs.writeFileSync(f1, png(16, 10));
      storage.clear();
      shared.delete('files.documents');
      shared.delete('file-tab.open');
      space.tabs = [{id: 'img-tab', name: 'first-prune.png'}];
      props = {file: f1, on: null, space: 's1'};
      resetObservations();
      const cx1 = newCx();
      const v1 = new FreshFileTab();
      v1.init({}, cx1);
      await new Promise(resolve => setImmediate(resolve));
      // (b) ln must not start before prunePromise finishes.
      assert.deepEqual(events, ['prune-start']);
      assert.ok(!execCalls.some(c => c[0] === 'ln'));

      releasePrune();
      await cx1.tasks[0];
      assert.deepEqual(events, ['prune-start', 'prune-end']);
      assert.ok(execCalls.some(c => c[0] === 'ln'));

      // (a) old ft-* (> 7 days) deleted; fresh ft-* (1 day) and Markdown link preserved.
      assert.equal(fs.existsSync(oldLink), false);
      assert.equal(fs.lstatSync(freshLink).isSymbolicLink(), true);
      assert.equal(fs.lstatSync(mdLink).isSymbolicLink(), true);
      const link1 = path.join(appHomeDir, v1.image.rel);
      assert.equal(fs.lstatSync(link1).isSymbolicLink(), true);

      // Reopening / loading another image does not re-run prunePromise and reuses the hash name.
      const f2 = path.join(root, 'second-prune.png');
      fs.writeFileSync(f2, png(20, 12));
      resetObservations();
      props = {file: f2, on: null, space: 's1'};
      space.tabs = [{id: 'img-tab', name: 'second-prune.png'}];
      const cx2 = newCx();
      const v2 = new FreshFileTab();
      v2.init({}, cx2);
      await cx2.tasks[0];
      assert.deepEqual(events, ['prune-start', 'prune-end']);
      const link2 = path.join(appHomeDir, v2.image.rel);
      assert.equal(fs.lstatSync(link2).isSymbolicLink(), true);

      // (c) closing the tab deletes nothing.
      const idx = allPanes.findIndex(p => p.tab === 'img-tab');
      allPanes.splice(idx, 1);
      await v2.close();
      allPanes.push({tab: 'img-tab', mod: 'file-tab', cwd: null});
      assert.equal(fs.lstatSync(link2).isSymbolicLink(), true);
      assert.equal(fs.lstatSync(link1).isSymbolicLink(), true);
    } finally {
      pruneOverride = null;
    }
  });

  console.log(`${n} image preview tests passed`);
} finally {
  fs.rmSync(root, {recursive: true, force: true});
}
