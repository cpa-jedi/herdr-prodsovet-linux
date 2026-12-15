// SPDX-License-Identifier: Apache-2.0
// Pure model for unified session/tab display names, normalization, priority, and pruning.

export const SESSION_NAMES_KEY = "prodsovet.sessionNames.v1";
export const MAX_SESSION_NAME_LEN = 60;

/** Normalizes user-entered session name: flattens line breaks, trims, caps at 60 code points. */
export function normalizeSessionName(raw) {
  if (typeof raw !== "string") return "";
  const cleaned = raw.replace(/[\r\n\t]+/g, " ").trim();
  if (!cleaned) return "";
  const chars = [...cleaned];
  return (chars.length > MAX_SESSION_NAME_LEN ? chars.slice(0, MAX_SESSION_NAME_LEN).join("") : cleaned).trimEnd();
}

/** Validates and returns a clean `{ [address]: normalizedName }` map from persisted `shared` data. */
export function sanitizeSessionNames(rawMap) {
  const out = {};
  if (!rawMap || typeof rawMap !== "object" || Array.isArray(rawMap)) return out;
  for (const [address, value] of Object.entries(rawMap)) {
    if (!address || typeof value !== "string") continue;
    const norm = normalizeSessionName(value);
    if (norm) out[address] = norm;
  }
  return out;
}

/** Safe lookup of a normalized custom name for `address` (returns null when unset). */
export function customSessionName(namesMap, address) {
  if (!namesMap || typeof namesMap !== "object" || typeof address !== "string" || !address) return null;
  if (!Object.hasOwn(namesMap, address)) return null;
  const norm = normalizeSessionName(namesMap[address]);
  return norm || null;
}

/** Pure update returning `{ nextMap, name, changed }`; empty `nextRaw` deletes the override. */
export function applySessionNameUpdate(namesMap, address, nextRaw) {
  const base = sanitizeSessionNames(namesMap);
  if (typeof address !== "string" || !address) return { nextMap: base, name: "", changed: false };
  const name = normalizeSessionName(nextRaw);
  const prev = Object.hasOwn(base, address) ? base[address] : "";
  if (name === prev) return { nextMap: base, name, changed: false };
  const nextMap = { ...base };
  if (name) nextMap[address] = name;
  else delete nextMap[address];
  return { nextMap, name, changed: true };
}

/** Prunes entries absent from live and kept address sets while sparing disconnected remote hosts. */
export function pruneSessionNames(namesMap, { liveAddresses = null, keepAddresses = null, readyMachines = null } = {}) {
  const base = sanitizeSessionNames(namesMap);
  if (!liveAddresses) return { nextMap: base, removed: 0 };
  const live = liveAddresses instanceof Set ? liveAddresses : new Set(liveAddresses);
  const keep = keepAddresses instanceof Set ? keepAddresses : new Set(keepAddresses ?? []);
  const ready = readyMachines instanceof Set ? readyMachines : readyMachines ? new Set(readyMachines) : null;
  const nextMap = {};
  let removed = 0;
  for (const [addr, name] of Object.entries(base)) {
    const slash = addr.indexOf("/");
    const machine = slash > 0 ? addr.slice(0, slash) : null;
    const machineReady = !ready || (machine === null ? ready.has("") : ready.has(machine));
    if (live.has(addr) || keep.has(addr) || !machineReady) {
      nextMap[addr] = name;
    } else {
      removed += 1;
    }
  }
  return { nextMap, removed };
}

/** Picks the primary (lead) pane of a tab: first agent pane with a terminal, else first terminal pane. */
export function tabLeadPane(allPanes, tabId) {
  if (!Array.isArray(allPanes) || !tabId) return null;
  const mine = allPanes.filter(p => p && p.tab === tabId);
  return mine.find(p => p.terminal && p.program?.agent) ?? mine.find(p => p.terminal) ?? mine[0] ?? null;
}

/** Returns `tab.name` only if it is a genuine user-given manual name (not auto-index or program default). */
export function manualTabName(tab, programName = null) {
  if (!tab?.named || typeof tab.name !== "string") return null;
  const name = tab.name.trim();
  if (!name || /^\d+$/.test(name) || /^tb\d+$/.test(name)) return null;
  if (programName && name === programName) return null;
  return name;
}

/** Unified display name resolution: custom session name > legacy manual tab name > auto fallback. */
export function resolveSessionDisplayName({ customName = null, tab = null, programName = null, autoName = "" } = {}) {
  const custom = normalizeSessionName(customName ?? "");
  if (custom) return custom;
  const manual = manualTabName(tab, programName);
  if (manual) return manual;
  return autoName ?? "";
}
