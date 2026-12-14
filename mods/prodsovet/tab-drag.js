// SPDX-License-Identifier: Apache-2.0
// Pure geometry and target-slot math for smooth project tab dragging.

export const TAB_GAP = 3;
export const DRAG_THRESHOLD = 5;
export const SETTLE_MS = 160;
export const TRANSITION_MS = 150;
export const CANCEL_MARGIN_X = 28;
export const CANCEL_MARGIN_Y = 24;
export const DEFAULT_TAB_WIDTH = 120;
export const NEIGHBOR_SPRING = { response: 180, damping: 1, epsilon: 0.5 };

/** Contiguous index range [min, max] within `tabs` sharing `tabs[from].owner`. */
export function ownerRange(tabs, from) {
  if (!Array.isArray(tabs) || from < 0 || from >= tabs.length) return null;
  const owner = tabs[from]?.owner;
  let min = from;
  let max = from;
  while (min > 0 && tabs[min - 1]?.owner === owner) min -= 1;
  while (max + 1 < tabs.length && tabs[max + 1]?.owner === owner) max += 1;
  return [min, max];
}

/** Whether `tabs[from]` has at least one same-owner sibling to reorder against. */
export function canDragInOwner(tabs, from) {
  const range = ownerRange(tabs, from);
  return Boolean(range && range[0] < range[1]);
}

/** Content-relative X start position of each tab slot given measured widths. */
export function computeSlotPositions(widths, gap = TAB_GAP) {
  const starts = new Array(widths.length);
  let x = 0;
  for (let i = 0; i < widths.length; i += 1) {
    starts[i] = x;
    x += (widths[i] ?? DEFAULT_TAB_WIDTH) + gap;
  }
  return starts;
}

/** True when a window mouse coordinate falls outside the padded strip box. */
export function pointerOutsideStrip(localPos, bounds, marginX = CANCEL_MARGIN_X, marginY = CANCEL_MARGIN_Y) {
  if (!localPos || !bounds) return false;
  if (!Number.isFinite(bounds.width) || !Number.isFinite(bounds.height) || bounds.width <= 0 || bounds.height <= 0) {
    return false;
  }
  return (
    localPos.x < -marginX ||
    localPos.x > bounds.width + marginX ||
    localPos.y < -marginY ||
    localPos.y > bounds.height + marginY
  );
}

/** Whether horizontal pointer travel exceeds the drag-activation threshold. */
export function crossedDragThreshold(dx, threshold = DRAG_THRESHOLD) {
  return Math.abs(dx) >= threshold;
}

/** Clamps visual drag offset cleanly around the owning space's tab range. */
export function clampDragDx({ tabs, widths, from, dx, gap = TAB_GAP, slack = 16 }) {
  const range = ownerRange(tabs, from);
  if (!range) return 0;
  const [minIdx, maxIdx] = range;
  const starts = computeSlotPositions(widths, gap);
  const minDx = starts[minIdx] - starts[from] - slack;
  const maxSlotLeft = starts[maxIdx] + (widths[maxIdx] ?? DEFAULT_TAB_WIDTH) - (widths[from] ?? DEFAULT_TAB_WIDTH);
  const maxDx = maxSlotLeft - starts[from] + slack;
  return Math.max(minDx, Math.min(maxDx, dx));
}

/** Computes target slot index inside `tabs[from].owner` using symmetric neighbor midpoints. */
export function computeTargetIndex({ tabs, widths, from, dx, gap = TAB_GAP, outside = false }) {
  if (outside) return from;
  const range = ownerRange(tabs, from);
  if (!range) return from;
  const [minIdx, maxIdx] = range;
  if (minIdx === maxIdx) return from;

  if (dx > 0) {
    let passed = 0;
    let target = from;
    for (let j = from + 1; j <= maxIdx; j += 1) {
      const span = (widths[j] ?? DEFAULT_TAB_WIDTH) + gap;
      const midpoint = passed + span / 2;
      if (dx >= midpoint) target = j;
      else break;
      passed += span;
    }
    return target;
  }

  if (dx < 0) {
    let passed = 0;
    let target = from;
    for (let j = from - 1; j >= minIdx; j -= 1) {
      const span = (widths[j] ?? DEFAULT_TAB_WIDTH) + gap;
      const midpoint = -(passed + span / 2);
      if (dx <= midpoint) target = j;
      else break;
      passed += span;
    }
    return target;
  }

  return from;
}

/** Horizontal left-offset (px) for each non-dragged tab to make room at `target`. */
export function computeNeighborShifts({ tabs, widths, from, target, gap = TAB_GAP, cancelled = false }) {
  const shifts = new Array(tabs.length).fill(0);
  if (cancelled || target === from || from < 0 || from >= tabs.length) return shifts;
  const span = (widths[from] ?? DEFAULT_TAB_WIDTH) + gap;
  if (target > from) {
    for (let i = from + 1; i <= target; i += 1) shifts[i] = -span;
  } else {
    for (let i = target; i < from; i += 1) shifts[i] = span;
  }
  return shifts;
}

/** Final content-relative X where the floating tab settles on release. */
export function computeSettledLeft({ widths, from, target, gap = TAB_GAP, cancelled = false }) {
  const starts = computeSlotPositions(widths, gap);
  if (from < 0 || from >= starts.length) return 0;
  if (cancelled || target === from || target < 0 || target >= starts.length) return starts[from];
  if (target < from) return starts[target];
  const targetWidth = widths[target] ?? DEFAULT_TAB_WIDTH;
  const fromWidth = widths[from] ?? DEFAULT_TAB_WIDTH;
  return starts[target] + targetWidth - fromWidth;
}

/** Builds arguments for `run("tab.move", ...)` or returns null if no move should occur. */
export function moveCommandArgs({ spaces, tabs, from, target }) {
  if (from === target || from < 0 || target < 0 || from >= tabs.length || target >= tabs.length) return null;
  const dragged = tabs[from];
  const dest = tabs[target];
  if (!dragged || !dest || dragged.id === dest.id || dragged.owner !== dest.owner) return null;
  const owner = spaces?.find(s => s.id === dragged.owner);
  const index = owner?.tabs?.findIndex(x => x.id === dest.id) ?? -1;
  if (index < 0) return null;
  return { id: dragged.id, index: index + 1 };
}
