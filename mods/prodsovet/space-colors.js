// SPDX-License-Identifier: Apache-2.0
// ProdAdvice for Herdr: customized interface and behavior, 2026. See NOTICE.
// Space colors, shared by the agency picker and the PA-Advanced project tree
// (moved here unchanged from picker.js).
import { spaces, shared, setShared } from "herdr";
import { safeTheme } from "./filesystem.js";

// Space colors, kept by space id in shared "space.colors": a theme
// color name ("ansi6") or a picked #rrggbb. A space seen without one gets
// the theme color fewest spaces use, once; every mod does the same in the
// same order, so they agree, and adding or renaming spaces moves nothing.
const PROJECT_COLORS = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
function computeSpaceColors(spaceList = spaces()) {
  const prev = shared("space.colors") ?? {};
  const ids = new Set(spaceList.map((p) => p.id));
  const kept = Object.fromEntries(Object.entries(prev).filter(([id]) => ids.has(id)));
  let changed = Object.keys(kept).length !== Object.keys(prev).length;
  for (const p of spaceList) {
    if (kept[p.id] || p.name === "~") continue;
    const uses = (c) => Object.values(kept).filter((v) => v === c).length;
    kept[p.id] = PROJECT_COLORS.reduce((best, c) => (uses(c) < uses(best) ? c : best));
    changed = true;
  }
  return { kept, changed };
}
export function spaceColors({ persist = false, spaces: spaceList } = {}) {
  const { kept, changed } = computeSpaceColors(spaceList);
  if (persist && changed) setShared("space.colors", kept);
  return kept;
}
export function hasPendingSpaceColors(spaceList) {
  return computeSpaceColors(spaceList).changed;
}
export function syncSpaceColors(spaceList) {
  return spaceColors({ persist: true, spaces: spaceList });
}
export function spaceColor(t, p) {
  const st = safeTheme(t);
  if (p.name === "~") return st.dim;
  const c = spaceColors()[p.id] ?? PROJECT_COLORS[0];
  return c.startsWith("#") ? c : (st[c] ?? st.accent ?? st.muted);
}
