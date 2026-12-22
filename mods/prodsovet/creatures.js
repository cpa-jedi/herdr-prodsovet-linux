import { lang } from "./appearance.js";
// SPDX-License-Identifier: Apache-2.0
// ProdAdvice for Herdr: customized interface and behavior, 2026. See NOTICE.
// Agent characters: animated sprite strips by kind and status, plus the
// one-line status scanner for pane headers.

// One-line versions for pane headers and tabs.
const MINI = {
  working: ["▰▱▱▱▱", "▰▰▱▱▱", "▱▰▰▱▱", "▱▱▰▰▱", "▱▱▱▰▰", "▱▱▱▱▰", "▱▱▱▰▰", "▱▱▰▰▱", "▱▰▰▱▱", "▰▰▱▱▱"],
  blocked: ["▰▰!▰▰", "▱▱!▱▱"],
  done: ["▰▰▰▰▰", "▰▰▰▰▰", "▱▰▰▰▱"],
  idle: ["▱▱▱▱▱"],
};
export function mini(status) {
  const st = MINI[status] ? status : "idle";
  return { frames: MINI[st], ms: { working: 110, blocked: 350, done: 600, idle: 1100 }[st] };
}

// Status words, the site's small caps labels.
const WORDS = {
  en: { working: "WORKING", blocked: "NEEDS YOU", done: "DONE", idle: "ASLEEP" },
  ru: { working: "РАБОТАЕТ", blocked: "ЖДЁТ ТЕБЯ", done: "ГОТОВО", idle: "СПИТ" },
};
export const word = (status) => WORDS[lang()][status] ?? "";

// Animated characters (Codex's build.py), as 16-frame horizontal sprite strips.
// Herdr plays an animated WebP only once, so the mod steps the strip itself.
export const ART_FRAMES = 16;
export const ART_KINDS = ["claude", "codex", "gemini", "antigravity", "hermes", "other"];
const ART_ALIAS = { agy: "antigravity", "antigravity-cli": "antigravity" };
const ACCENT_KINDS = ["claude", "codex", "gemini", "hermes", "pi", "other"];
const ACCENT_ALIAS = { agy: "gemini", "antigravity-cli": "gemini", antigravity: "gemini", "pi-coding-agent": "pi" };
export function artKind(programKey) {
  const k = ART_ALIAS[programKey] ?? programKey;
  return ART_KINDS.includes(k) ? k : "other";
}
// Antigravity has its own sprite and shares Gemini's appearance-profile accent.
// Pi has its own accent (theme ansi2) while keeping the generic "other" sprite.
export function accentKind(programKey) {
  const raw = typeof programKey === "string" ? programKey.trim().toLowerCase() : programKey;
  const k = Object.hasOwn(ACCENT_ALIAS, raw) ? ACCENT_ALIAS[raw] : raw;
  return ACCENT_KINDS.includes(k) ? k : "other";
}
export function artPath(programKey, status) {
  const st = ["working", "blocked", "done", "idle"].includes(status) ? status : "idle";
  return `mods/prodsovet/art/creatures/${artKind(programKey)}-${st}.png`;
}
// Step every sprite strip continuously across all 16 frames.
export function artFrame(_programKey, _status, tick) {
  return ((tick % ART_FRAMES) + ART_FRAMES) % ART_FRAMES;
}
