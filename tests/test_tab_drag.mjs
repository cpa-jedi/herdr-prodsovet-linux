import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const D = await import(path.join(root, 'mods/prodsovet/tab-drag.js'));

let n = 0;
async function test(name, fn) {
  await fn();
  console.log(`ok ${++n} - ${name}`);
}

await test('ownerRange and canDragInOwner respect space boundaries and single-tab spaces', () => {
  const tabs = [
    { id: 's1-a', owner: 's1' },
    { id: 's1-b', owner: 's1' },
    { id: 's2-only', owner: 's2' },
    { id: 's3-a', owner: 's3' },
    { id: 's3-b', owner: 's3' },
    { id: 's3-c', owner: 's3' },
  ];
  assert.deepEqual(D.ownerRange(tabs, 0), [0, 1]);
  assert.deepEqual(D.ownerRange(tabs, 2), [2, 2]);
  assert.deepEqual(D.ownerRange(tabs, 4), [3, 5]);
  assert.equal(D.ownerRange(tabs, -1), null);
  assert.equal(D.canDragInOwner(tabs, 0), true);
  assert.equal(D.canDragInOwner(tabs, 2), false);
  assert.equal(D.canDragInOwner(tabs, 4), true);
});

await test('crossedDragThreshold enforces the 5 px start threshold', () => {
  assert.equal(D.crossedDragThreshold(0), false);
  assert.equal(D.crossedDragThreshold(4.9), false);
  assert.equal(D.crossedDragThreshold(-4.9), false);
  assert.equal(D.crossedDragThreshold(5), true);
  assert.equal(D.crossedDragThreshold(-5), true);
});

await test('computeTargetIndex uses symmetric midpoints across variable tab widths and respects owner bounds', () => {
  const tabs = [
    { id: 'a', owner: 's1' },
    { id: 'b', owner: 's1' },
    { id: 'c', owner: 's1' },
    { id: 'foreign', owner: 's2' },
  ];
  const widths = [50, 150, 60, 100]; // gap=3 => spans 53, 153, 63, 103
  // Dragging narrow tab 'a' (from=0) right: swap with b at 76.5, with c at 153 + 31.5 = 184.5; never enter s2
  assert.equal(D.computeTargetIndex({ tabs, widths, from: 0, dx: 76 }), 0);
  assert.equal(D.computeTargetIndex({ tabs, widths, from: 0, dx: 77 }), 1);
  assert.equal(D.computeTargetIndex({ tabs, widths, from: 0, dx: 184 }), 1);
  assert.equal(D.computeTargetIndex({ tabs, widths, from: 0, dx: 185 }), 2);
  assert.equal(D.computeTargetIndex({ tabs, widths, from: 0, dx: 500 }), 2);

  // Dragging wide tab 'b' (from=1) left past narrow tab 'a': midpoint is -(50 + 3)/2 = -26.5
  assert.equal(D.computeTargetIndex({ tabs, widths, from: 1, dx: -26 }), 1);
  assert.equal(D.computeTargetIndex({ tabs, widths, from: 1, dx: -27 }), 0);

  // Outside strip immediately restores original slot
  assert.equal(D.computeTargetIndex({ tabs, widths, from: 0, dx: 200, outside: true }), 0);
});

await test('computeNeighborShifts and computeSettledLeft match post-move flex positions cleanly', () => {
  const tabs = [
    { id: 'a', owner: 's1' },
    { id: 'b', owner: 's1' },
    { id: 'c', owner: 's1' },
  ];
  const widths = [60, 100, 80]; // starts: 0, 63, 166
  // Move a (60+3=63) to target=2 (after b and c): b and c shift -63; settled left = 166 + 80 - 60 = 186
  assert.deepEqual(D.computeNeighborShifts({ tabs, widths, from: 0, target: 2 }), [0, -63, -63]);
  assert.equal(D.computeSettledLeft({ widths, from: 0, target: 2 }), 186);

  // Move c (80+3=83) left to target=0: a and b shift +83; settled left = 0
  assert.deepEqual(D.computeNeighborShifts({ tabs, widths, from: 2, target: 0 }), [83, 83, 0]);
  assert.equal(D.computeSettledLeft({ widths, from: 2, target: 0 }), 0);

  // Cancelled drag restores zero shifts and original start X
  assert.deepEqual(D.computeNeighborShifts({ tabs, widths, from: 0, target: 2, cancelled: true }), [0, 0, 0]);
  assert.equal(D.computeSettledLeft({ widths, from: 1, target: 2, cancelled: true }), 63);
});

await test('pointerOutsideStrip detects out-of-bounds drops while allowing jitter within margin', () => {
  const bounds = { x: 100, y: 0, width: 400, height: 34 };
  assert.equal(D.pointerOutsideStrip({ x: 150, y: 12 }, bounds), false);
  assert.equal(D.pointerOutsideStrip({ x: 150, y: -24 }, bounds), false);
  assert.equal(D.pointerOutsideStrip({ x: 150, y: -25 }, bounds), true);
  assert.equal(D.pointerOutsideStrip({ x: 150, y: 59 }, bounds), true);
  assert.equal(D.pointerOutsideStrip({ x: 429, y: 12 }, bounds), true);
  assert.equal(D.pointerOutsideStrip(null, bounds), false);
});

await test('moveCommandArgs produces 1-based owner tab index and blocks cross-space moves', () => {
  const spaces = [
    { id: 's1', tabs: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] },
    { id: 's2', tabs: [{ id: 'd' }] },
  ];
  const tabs = [
    { id: 'a', owner: 's1' },
    { id: 'b', owner: 's1' },
    { id: 'c', owner: 's1' },
    { id: 'd', owner: 's2' },
  ];
  assert.deepEqual(D.moveCommandArgs({ spaces, tabs, from: 0, target: 2 }), { id: 'a', index: 3 });
  assert.deepEqual(D.moveCommandArgs({ spaces, tabs, from: 2, target: 0 }), { id: 'c', index: 1 });
  assert.equal(D.moveCommandArgs({ spaces, tabs, from: 0, target: 0 }), null);
  assert.equal(D.moveCommandArgs({ spaces, tabs, from: 0, target: 3 }), null);
});
