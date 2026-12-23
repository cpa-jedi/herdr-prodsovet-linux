// SPDX-License-Identifier: Apache-2.0
// Pure model for Claude Code per-project skill overrides (settings.local.json).
// No `herdr` import and no IO: open-project.js wires UI/IO and tests run directly.

export const OVERRIDE_VALUES = ["on", "name-only", "user-invocable-only", "off"];
export const UI_SKILL_STATES = ["on", "user-invocable-only", "off"];

const isPlainObj = v => v !== null && typeof v === "object" && !Array.isArray(v);
const isValidName = v => typeof v === "string" && v.trim().length > 0 && !/[\r\n\0]/.test(v);

export const emptyDict = () => Object.create(null);
export function setOwn(obj, key, value) {
  Object.defineProperty(obj, key, { value, enumerable: true, writable: true, configurable: true });
  return obj;
}
export function toSafeDict(src) {
  const out = emptyDict();
  if (!isPlainObj(src)) return out;
  for (const [k, v] of Object.entries(src)) setOwn(out, k, v);
  return out;
}

// Extract top-level `name:` from YAML frontmatter (`--- ... ---`), falling back to dir name.
export function parseFrontmatterName(text, fallbackDir = "") {
  const fallback = typeof fallbackDir === "string" ? fallbackDir.trim() : "";
  if (typeof text !== "string" || !text) return fallback;
  const clean = text.startsWith("\ufeff") ? text.slice(1) : text;
  const match = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(clean);
  if (!match) return fallback;
  const lines = match[1].split(/\r?\n/);
  for (const line of lines) {
    // Only top-level (unindented) `name:` keys.
    const m = /^name[ \t]*:[ \t]*(.*)$/.exec(line);
    if (!m) continue;
    let val = m[1].trim();
    if (!val) return fallback;
    if (val[0] === '"' || val[0] === "'") {
      const quote = val[0];
      const end = val.indexOf(quote, 1);
      if (end > 1 && val.slice(end + 1).trim().replace(/^#.*$/, "") === "") {
        val = val.slice(1, end).trim();
      } else {
        return fallback;
      }
    } else {
      val = val.replace(/[ \t]+#.*$/, "").trim();
      if (val === "|" || val === ">" || val === "|-" || val === ">-" || val === "|+" || val === ">+") {
        return fallback;
      }
    }
    return isValidName(val) ? val : fallback;
  }
  return fallback;
}

export function normalizeSkillAction(state) {
  return UI_SKILL_STATES.includes(state) ? state : null;
}

// Parse `<project>/.claude/settings.local.json` text into `{ status, data, overrides, error? }`.
// Missing file (`null`) maps to all skills "on". Malformed JSON or non-object root /
// non-object `skillOverrides` returns `status: "corrupt"` so callers never overwrite it.
export function parseSkillOverrides(text) {
  if (text === null || text === undefined) {
    return { status: "missing", data: emptyDict(), overrides: emptyDict() };
  }
  if (typeof text !== "string" || !text.trim()) {
    return { status: "corrupt", data: null, overrides: emptyDict(), error: "invalid-json" };
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { status: "corrupt", data: null, overrides: emptyDict(), error: "invalid-json" };
  }
  if (!isPlainObj(parsed)) {
    return { status: "corrupt", data: null, overrides: emptyDict(), error: "invalid-root" };
  }
  const data = toSafeDict(parsed);
  const overrides = emptyDict();
  if (Object.hasOwn(data, "skillOverrides") && data.skillOverrides !== undefined) {
    if (!isPlainObj(data.skillOverrides)) {
      return { status: "corrupt", data: null, overrides: emptyDict(), error: "invalid-skill-overrides" };
    }
    for (const [k, v] of Object.entries(data.skillOverrides)) {
      setOwn(overrides, k, v);
    }
  }
  return { status: "ok", data, overrides };
}

// Return the current override state for a skill. Missing key means "on".
export function effectiveSkillState(overrides, name) {
  if (!isPlainObj(overrides) || !Object.hasOwn(overrides, name)) return "on";
  const val = overrides[name];
  if (val === "off" || val === "user-invocable-only" || val === "name-only") return val;
  return "on";
}

// Deduplicate user and project skills by name (project wins over user), sorted by name.
export function mergeSkillLists(userSkills = [], projectSkills = []) {
  const byName = new Map();
  const add = (list, defaultScope) => {
    for (const item of list ?? []) {
      const dir = typeof item?.dir === "string" ? item.dir : "";
      const rawName = typeof item?.name === "string" && item.name.trim()
        ? item.name.trim()
        : parseFrontmatterName(item?.frontmatter ?? "", dir);
      if (!isValidName(rawName)) continue;
      const scope = item?.scope === "project" || item?.scope === "user" ? item.scope : defaultScope;
      byName.set(rawName, { name: rawName, dir, scope });
    }
  };
  add(userSkills, "user");
  add(projectSkills, "project");
  return [...byName.values()].sort((a, b) => {
    const la = a.name.toLowerCase();
    const lb = b.name.toLowerCase();
    if (la < lb) return -1;
    if (la > lb) return 1;
    if (a.name < b.name) return -1;
    if (a.name > b.name) return 1;
    return 0;
  });
}

// Build a minimal null-prototype `{ [skillName]: "on" | "user-invocable-only" | "off" }` of changes.
// When `savedOverrides` is null/undefined (unknown snapshot), keep all valid draft actions including "on".
export function computeSkillChanges(savedOverrides, draftMap) {
  const out = emptyDict();
  if (!draftMap) return out;
  const hasSnapshot = isPlainObj(savedOverrides);
  const saved = hasSnapshot ? toSafeDict(savedOverrides) : null;
  const entries = draftMap instanceof Map ? draftMap.entries() : Object.entries(draftMap);
  for (const [name, next] of entries) {
    if (!isValidName(name)) continue;
    const action = normalizeSkillAction(next);
    if (!action) continue;
    if (!hasSnapshot) {
      setOwn(out, name, action);
      continue;
    }
    const hasSaved = Object.hasOwn(saved, name);
    const savedVal = hasSaved ? saved[name] : undefined;
    if (action === "on") {
      if (hasSaved) setOwn(out, name, "on");
    } else if (savedVal !== action) {
      setOwn(out, name, action);
    }
  }
  return out;
}

// Apply `{ [skillName]: "on" | "user-invocable-only" | "off" }` onto raw `settings.local.json` text.
// Preserves all other top-level keys and untouched entries in `skillOverrides`.
// Deletes the key for "on" and deletes `skillOverrides` when it becomes empty.
// Never overwrites corrupt JSON.
export function applySkillOverrides(rawText, changes) {
  const parsed = parseSkillOverrides(rawText);
  if (parsed.status === "corrupt") {
    return { status: "corrupt", changed: false, text: rawText, data: null, error: parsed.error };
  }
  const nextData = toSafeDict(parsed.data);
  const nextOverrides = toSafeDict(parsed.overrides);
  let modified = false;

  const entries = changes instanceof Map ? changes.entries() : Object.entries(changes ?? {});
  for (const [name, mode] of entries) {
    if (!isValidName(name)) continue;
    const action = normalizeSkillAction(mode);
    if (!action) continue;
    if (action === "on") {
      if (Object.hasOwn(nextOverrides, name)) {
        delete nextOverrides[name];
        modified = true;
      }
    } else if (!Object.hasOwn(nextOverrides, name) || nextOverrides[name] !== action) {
      setOwn(nextOverrides, name, action);
      modified = true;
    }
  }

  const hadOverridesKey = Object.hasOwn(nextData, "skillOverrides");
  if (Object.keys(nextOverrides).length === 0) {
    if (hadOverridesKey) {
      delete nextData.skillOverrides;
      modified = true;
    }
  } else {
    setOwn(nextData, "skillOverrides", nextOverrides);
  }

  if (parsed.status === "missing" && Object.keys(nextData).length === 0) {
    return { status: "ok", changed: false, text: null, data: nextData };
  }
  if (!modified) {
    return { status: "ok", changed: false, text: rawText, data: nextData };
  }
  return {
    status: "ok",
    changed: true,
    text: JSON.stringify(nextData, null, 2) + "\n",
    data: nextData,
  };
}
