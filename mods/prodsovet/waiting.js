// SPDX-License-Identifier: Apache-2.0
// Pure helpers for selecting, sorting, and cycling through waiting ("blocked") sessions.

const isFiniteNum = (v) => typeof v === "number" && Number.isFinite(v);

export function waitingSince(item, terminal = null) {
  if (isFiniteNum(item?.since)) return item.since;
  if (isFiniteNum(terminal?.since)) return terminal.since;
  if (isFiniteNum(terminal?.status_ms)) return terminal.status_ms;
  return null;
}

export function waitingName(item, terminal = null, getTitle = null) {
  const custom = typeof getTitle === "function" ? getTitle(item, terminal) : "";
  return (
    item?.pane_name ||
    item?.name ||
    custom ||
    terminal?.name ||
    item?.title ||
    terminal?.title ||
    item?.template ||
    terminal?.template ||
    item?.tab_name ||
    item?.space_name ||
    item?.program?.name ||
    terminal?.program?.name ||
    item?.address ||
    ""
  );
}

/**
 * Collects all waiting ("blocked") sessions visible to SESSIONS: pane-owning
 * agents in `agentsList` plus live pane-less descendant sub-agents in
 * `terminalsList`, sorted oldest-waiting first (`since` ascending, `null` last),
 * then by name, then by address.
 */
export function waitingAgents(agentsList = [], terminalsList = [], panesList = [], getTitle = null) {
  const liveTerminals = new Map();
  const childrenByParent = new Map();
  for (const t of terminalsList ?? []) {
    if (!t?.address || t.state !== "live") continue;
    liveTerminals.set(t.address, t);
    if (t.parent) {
      let kids = childrenByParent.get(t.parent);
      if (!kids) {
        kids = [];
        childrenByParent.set(t.parent, kids);
      }
      kids.push(t);
    }
  }

  const listedAddresses = new Set();
  const byAddress = new Map();
  const roots = [];
  const visited = new Set();

  for (const a of agentsList ?? []) {
    if (!a?.address) continue;
    listedAddresses.add(a.address);
    if (!visited.has(a.address)) {
      visited.add(a.address);
      roots.push(a.address);
    }
    if (a.status === "blocked") {
      const term = liveTerminals.get(a.address) ?? null;
      byAddress.set(a.address, {
        address: a.address,
        pane: a.pane ?? null,
        since: waitingSince(a, term),
        name: waitingName(a, term, getTitle),
      });
    }
  }

  for (const p of panesList ?? []) {
    if (!p?.terminal || visited.has(p.terminal)) continue;
    visited.add(p.terminal);
    roots.push(p.terminal);
  }

  for (let i = 0; i < roots.length; i++) {
    const kids = childrenByParent.get(roots[i]);
    if (!kids) continue;
    for (const k of kids) {
      if (!visited.has(k.address)) {
        visited.add(k.address);
        roots.push(k.address);
      }
      if (listedAddresses.has(k.address) || byAddress.has(k.address)) continue;
      if (k.status === "blocked" || k.status === "error") {
        byAddress.set(k.address, {
          address: k.address,
          pane: null,
          since: waitingSince(k, k),
          name: waitingName(k, k, getTitle),
        });
      }
    }
  }

  return [...byAddress.values()].sort((a, b) => {
    const aHas = a.since !== null;
    const bHas = b.since !== null;
    if (aHas !== bHas) return aHas ? -1 : 1;
    if (aHas && bHas && a.since !== b.since) return a.since - b.since;
    const byName = String(a.name).localeCompare(String(b.name), undefined, { sensitivity: "base" });
    if (byName !== 0) return byName;
    return a.address < b.address ? -1 : a.address > b.address ? 1 : 0;
  });
}

/**
 * Picks the next waiting session in round-robin order: after `focusedTarget`
 * if it is currently waiting, else after `lastAddress` if still waiting, else
 * the first item in `list`.
 */
export function nextWaiting(list, focusedTarget = null, lastAddress = null) {
  if (!Array.isArray(list) || list.length === 0) return null;
  const candidates = typeof focusedTarget === "string"
    ? [focusedTarget]
    : [focusedTarget?.shown, focusedTarget?.terminal, focusedTarget?.agent].filter(Boolean);
  for (const addr of candidates) {
    const idx = list.findIndex((item) => item.address === addr);
    if (idx !== -1) return list[(idx + 1) % list.length];
  }
  if (lastAddress) {
    const idx = list.findIndex((item) => item.address === lastAddress);
    if (idx !== -1) return list[(idx + 1) % list.length];
  }
  return list[0];
}
