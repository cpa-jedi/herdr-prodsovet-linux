// SPDX-License-Identifier: Apache-2.0
// ARCHIVE tab model: closed terminals and agent sessions, as pure functions.
// No `herdr` import: archive.js feeds snapshots in and acts on what comes out,
// tests drive the same functions with fixtures.
//
// Terms
// - terminal: (machine, address, created_ms) = termKey.
// - generation: one program life inside a terminal. Agent generations are
//   keyed by the agent's foreground pid while the terminal's pid and
//   created_ms stay the same. Card key = `${termKey}/${gen}`.
// - conversation: (machine, kind, profile, sessionId).

import { customSessionName } from "./session-names.js";

export const VERSION = 1;
export const DAY = 86400000;
export const RETENTION_MS = 90 * DAY;
export const EXIT_CONFIRM_MS = 3000;
export const LAUNCH_CONFIRM_MS = 30000;
export const LAUNCH_STALE_MS = 120000;
export const DETAILS_PER_PASS = 20;
export const LIMITS = { entries: 25, taken: 200, requestBytes: 16384 };
export const KINDS = ["claude", "antigravity", "hermes"];
const utf8Encoder = typeof TextEncoder !== "undefined" ? new TextEncoder() : null;
export function byteLength(s) {
  if (utf8Encoder) return utf8Encoder.encode(s).length;
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const c2 = s.charCodeAt(i + 1);
      if (c2 >= 0xdc00 && c2 <= 0xdfff) { n += 4; i++; continue; }
      n += 3;
    } else n += 3;
  }
  return n;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const SESSION_ID = { claude: UUID, antigravity: UUID, hermes: /^(local-[0-9a-f]{64}|[0-9]{8}_[0-9]{6}_[0-9a-f]{4,64})$/ };
const PROFILE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const SHELLS = new Set(["sh", "bash", "zsh", "fish", "dash", "ksh", "mksh", "tcsh", "csh", "nu", "pwsh", "powershell", "cmd"]);
const BINS = { claude: ["claude"], antigravity: ["agy", "antigravity", "antigravity-cli"], hermes: ["hermes"] };
const KEY_KIND = { claude: "claude", antigravity: "antigravity", agy: "antigravity", "antigravity-cli": "antigravity", hermes: "hermes" };

const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v);
const isInt = v => Number.isSafeInteger(v);
const str = v => typeof v === "string";
export const isAbsolutePath = p => str(p) && (p.startsWith("/") || /^[A-Za-z]:[\\/]/.test(p));
export const base = p => str(p) ? p.replace(/\.exe$/i, "").split(/[/\\]/).pop() : "";
export const leafName = p => (str(p) && p.replace(/[/\\]+$/, "").split(/[/\\]/).pop()) || "/";

// ---------------------------------------------------------------- identity

export const machineOf = address => str(address) && address.includes("/") ? address.slice(0, address.lastIndexOf("/")) : null;
export const termKey = (machine, address, createdMs) => `${machine ?? ""}/${address}/${createdMs}`;
export const cardKey = (tk, gen) => `${tk}/${gen}`;
export const kindOfProgram = key => KEY_KIND[key] ?? null;
export const kindOfBin = bin => KINDS.find(k => BINS[k].includes(base(bin))) ?? null;
export const conversationKey = e => e?.sessionId ? JSON.stringify([e.machine ?? null, e.kind, e.profile ?? null, e.sessionId]) : null;

// ---------------------------------------------------------------- argv grammar
// Only leading options are read: the first positional argument, `--` or an
// unknown option ends parsing, and the rest is dropped whole (it can be a
// prompt). Each CLI has options to keep (they shape every later session) and
// options to pass over (one-off, or about which conversation to open).
// arity: 0 none, 1 one value, "opt" an optional value, "many" values up to the next option.

const opt = (names, arity, keep, extra = {}) => ({ names, arity, keep, ...extra });
const CLAUDE = [
  opt(["--dangerously-skip-permissions", "--allow-dangerously-skip-permissions", "--chrome", "--no-chrome", "--ide", "--verbose", "--brief", "--ax-screen-reader", "--bare", "--restricted", "--safe-mode", "--disable-slash-commands"], 0, true),
  opt(["--model", "--permission-mode", "--agent", "--effort", "--fallback-model", "--setting-sources", "--plugin-dir", "--autocompact"], 1, true),
  opt(["--add-dir", "--allowedTools", "--allowed-tools", "--disallowedTools", "--disallowed-tools", "--tools"], "many", true),
  opt(["-c", "--continue", "--fork-session", "--include-hook-events", "--include-partial-messages", "--replay-user-messages", "--forward-subagent-text", "--exclude-dynamic-system-prompt-sections", "--bg", "--background", "--desktop", "--no-session-persistence", "--strict-mcp-config"], 0, false),
  opt(["--session-id", "--agents", "--append-system-prompt", "--system-prompt", "--settings", "--input-format", "--output-format", "--json-schema", "--max-budget-usd", "--debug-file", "--permission-prompts", "--system-prompt-snapshot", "--environment", "--remote-control-session-name-prefix", "-n", "--name", "--plugin-url"], 1, false),
  opt(["--mcp-config", "--file", "--betas"], "many", false),
  opt(["-r", "--resume", "-d", "--debug", "--cloud", "--from-pr", "--teleport", "--remote-control", "-w", "--worktree", "--tmux", "--prompt-suggestions"], "opt", false),
  opt(["-p", "--print", "-h", "--help", "-v", "--version"], 0, false, { stop: true }),
];
const AGY = [
  opt(["--dangerously-skip-permissions", "--sandbox"], 0, true),
  opt(["--model", "--effort", "--mode", "--agent", "--project", "--add-dir"], 1, true),
  opt(["-c", "--continue", "--new-project", "--remote-control", "--remote-agent", "--disable-slash-commands"], 0, false),
  opt(["-r", "--resume", "--conversation", "--settings", "--input-format", "--output-format", "--json-schema", "--print-timeout", "--log-file"], 1, false),
  opt(["-p", "--print", "--prompt", "-i", "--prompt-interactive", "-h", "--help"], 0, false, { stop: true }),
];
const HERMES = [
  opt(["--yolo", "--checkpoints", "--accept-hooks", "--ignore-user-config", "--ignore-rules", "--safe-mode", "--tui", "--native", "--tui-native", "--cli", "--pass-session-id"], 0, true),
  opt(["-m", "--model", "--provider", "--reasoning", "-t", "--toolsets", "-s", "--skills"], 1, true),
  opt(["-p", "--profile"], 1, true, { profile: true }),
  opt(["--no-restore-cwd", "-w", "--worktree", "--dev"], 0, false),
  opt(["--usage-file", "--cpu-profile", "-r", "--resume", "--in"], 1, false),
  opt(["-c", "--continue"], "opt", false),
  opt(["-z", "--oneshot", "-h", "--help", "-V", "--version"], 0, false, { stop: true }),
];
const GRAMMAR = {
  claude: { table: CLAUDE, dashValue: true, goFlags: false, positional: "end" },
  antigravity: { table: AGY, dashValue: true, goFlags: true, positional: "end" },
  hermes: { table: HERMES, dashValue: false, goFlags: false, positional: "subcommand" },
};
const MAX_FLAG_TEXT = 1024;
// Kept short options, written long (only Hermes keeps short ones).
const SHORT = { "-m": "--model", "-t": "--toolsets", "-s": "--skills", "-p": "--profile" };

function lookup(table, name) {
  for (const o of table) if (o.names.includes(name)) return o;
  return null;
}

// Herdr's wrapper: [sh, "-ic", '"$@"; exec "$0" -i', sh, ...command].
export function unwrap(argv) {
  if (!Array.isArray(argv) || !argv.length || !argv.every(str)) return { form: "unknown", command: [] };
  if (argv.length >= 4 && SHELLS.has(base(argv[0])) && argv[1] === "-ic" && argv[2] === '"$@"; exec "$0" -i' && SHELLS.has(base(argv[3]))) {
    const command = argv.slice(4);
    return command.length ? { form: "wrapper", command } : { form: "shell", command: [] };
  }
  if (SHELLS.has(base(argv[0])) && argv.slice(1).every(a => ["-i", "-l", "--login", "-NoLogo"].includes(a))) return { form: "shell", command: [] };
  if (kindOfBin(argv[0])) return { form: "direct", command: argv };
  return { form: "unknown", command: argv };
}

// The shell the wrapper leaves behind after its command: `exec "$0" -i`.
export const isWrapperShell = argv => Array.isArray(argv) && argv.length === 2 && SHELLS.has(base(argv[0])) && argv[1] === "-i";
export const isPlainShell = argv => Array.isArray(argv) && argv.length >= 1 && SHELLS.has(base(argv[0]));

// -> { kind, bin, flags, profile, recognized, dropped }
export function parseAgentArgv(command) {
  const kind = Array.isArray(command) && command.length && str(command[0]) ? kindOfBin(command[0]) : null;
  if (!kind) return { kind: null, bin: null, flags: [], profile: null, recognized: false, dropped: false };
  const g = GRAMMAR[kind], flags = [];
  let profile = null, dropped = false, recognized = true;
  const keep = (...tokens) => { if (tokens.every(t => t.length <= MAX_FLAG_TEXT)) flags.push(...tokens); };
  for (let i = 1; i < command.length; i++) {
    let tok = command[i];
    if (!str(tok)) { dropped = true; break; }
    if (tok === "--") { dropped = i + 1 < command.length; break; }
    if (!tok.startsWith("-") || tok === "-") {
      if (g.positional === "subcommand") { recognized = false; flags.length = 0; profile = null; }
      dropped = true;
      break;
    }
    let name = tok, value;
    const eq = tok.indexOf("=");
    if (tok.startsWith("--") && eq > 0) { name = tok.slice(0, eq); value = tok.slice(eq + 1); }
    else if (g.goFlags && !tok.startsWith("--") && eq > 0) { name = "-" + tok.slice(1, eq); value = tok.slice(eq + 1); }
    if (g.goFlags && /^-[A-Za-z][A-Za-z-]+$/.test(name) && !lookup(g.table, name)) name = "-" + name;
    const o = lookup(g.table, name);
    if (!o) { dropped = true; break; }
    if (o.stop) { dropped = true; break; }
    const canon = name.startsWith("--") ? name : SHORT[name] ?? name;
    if (o.arity === 0) {
      if (value !== undefined && !(g.goFlags && /^(true|false)$/.test(value))) { dropped = true; break; }
      if (o.keep) keep(value !== undefined ? `${canon}=${value}` : canon);
      continue;
    }
    if (o.arity === 1) {
      if (value === undefined) {
        const next = command[i + 1];
        if (!str(next) || (!g.dashValue && next.startsWith("-"))) { dropped = true; break; }
        value = next; i++;
      }
      if (o.profile) {
        if (!PROFILE.test(value)) { dropped = true; break; }
        profile = value;
      }
      if (o.keep) keep(canon, value);
      continue;
    }
    if (o.arity === "opt") {
      if (value === undefined && str(command[i + 1]) && !command[i + 1].startsWith("-")) i++;
      continue;
    }
    // many: an `=` value, or every value up to the next option.
    const values = value !== undefined ? [value] : [];
    while (value === undefined && str(command[i + 1]) && !command[i + 1].startsWith("-")) values.push(command[++i]);
    if (!values.length) { dropped = true; break; }
    if (o.keep) keep(canon, ...values);
  }
  return { kind, bin: base(command[0]), flags, profile, recognized, dropped };
}

// Launch flags for a generation: from the terminal's own argv (wrapper or
// direct), else from what the shell ran (foreground argv, an agent typed by hand).
export function launchInfo(termArgv, fgArgv) {
  const w = unwrap(termArgv);
  if ((w.form === "wrapper" || w.form === "direct") && kindOfBin(w.command[0])) return { ...parseAgentArgv(w.command), source: "argv" };
  if (Array.isArray(fgArgv) && fgArgv.length && kindOfBin(fgArgv[0])) return { ...parseAgentArgv(fgArgv), source: "foreground" };
  return { kind: null, bin: null, flags: [], profile: null, recognized: false, dropped: false, source: "none", form: w.form };
}

export function resumeArgv(e) {
  if (!KINDS.includes(e?.kind)) return null;
  const bin = BINS[e.kind].includes(e.bin) ? e.bin : BINS[e.kind][0];
  const flags = Array.isArray(e.flags) ? e.flags.filter(str) : [];
  const argv = [bin, ...flags];
  if (e.sessionId && SESSION_ID[e.kind].test(e.sessionId)) {
    argv.push("--resume", e.sessionId);
    if (e.kind === "hermes") argv.push("--no-restore-cwd");
  }
  return argv;
}

// What clicking the card's primary button will do: semantic codes for card note and button label.
export function resumeBehavior(e) {
  if (!KINDS.includes(e?.kind)) return { note: null, action: "open-terminal" };
  if (!e.sessionId || !SESSION_ID[e.kind].test(e.sessionId)) return { note: "starts-afresh", action: "start-afresh" };
  if (e.evidence === "process") return { note: "continues", action: "resume" };
  return { note: "continues-approx", action: "resume" };
}

// What the card says about resuming: codes, translated by the view.
export function resumeHints(e) {
  const hints = [];
  if (KINDS.includes(e.kind)) {
    if (!e.sessionId) hints.push("new-session");
    if (e.flagSource === "none") hints.push("no-flags");
    else if (!e.recognized) hints.push("flags-unparsed");
    else if (e.dropped) hints.push("flags-partial");
  }
  return hints;
}

// ---------------------------------------------------------------- snapshot
// One read of terminals()/panes()/spaces()/machines() per render.

export function snapshot({ terminals = [], panes = [], spaces = [], machines = [], sessionNames = null } = {}) {
  const ready = new Map(machines.map(m => [m?.name ?? null, m?.layout === "ready"]));
  const tabs = new Map();
  for (const s of spaces) for (const t of s?.tabs ?? []) tabs.set(t.id, { space: s.id, named: Boolean(t.named), name: t.name, machine: s.machine ?? null });
  const paneOf = new Map(panes.filter(p => p && str(p.terminal)).map(p => [p.terminal, p]));
  const live = new Map();
  for (const t of terminals) if (t && t.state === "live" && str(t.address) && isInt(t.created_ms)) live.set(t.address, t);
  const terms = new Map(), roots = new Set();
  const view = t => {
    const p = paneOf.get(t.address) ?? null, fg = isObj(t.foreground) ? t.foreground : null;
    const tab = p ? tabs.get(p.tab) : tabs.get(t.labels?.["herdr.tab"]);
    const machine = machineOf(t.address);
    const fgPid = isInt(fg?.pid) ? fg.pid : null;
    const fgArgv = Array.isArray(fg?.argv) ? fg.argv.filter(str) : null;
    // Hermes runs as python: its process name says "hermes", argv[0] doesn't.
    const fgName = str(fg?.name) ? fg.name : fgArgv?.[0] ?? null;
    const fgKind = fg ? kindOfBin(fgName) ?? kindOfBin(fgArgv?.[0]) : null;
    const fgShell = Boolean(fg) && !fgKind && (SHELLS.has(base(fgName)) || isPlainShell(fgArgv));
    // The agent's report names it first; a tool it runs keeps the report but not the process name.
    const kind = kindOfProgram(t.program?.key ?? null) ?? fgKind;
    // Up while it shows, until the foreground is a shell again.
    const agent = Boolean(kind) && !fgShell && !(t.program?.shell && !t.program?.agent);
    const custom = customSessionName(sessionNames, t.address);
    return {
      address: t.address, machine, createdMs: t.created_ms, pid: isInt(t.pid) ? t.pid : null, tk: termKey(machine, t.address, t.created_ms),
      kind: agent ? kind : null, programAgent: Boolean(t.program?.agent), wrapperShell: !agent && isWrapperShell(fgArgv), fgKind: agent && fgKind === kind ? fgKind : null, fgPid, fgArgv, fgCwd: str(fg?.cwd) ? fg.cwd : null,
      argv: Array.isArray(t.argv) ? t.argv : [], cwd: str(t.cwd) ? t.cwd : null, parent: str(t.parent) ? t.parent : null,
      pane: p ? p.pane : null, lastCwd: p?.cwd ?? (str(fg?.cwd) ? fg.cwd : null),
      space: tab?.space ?? null, tab: p?.tab ?? t.labels?.["herdr.tab"] ?? null, tabName: custom || (tab?.named ? tab.name : null),
      title: str(t.title) ? t.title : "", template: t.template ?? null,
    };
  };
  const hasPaneAncestor = t => {
    const seen = new Set([t.address]);
    let p = t.parent;
    while (p && live.has(p) && !seen.has(p)) {
      if (paneOf.has(p)) return true;
      seen.add(p);
      p = live.get(p).parent;
    }
    return false;
  };
  for (const t of live.values()) {
    if (!paneOf.has(t.address)) continue;
    if (!hasPaneAncestor(t)) { roots.add(t.address); terms.set(t.address, { ...view(t), root: t.address }); }
  }
  // Helpers: every live descendant of a root, any depth, cycles cut.
  const kids = new Map();
  for (const t of live.values()) if (t.parent) (kids.get(t.parent) ?? kids.set(t.parent, []).get(t.parent)).push(t);
  for (const r of roots) {
    const stack = [r], seen = new Set([r]);
    while (stack.length) {
      for (const k of kids.get(stack.pop()) ?? []) {
        if (seen.has(k.address)) continue;
        seen.add(k.address); stack.push(k.address);
        if (!terms.has(k.address)) terms.set(k.address, { ...view(k), root: r });
      }
    }
  }
  // `all`: every live terminal, so a tracked one without a pane (parked) is not taken for closed.
  return { terms, all: live, ready: m => ready.get(m ?? null) === true || (m == null && !ready.has(null)) };
}

// ---------------------------------------------------------------- journal

export function emptyJournal() {
  return { version: VERSION, entries: {}, marks: {}, launching: {}, gens: {}, live: {}, core: {} };
}

// Parse and migrate the file's text. A newer version is not ours to touch.
export function loadJournal(text) {
  if (text == null || text === "") return { journal: emptyJournal(), status: "new" };
  let raw;
  try { raw = JSON.parse(text); } catch { return { journal: emptyJournal(), status: "corrupt" }; }
  if (!isObj(raw)) return { journal: emptyJournal(), status: "corrupt" };
  const version = raw.version ?? 0;
  if (!isInt(version) || version > VERSION) return { journal: null, status: "newer" };
  const j = emptyJournal();
  for (const k of ["entries", "marks", "launching", "gens", "live", "core"]) if (isObj(raw[k])) j[k] = raw[k];
  for (const [k, e] of Object.entries(j.entries)) {
    if (!isObj(e) || e.key !== k || !["live", "closed"].includes(e.state)) { delete j.entries[k]; continue; }
    for (const [f, v] of Object.entries(FIELD_DEFAULTS)) if (e[f] === undefined) e[f] = Array.isArray(v) ? [] : v;
    if (!isObj(e.resolve)) e.resolve = { tries: 0, next: 0, closedTried: false, final: false };
    if (!isInt(e.epoch)) e.epoch = 0;
    if (!isInt(e.updated)) e.updated = 0;
  }
  for (const [k, m] of Object.entries(j.marks)) {
    if (isObj(m) && m.launching) {
      if (!j.launching[k]) j.launching[k] = { at: m.at ?? 0, terminal: m.terminal ?? null, uncertain: Boolean(m.uncertain), folder: m.folder ?? null, machine: j.entries[k]?.machine ?? null };
      if (m.hidden) j.marks[k] = "hidden";
      else delete j.marks[k];
      continue;
    }
    if (!(m === "hidden" || isObj(m))) delete j.marks[k];
  }
  for (const [k, l] of Object.entries(j.launching)) if (!isObj(l) || !j.entries[k]) delete j.launching[k];
  for (const [k, c] of Object.entries(j.live)) if (!isObj(c)) delete j.live[k];
  return { journal: j, status: version === VERSION ? "ok" : "migrated" };
}

// Fields an entry always has after loading; saving leaves these defaults out.
const FIELD_DEFAULTS = {
  machine: null, termPid: null, bin: null, flags: [], profile: null, recognized: false, dropped: false, flagSource: "none",
  agentPid: null, agentCwd: null, launchCwd: null, lastCwd: null, space: null, tab: null, tabName: null, title: "",
  rootKey: null, origin: "observed", firstSeenMs: null, lastSeenMs: null, agentEndedMs: null, terminalClosedMs: null,
  reason: null, exitCode: null, signal: null, sessionId: null, evidence: null, checkoutRoot: null, project: null, branch: null,
  epoch: 0, updated: 0,
};
const sameDefault = (v, d) => v === d || (Array.isArray(d) && Array.isArray(v) && v.length === 0);

export function saveJournal(j) {
  const entries = {};
  for (const [k, e] of Object.entries(j.entries)) {
    const out = {};
    for (const [f, v] of Object.entries(e)) if (v !== undefined && !(f in FIELD_DEFAULTS && sameDefault(v, FIELD_DEFAULTS[f]))) out[f] = v;
    entries[k] = out;
  }
  const base = { version: VERSION, entries, marks: j.marks, gens: j.gens, live: j.live, core: j.core };
  if (isObj(j.launching) && Object.keys(j.launching).length) base.launching = j.launching;
  return JSON.stringify(base);
}

// Keep the UTF-8 size under `max` bytes (Herdr reads at most 1 MiB):
// 1) oldest closed records without a mark; 2) old core/gens indexes; 3) oldest marked closed records.
export function trim(j, max) {
  let text = saveJournal(j);
  if (byteLength(text) <= max) return 0;
  let n = 0;
  const unmarked = Object.values(j.entries).filter(e => e.state === "closed" && !j.marks[e.key] && !j.marks[e.rootKey] && !j.launching?.[e.key])
    .sort((a, b) => Number(!a.rootKey) - Number(!b.rootKey) || endOf(a) - endOf(b));
  while (byteLength(text) > max && unmarked.length) {
    for (let i = 0; i < 50 && unmarked.length; i++) { const e = unmarked.shift(); delete j.entries[e.key]; n++; }
    text = saveJournal(j);
  }
  if (byteLength(text) > max) {
    const keepEntries = new Set(Object.values(j.entries).map(e => e.address));
    const coreAddrs = Object.keys(j.core).sort((a, b) => Number(keepEntries.has(a)) - Number(keepEntries.has(b)) || (j.core[a] ?? 0) - (j.core[b] ?? 0));
    while (byteLength(text) > max && coreAddrs.length) {
      for (let i = 0; i < 100 && coreAddrs.length; i++) delete j.core[coreAddrs.shift()];
      text = saveJournal(j);
    }
    const keepTks = new Set(Object.values(j.entries).map(e => e.tk));
    const oldGens = Object.keys(j.gens).filter(tk => !keepTks.has(tk) && !j.live[tk]);
    while (byteLength(text) > max && oldGens.length) {
      for (let i = 0; i < 100 && oldGens.length; i++) delete j.gens[oldGens.shift()];
      text = saveJournal(j);
    }
  }
  if (byteLength(text) > max) {
    const marked = Object.values(j.entries).filter(e => e.state === "closed" && !j.launching?.[e.key])
      .sort((a, b) => Number(j.marks[a.key] === "hidden") - Number(j.marks[b.key] === "hidden") || Number(!a.rootKey) - Number(!b.rootKey) || endOf(a) - endOf(b));
    while (byteLength(text) > max && marked.length) {
      for (let i = 0; i < 50 && marked.length; i++) {
        const e = marked.shift();
        delete j.entries[e.key]; delete j.marks[e.key]; n++;
      }
      text = saveJournal(j);
    }
  }
  return n;
}

const endOf = e => e.agentEndedMs ?? e.terminalClosedMs ?? e.lastSeenMs ?? e.firstSeenMs ?? 0;

// Drop records past retention (marks go with their records); live ones stay.
export function prune(j, now) {
  let n = 0;
  for (const [k, e] of Object.entries(j.entries)) {
    if (e.state === "live" || now - endOf(e) <= RETENTION_MS) continue;
    delete j.entries[k]; delete j.marks[k]; if (j.launching) delete j.launching[k]; n++;
  }
  // gens outlive their cards only while core may still list the terminal (no second import).
  const keep = new Set(Object.values(j.entries).map(e => e.tk));
  for (const tk of Object.keys(j.gens)) if (!keep.has(tk) && !j.live[tk] && j.core[addressOfTk(tk)] === undefined) delete j.gens[tk];
  for (const k of Object.keys(j.marks)) if (!j.entries[k]) delete j.marks[k];
  if (j.launching) for (const k of Object.keys(j.launching)) if (!j.entries[k]) delete j.launching[k];
  return n;
}

const updatedOf = e => isInt(e?.updated) && e.updated > 0 ? e.updated : (endOf(e) || e?.lastSeenMs || e?.firstSeenMs || e?.createdMs || 0);

// Merge a re-read disk journal with local unsaved changes after a CAS conflict.
export function mergeJournals(disk, local) {
  const m = emptyJournal();
  const entryKeys = new Set([...Object.keys(disk?.entries ?? {}), ...Object.keys(local?.entries ?? {})]);
  for (const k of entryKeys) {
    const a = disk?.entries?.[k], b = local?.entries?.[k];
    if (!a) { m.entries[k] = structuredClone(b); continue; }
    if (!b) { m.entries[k] = structuredClone(a); continue; }
    const win = updatedOf(b) >= updatedOf(a) ? b : a;
    const lose = win === b ? a : b;
    const out = structuredClone(win);
    if (!out.sessionId && lose.sessionId) { out.sessionId = lose.sessionId; out.evidence = lose.evidence ?? null; }
    if (!out.checkoutRoot && lose.checkoutRoot) out.checkoutRoot = lose.checkoutRoot;
    if (!out.project && lose.project) out.project = lose.project;
    if (!out.branch && lose.branch) out.branch = lose.branch;
    if (!out.terminalClosedMs && lose.terminalClosedMs) out.terminalClosedMs = lose.terminalClosedMs;
    m.entries[k] = out;
  }
  const markKeys = new Set([...Object.keys(disk?.marks ?? {}), ...Object.keys(local?.marks ?? {})]);
  for (const k of markKeys) {
    const a = disk?.marks?.[k], b = local?.marks?.[k];
    if (isObj(a) && a.resumedBy && isObj(b) && b.resumedBy) m.marks[k] = (b.at ?? 0) >= (a.at ?? 0) ? structuredClone(b) : structuredClone(a);
    else if (isObj(b) && b.resumedBy) m.marks[k] = structuredClone(b);
    else if (isObj(a) && a.resumedBy) m.marks[k] = structuredClone(a);
    else if (a === "hidden" || b === "hidden") m.marks[k] = "hidden";
  }
  const launchKeys = new Set([...Object.keys(disk?.launching ?? {}), ...Object.keys(local?.launching ?? {})]);
  for (const k of launchKeys) {
    if (!m.entries[k]) continue;
    const a = disk?.launching?.[k], b = local?.launching?.[k];
    if (!a) m.launching[k] = structuredClone(b);
    else if (!b) m.launching[k] = structuredClone(a);
    else m.launching[k] = (b.at ?? 0) >= (a.at ?? 0) ? structuredClone(b) : structuredClone(a);
  }
  for (const tk of new Set([...Object.keys(disk?.gens ?? {}), ...Object.keys(local?.gens ?? {})])) {
    m.gens[tk] = Math.max(disk?.gens?.[tk] ?? 0, local?.gens?.[tk] ?? 0);
  }
  for (const tk of new Set([...Object.keys(disk?.live ?? {}), ...Object.keys(local?.live ?? {})])) {
    const a = disk?.live?.[tk], b = local?.live?.[tk];
    const pick = !a ? b : !b ? a : (b.gen ?? 0) >= (a.gen ?? 0) ? b : a;
    if (!pick.key || m.entries[pick.key]?.state === "live") m.live[tk] = structuredClone(pick);
  }
  for (const addr of new Set([...Object.keys(disk?.core ?? {}), ...Object.keys(local?.core ?? {})])) {
    m.core[addr] = Math.max(disk?.core?.[addr] ?? 0, local?.core?.[addr] ?? 0);
  }
  return m;
}

// ---------------------------------------------------------------- generations

function launchKindOf(argv) {
  const w = unwrap(argv);
  return (w.form === "wrapper" || w.form === "direct") ? kindOfBin(w.command[0]) : null;
}

function newEntry(j, o, now, mode, extra = {}) {
  const gen = (j.gens[o.tk] ?? 0) + 1;
  j.gens[o.tk] = gen;
  const key = cardKey(o.tk, gen);
  const w = unwrap(o.argv);
  const kind = mode === "agent" ? (o.kind ?? extra.kind ?? launchKindOf(o.argv)) : (w.form === "wrapper" && !kindOfBin(w.command[0]) ? "other" : "shell");
  // Terminal launch argv applies ONLY to the first generation; later ones read foreground.argv only.
  const info = mode === "agent" ? launchInfo(gen === 1 ? o.argv : null, o.fgArgv) : { flags: [], profile: null, recognized: false, dropped: false, source: "none", bin: null };
  const e = {
    key, tk: o.tk, gen, machine: o.machine, address: o.address, createdMs: o.createdMs, termPid: o.pid,
    kind, bin: info.kind === kind ? info.bin : null, flags: info.kind === kind ? info.flags : [], profile: info.kind === kind ? info.profile : null,
    recognized: info.kind === kind && info.recognized, dropped: info.kind === kind && info.dropped, flagSource: info.kind === kind ? info.source : "none",
    agentPid: mode === "agent" && o.fgKind ? o.fgPid : null, agentCwd: mode === "agent" && o.fgKind ? o.fgCwd : null,
    launchCwd: o.cwd, lastCwd: o.lastCwd ?? o.cwd, space: o.space, tab: o.tab, tabName: o.tabName, title: o.title,
    rootKey: null, state: "live", origin: "observed", firstSeenMs: now, lastSeenMs: now,
    agentEndedMs: null, terminalClosedMs: null, reason: null, exitCode: null, signal: null,
    sessionId: null, evidence: null, checkoutRoot: null, project: null, branch: null,
    epoch: 0, updated: now,
    resolve: { tries: 0, next: now, closedTried: false, final: false },
    ...extra,
  };
  j.entries[key] = e;
  return e;
}

function close(e, reason, at, terminalAt = null, now = at) {
  if (!e || e.state !== "live") return false;
  e.state = "closed";
  e.reason = reason;
  if (KINDS.includes(e.kind)) e.agentEndedMs = at;
  if (terminalAt != null) e.terminalClosedMs = terminalAt;
  else if (!KINDS.includes(e.kind)) e.terminalClosedMs = at;
  if (e.recovery) e.epoch = (e.epoch ?? 0) + 1;
  delete e.exitCandidate;
  delete e.exitSince;
  delete e.exitWrapper;
  delete e.recovery;
  delete e.unconfirmed;
  e.updated = Math.max(e.updated ?? 0, now);
  e.resolve = { ...(e.resolve ?? {}), next: Math.min(e.resolve?.next ?? 0, at), tries: 0 };
  return true;
}

function rootKeyFor(j, o, snapTerms) {
  if (o.root === o.address) return null;
  const r = snapTerms.get(o.root);
  if (!r) return null;
  const cur = j.live[r.tk];
  return cur ? (cur.key ?? cur.link ?? null) : null;
}

// One snapshot: start, continue, close generations. `mem.seen`: termKeys seen
// live this session (only those may close by vanishing; older ones wait for core).
// Returns { urgent, changed, vanished } so the caller knows when to write.
export function observe(j, snap, now, mem) {
  let urgent = false, changed = false;
  const vanished = [];
  const start = (o, mode, extra = {}) => {
    const e = newEntry(j, o, now, mode, extra);
    e.rootKey = rootKeyFor(j, o, snap.terms);
    j.live[o.tk] = { gen: e.gen, key: e.key, mode, termPid: o.pid };
    urgent = true;
    return e;
  };
  for (const o of snap.terms.values()) {
    mem.seen.add(o.tk);
    let cur = j.live[o.tk];
    let e = cur?.key ? j.entries[cur.key] : null;
    if (cur?.key && !e) { delete j.live[o.tk]; cur = null; }
    if (!cur) {
      if (o.kind) start(o, "agent");
      else {
        const lKind = launchKindOf(o.argv);
        if (lKind) start(o, "agent", { kind: lKind, unconfirmed: true });
        else start(o, "shell");
      }
      continue;
    }
    // Same address and created_ms, new terminal pid: core recovered it in place.
    if (o.pid !== null && cur.termPid !== null && o.pid !== cur.termPid) {
      cur.termPid = o.pid;
      if (cur.mode === "agent" && e) {
        if (o.kind === e.kind && !o.machine && !e.resolve?.unsupported && !e.unconfirmed) {
          e.recovery = { at: now, pid: o.pid, fgPid: o.fgPid };
          e.termPid = o.pid;
          e.epoch = (e.epoch ?? 0) + 1;
          e.updated = now;
          if (e.resolve) { e.resolve.next = now; e.resolve.tries = 0; }
          urgent = true;
          continue;
        }
        close(e, "crash", now, null, now);
        j.live[o.tk] = { gen: cur.gen, key: null, link: null, mode: "residual", termPid: o.pid };
        if (o.kind) start(o, "agent");
        urgent = true;
        continue;
      }
      if (e) { e.termPid = o.pid; e.updated = now; }
      changed = true;
    }
    if (cur.mode === "agent" && e) {
      if (e.recovery) continue; // waits for the resolver (same conversation -> continues)
      if (e.unconfirmed) {
        if (o.kind === e.kind) {
          delete e.unconfirmed;
          if (o.fgKind && o.fgPid !== null) { e.agentPid = o.fgPid; e.agentCwd = o.fgCwd; }
          e.updated = now;
          urgent = true;
        } else if (o.kind && o.kind !== e.kind) {
          close(e, "closed", now, null, now);
          start(o, "agent");
          continue;
        }
      } else if (o.kind && (o.kind !== e.kind || (o.fgKind && e.agentPid !== null && o.fgPid !== null && o.fgPid !== e.agentPid))) {
        close(e, (e.exitSince || e.exitCandidate) && e.exitWrapper ? "exit" : "closed", e.exitSince ?? e.exitCandidate ?? now, null, now);
        start(o, "agent");
        continue;
      } else if (o.kind) {
        if ((e.exitSince || e.exitCandidate) && (o.fgPid === e.agentPid || e.agentPid === null || (o.fgPid !== null && !o.fgKind))) {
          delete e.exitCandidate; delete e.exitSince; delete e.exitWrapper; urgent = true;
        }
        if (e.agentPid === null && o.fgKind && o.fgPid !== null) { e.agentPid = o.fgPid; e.agentCwd = o.fgCwd; e.updated = now; urgent = true; }
        if (e.gen > 1 && e.flagSource === "none" && o.fgKind === e.kind && Array.isArray(o.fgArgv) && kindOfBin(o.fgArgv[0]) === e.kind) {
          const info = launchInfo(null, o.fgArgv);
          if (info.kind === e.kind) {
            e.bin = info.bin; e.flags = info.flags; e.profile = info.profile;
            e.recognized = info.recognized; e.dropped = info.dropped; e.flagSource = info.source;
            e.updated = now; urgent = true;
          }
        }
      } else if (o.wrapperShell) {
        // Require two consecutive wrapper-shell observations before starting the 3s /exit timer.
        if (!e.exitSince) {
          if (e.exitCandidate == null) { e.exitCandidate = now; e.exitWrapper = true; changed = true; }
          else { e.exitSince = e.exitCandidate; delete e.exitCandidate; e.exitWrapper = true; changed = true; }
        }
      } else if (e.exitCandidate != null && !e.exitSince) {
        delete e.exitCandidate; delete e.exitWrapper;
      }
    } else if (o.kind) {
      // An agent started in a shell (or again after an exit): the bare shell before it is not a card.
      if (cur.mode === "shell" && e && e.state === "live") {
        const helpers = Object.values(j.entries).filter(x => x.rootKey === e.key);
        delete j.entries[e.key];
        const next = start(o, "agent");
        for (const h of helpers) h.rootKey = next.key;
      } else start(o, "agent");
      continue;
    }
    if (e && e.state === "live") {
      const was = `${e.lastCwd}\u0000${e.title}\u0000${e.tabName}\u0000${e.space}\u0000${e.tab}`;
      e.lastCwd = o.lastCwd ?? e.lastCwd; e.title = o.title || e.title; e.tabName = o.tabName ?? e.tabName;
      e.space = o.space ?? e.space; e.tab = o.tab ?? e.tab;
      if (was !== `${e.lastCwd}\u0000${e.title}\u0000${e.tabName}\u0000${e.space}\u0000${e.tab}`) { e.updated = now; changed = true; }
      e.lastSeenMs = now;
    }
  }
  // Gone from the live list: closed now (only what this session saw live, on a ready machine).
  for (const [tk, cur] of Object.entries(j.live)) {
    const address = addressOfTk(tk);
    const o = snap.terms.get(address);
    if (o && o.tk === tk) continue;
    // Still live without a pane (parked): not closed.
    const t = snap.all.get(address);
    if (t && termKey(machineOf(t.address), t.address, t.created_ms) === tk) continue;
    if (!snap.ready(machineOf(address)) || !mem.seen.has(tk)) continue;
    closeTerminal(j, tk, cur, now, null);
    vanished.push(tk);
    urgent = true;
  }
  return { urgent, changed, vanished };
}

export function addressOfTk(tk) {
  const first = tk.indexOf("/"), last = tk.lastIndexOf("/");
  const machine = tk.slice(0, first), address = tk.slice(first + 1, last);
  return machine ? `${machine}/${address}` : address;
}

function closeTerminal(j, tk, cur, at, core) {
  const e = cur.key ? j.entries[cur.key] : null;
  const reason = core ? coreReason(core) : "closed";
  if (e && e.state === "live") {
    const exited = cur.mode === "agent" && e.exitSince;
    close(e, exited ? (e.exitWrapper ? "exit" : "closed") : reason, exited ? e.exitSince : at, at, at);
  } else if (cur.link && j.entries[cur.link] && j.entries[cur.link].terminalClosedMs == null) {
    j.entries[cur.link].terminalClosedMs = at;
    j.entries[cur.link].updated = Math.max(j.entries[cur.link].updated ?? 0, at);
  }
  const target = e ?? (cur.link ? j.entries[cur.link] : null);
  if (target && core) { target.exitCode = core.exit_code ?? null; target.signal = core.signal ?? null; target.coreReason = core.reason ?? null; target.updated = Math.max(target.updated ?? 0, at); }
  delete j.live[tk];
}

// Timer: an agent back to a shell for EXIT_CONFIRM_MS has exited.
export function confirmExits(j, now) {
  let urgent = false;
  for (const [tk, cur] of Object.entries(j.live)) {
    const e = cur.mode === "agent" && cur.key ? j.entries[cur.key] : null;
    if (!e || e.unconfirmed || !e.exitSince || now - e.exitSince < EXIT_CONFIRM_MS) continue;
    close(e, e.exitWrapper ? "exit" : "closed", e.exitSince, null, now);
    j.live[tk] = { gen: cur.gen, key: null, link: e.key, mode: "residual", termPid: cur.termPid };
    urgent = true;
  }
  return urgent;
}

// Recovery: the resolver says whether the same conversation came back.
export function settleRecovery(j, key, sessionId, now) {
  const e = j.entries[key];
  if (!e?.recovery) return false;
  const same = Boolean(sessionId && e.sessionId && sessionId === e.sessionId);
  const { fgPid } = e.recovery;
  delete e.recovery;
  e.epoch = (e.epoch ?? 0) + 1;
  e.updated = Math.max(e.updated ?? 0, now);
  if (same) { e.agentPid = fgPid ?? e.agentPid; return true; }
  const cur = j.live[e.tk];
  close(e, "crash", now, null, now);
  if (cur) j.live[e.tk] = { gen: cur.gen, key: null, link: null, mode: "residual", termPid: cur.termPid };
  return true;
}

// ---------------------------------------------------------------- core reconciliation

export function coreReason(t) {
  if (["holder_lost", "server_stop", "host_shutdown", "signaled", "stopped_by_restart"].includes(t?.reason)) return "crash";
  return "closed";
}

// `hc ls --all --json`: { terminals: [{ address, state, parent?, ... }] }.
export function parseCoreList(result) {
  if (!isObj(result) || result.code !== 0 || !str(result.stdout)) return null;
  let d;
  try { d = JSON.parse(result.stdout); } catch { return null; }
  if (!isObj(d) || !Array.isArray(d.terminals)) return null;
  const out = [];
  for (const t of d.terminals) {
    if (!isObj(t) || !str(t.address) || !["live", "finished"].includes(t.state)) return null;
    const item = { address: t.address, state: t.state, parent: str(t.parent) ? t.parent : null };
    if ("finished_ms" in t) item.finished_ms = isInt(t.finished_ms) ? t.finished_ms : null;
    if ("labels" in t) item.labels = isObj(t.labels) ? t.labels : null;
    if ("template" in t) item.template = t.template ?? null;
    out.push(item);
  }
  return out;
}

// `hc get <t> --json`.
export function parseCoreTerminal(result) {
  if (!isObj(result) || result.code !== 0 || !str(result.stdout)) return null;
  let t;
  try { t = JSON.parse(result.stdout); } catch { return null; }
  if (!isObj(t) || !str(t.address) || !["live", "finished"].includes(t.state) || !isInt(t.created_ms)) return null;
  if (t.state === "finished" && !(isInt(t.finished_ms) || t.finished_ms === null)) return null;
  if (!Array.isArray(t.argv) || !(isObj(t.labels) || t.labels == null)) return null;
  return t;
}

// Apply a full list. Marks what needs `hc get` and closes tracked terminals
// that core no longer has (twice in a row, on a ready machine, and not seen
// live since the request went out).
export function reconcile(j, list, { sentAt, now, ready, seenSince = () => false }) {
  const byAddress = new Map(list.map(t => [t.address, t]));
  const machinesInList = new Set(list.map(t => machineOf(t.address)));
  const need = new Set();
  let urgent = false;
  for (const [tk, cur] of Object.entries(j.live)) {
    const address = addressOfTk(tk), machine = machineOf(address);
    if (!ready(machine) || (machine && !machinesInList.has(machine))) continue;
    if (seenSince(tk, sentAt)) { if (cur.absent) delete cur.absent; continue; }
    const t = byAddress.get(address);
    if (t && t.state === "finished") { need.add(address); continue; }
    if (t) { if (cur.absent) delete cur.absent; continue; }
    if (!cur.absent) { cur.absent = now; continue; }
    closeTerminal(j, tk, cur, cur.absent, { reason: null });
    const e = cur.key ? j.entries[cur.key] : null;
    if (e) e.reason = "unknown";
    urgent = true;
  }
  // Finished terminals core still holds, never looked at in detail (filtered + parents first).
  const known = j.core;
  const listByAddr = new Map(list.map(t => [t.address, t]));
  const eligibleFinished = (t, seen = new Set()) => {
    if (!t || t.state !== "finished" || seen.has(t.address)) return false;
    seen.add(t.address);
    if (t.template != null) return false;
    if (t.finished_ms !== undefined && (t.finished_ms === null || now - t.finished_ms > RETENTION_MS)) return false;
    if (!t.parent) return t.labels === undefined || labelled(t);
    const m = machineOf(t.address);
    const pa = m && !t.parent.includes("/") ? `${m}/${t.parent}` : t.parent;
    if (Object.values(j.entries).some(e => e.address === pa)) return true;
    const p = listByAddr.get(pa);
    return p ? eligibleFinished(p, seen) : false;
  };
  const depthOf = new Map();
  const depth = (addr, seen = new Set()) => {
    if (depthOf.has(addr)) return depthOf.get(addr);
    if (seen.has(addr)) return 0;
    seen.add(addr);
    const t = listByAddr.get(addr);
    if (!t?.parent) { depthOf.set(addr, 0); return 0; }
    const m = machineOf(addr);
    const pa = m && !t.parent.includes("/") ? `${m}/${t.parent}` : t.parent;
    const d = listByAddr.has(pa) ? 1 + depth(pa, seen) : 0;
    depthOf.set(addr, d);
    return d;
  };
  for (const t of list) {
    if (t.state !== "finished") continue;
    if (known[t.address] === undefined && eligibleFinished(t)) need.add(t.address);
  }
  for (const a of Object.keys(known)) if (!byAddress.has(a)) delete known[a];
  return { need: [...need].sort((a, b) => depth(a) - depth(b)).slice(0, DETAILS_PER_PASS), urgent };
}

// Details of finished terminals: close what we tracked, import what we never saw.
export function applyDetails(j, details, now) {
  let urgent = false;
  const byAddress = new Map(details.map(t => [t.address, t]));
  const depthOf = new Map();
  const depth = (addr, seen = new Set()) => {
    if (depthOf.has(addr)) return depthOf.get(addr);
    if (seen.has(addr)) return 0;
    seen.add(addr);
    const t = byAddress.get(addr);
    if (!t?.parent) { depthOf.set(addr, 0); return 0; }
    const m = machineOf(addr);
    const pa = m && !t.parent.includes("/") ? `${m}/${t.parent}` : t.parent;
    const d = byAddress.has(pa) ? 1 + depth(pa, seen) : 0;
    depthOf.set(addr, d);
    return d;
  };
  const ordered = [...details].sort((a, b) => depth(a.address) - depth(b.address));
  for (const t of ordered) {
    if (t.state !== "finished") continue;
    const machine = machineOf(t.address), tk = termKey(machine, t.address, t.created_ms);
    const finished = isInt(t.finished_ms) ? t.finished_ms : now;
    const cur = j.live[tk];
    if (cur) { closeTerminal(j, tk, cur, finished, t); urgent = true; }
    else if (j.gens[tk]) {
      // Observed before: complete the last card, never a second one.
      const last = j.entries[cardKey(tk, j.gens[tk])];
      if (last && last.unconfirmed) { delete last.unconfirmed; last.updated = Math.max(last.updated ?? 0, finished); urgent = true; }
      if (last && last.terminalClosedMs == null) { last.terminalClosedMs = finished; last.updated = Math.max(last.updated ?? 0, finished); urgent = true; }
      if (last && last.exitCode == null) { last.exitCode = t.exit_code ?? null; last.signal = t.signal ?? null; last.coreReason = t.reason ?? null; }
    } else if (importable(j, t, byAddress) && now - finished <= RETENTION_MS) {
      importTerminal(j, t, tk, finished, now);
      urgent = true;
    }
    j.core[t.address] = t.created_ms;
  }
  return urgent;
}

const labelled = t => Boolean(t.labels?.["herdr.space"] && t.labels?.["herdr.tab"]);

function rootOfCore(j, t, byAddress, depth = 0) {
  if (depth > 64 || !t) return null;
  if (!t.parent) return labelled(t) && t.template == null ? t : null;
  const machine = machineOf(t.address);
  const parentAddress = machine && !t.parent.includes("/") ? `${machine}/${t.parent}` : t.parent;
  const p = byAddress.get(parentAddress);
  if (p) return rootOfCore(j, p, byAddress, depth + 1);
  // A parent known only to the archive (root or already-imported helper).
  const known = Object.values(j.entries).find(e => e.address === parentAddress);
  return known ? { known } : null;
}

function importable(j, t, byAddress) {
  if (t.template != null) return false;
  if (!t.parent) return labelled(t);
  return rootOfCore(j, t, byAddress) !== null;
}

function importTerminal(j, t, tk, finished, now) {
  const machine = machineOf(t.address);
  const w = unwrap(t.argv);
  const agentKind = (w.form === "wrapper" || w.form === "direct") ? kindOfBin(w.command[0]) : null;
  const info = agentKind ? parseAgentArgv(w.command) : null;
  const gen = (j.gens[tk] ?? 0) + 1;
  j.gens[tk] = gen;
  const key = cardKey(tk, gen);
  const prefix = machine ? `${machine}/` : "";
  let rootKey = null;
  if (t.parent) {
    const parentAddress = machine && !t.parent.includes("/") ? `${machine}/${t.parent}` : t.parent;
    const parent = Object.values(j.entries).filter(e => e.address === parentAddress).sort((a, b) => b.createdMs - a.createdMs || b.gen - a.gen)[0];
    rootKey = parent ? (parent.rootKey ?? parent.key) : null;
  }
  j.entries[key] = {
    key, tk, gen, machine, address: t.address, createdMs: t.created_ms, termPid: isInt(t.pid) ? t.pid : null,
    kind: agentKind ?? (w.form === "shell" ? "shell" : "other"),
    bin: info?.bin ?? null, flags: info?.flags ?? [], profile: info?.profile ?? null,
    recognized: Boolean(info?.recognized), dropped: Boolean(info?.dropped), flagSource: info ? "argv" : "none",
    agentPid: null, agentCwd: null, launchCwd: str(t.cwd) ? t.cwd : null, lastCwd: null,
    space: t.labels?.["herdr.space"] ? (t.labels["herdr.space"].startsWith(prefix) ? t.labels["herdr.space"] : prefix + t.labels["herdr.space"]) : null,
    tab: t.labels?.["herdr.tab"] ? (t.labels["herdr.tab"].startsWith(prefix) ? t.labels["herdr.tab"] : prefix + t.labels["herdr.tab"]) : null,
    tabName: null, title: str(t.title) ? t.title : "", where: str(t.labels?.where) ? t.labels.where : null,
    rootKey, state: "closed", origin: "imported", firstSeenMs: null, lastSeenMs: null,
    agentEndedMs: agentKind ? finished : null, terminalClosedMs: finished, reason: coreReason(t), coreReason: t.reason ?? null,
    exitCode: t.exit_code ?? null, signal: t.signal ?? null,
    sessionId: null, evidence: null, checkoutRoot: null, project: null, branch: null,
    epoch: 0, updated: finished,
    resolve: { tries: 0, next: now, closedTried: false, final: !agentKind || Boolean(machine) },
  };
}

// ---------------------------------------------------------------- resolver contract v1

const RESOLVE_BACKOFF = [0, 10000, 30000, 120000, 600000];

// Entries worth asking about now (local agents without a confirmed ID, or in recovery).
export function resolveCandidates(j, now) {
  return Object.values(j.entries).filter(e => KINDS.includes(e.kind) && !e.machine
    && (e.recovery ? !e.resolve?.unsupported : !e.resolve?.final)
    && (!e.sessionId || e.recovery) && (e.resolve?.next ?? 0) <= now
    && isAbsolutePath(e.launchCwd) && isInt(e.createdMs)
    && !(e.state === "live" && e.agentPid === null)
    && !(e.state === "closed" && e.resolve?.closedTried && !e.resolve?.retry));
}

function requestEntry(e) {
  const profile = e.kind === "hermes" ? e.profile ?? null : null;
  if (profile !== null && !PROFILE.test(profile)) return null;
  const live = e.state === "live";
  const pid = live ? (e.recovery?.fgPid ?? e.agentPid) : null;
  // Pre-existing Hermes (gen 1 without recovery, terminal older than firstSeenMs):
  // firstSeenMs records when archive began observing, not when Hermes launched.
  const firstSeenMs = (e.kind === "hermes" && e.gen === 1 && !e.recovery && isInt(e.firstSeenMs) && e.createdMs < e.firstSeenMs)
    ? null
    : (isInt(e.firstSeenMs) ? e.firstSeenMs : null);
  return {
    entryId: e.key, state: live ? "live" : "closed", kind: e.kind,
    pid: isInt(pid) && pid > 0 ? pid : null,
    launchCwd: e.launchCwd, agentCwd: isAbsolutePath(e.agentCwd) ? e.agentCwd : null,
    createdMs: e.createdMs, firstSeenMs,
    finishedMs: live ? null : (isInt(e.agentEndedMs) ? e.agentEndedMs : isInt(e.terminalClosedMs) ? e.terminalClosedMs : null),
    profile,
  };
}

// One request: at most 25 entries, 200 taken IDs, 16 KiB serialized.
// `taken` excludes recovering entries and confirmed `resumedBy` ancestor chains.
export function buildResolverRequest(j, candidates, requestId) {
  const candKeys = new Set(candidates.filter(e => e.recovery).map(e => e.key));
  const chainAddrs = new Set(candidates.map(e => e.address).filter(Boolean));
  let grew = true;
  while (grew) {
    grew = false;
    for (const [k, m] of Object.entries(j.marks)) {
      if (!isObj(m) || !m.resumedBy || candKeys.has(k)) continue;
      if (chainAddrs.has(m.resumedBy)) {
        candKeys.add(k);
        const e = j.entries[k];
        if (e?.address && !chainAddrs.has(e.address)) { chainAddrs.add(e.address); grew = true; }
      }
    }
  }
  const taken = [];
  for (const e of Object.values(j.entries)) {
    if (candKeys.has(e.key)) continue;
    if (e.sessionId && KINDS.includes(e.kind) && !e.machine && SESSION_ID[e.kind].test(e.sessionId)) taken.push({ kind: e.kind, sessionId: e.sessionId });
  }
  const req = { version: VERSION, requestId: String(requestId), taken: taken.slice(-LIMITS.taken), entries: [] };
  for (const e of candidates) {
    if (req.entries.length >= LIMITS.entries) break;
    const r = requestEntry(e);
    if (!r) continue;
    req.entries.push(r);
    if (JSON.stringify(req).length > LIMITS.requestBytes) { req.entries.pop(); break; }
  }
  return req;
}

// Mirrors the Python side, so a request this file builds is always one it accepts.
export function validateRequest(req) {
  if (!isObj(req) || req.version !== VERSION || !str(req.requestId) || !req.requestId) return false;
  if (!Array.isArray(req.taken) || req.taken.length > LIMITS.taken || !Array.isArray(req.entries) || req.entries.length > LIMITS.entries) return false;
  if (JSON.stringify(req).length > LIMITS.requestBytes) return false;
  for (const t of req.taken) if (!isObj(t) || !KINDS.includes(t.kind) || !str(t.sessionId) || !SESSION_ID[t.kind].test(t.sessionId)) return false;
  const ids = new Set();
  for (const e of req.entries) {
    if (!isObj(e) || !str(e.entryId) || !e.entryId || ids.has(e.entryId)) return false;
    ids.add(e.entryId);
    if (!["live", "closed"].includes(e.state) || !KINDS.includes(e.kind)) return false;
    if (!(e.pid === null || (isInt(e.pid) && e.pid > 0))) return false;
    if (!isAbsolutePath(e.launchCwd) || !(e.agentCwd === null || isAbsolutePath(e.agentCwd))) return false;
    if (!isInt(e.createdMs) || !(e.firstSeenMs === null || isInt(e.firstSeenMs)) || !(e.finishedMs === null || isInt(e.finishedMs))) return false;
    if (!(e.profile === null || (e.kind === "hermes" && str(e.profile) && PROFILE.test(e.profile)))) return false;
  }
  return true;
}

// Strict: the whole response or nothing.
export function validateResponse(req, res) {
  if (!isObj(res) || res.version !== VERSION || res.requestId !== req.requestId || !isObj(res.results)) return null;
  const want = new Map(req.entries.map(e => [e.entryId, e]));
  const keys = Object.keys(res.results);
  if (keys.length !== want.size) return null;
  const out = {};
  for (const id of keys) {
    const e = want.get(id), r = res.results[id];
    if (!e || !isObj(r)) return null;
    const fields = Object.keys(r);
    if (!fields.every(f => ["status", "sessionId", "evidence"].includes(f))) return null;
    if (!["matched", "unknown", "unsupported", "retryable"].includes(r.status)) return null;
    if (r.status === "matched") {
      if (!str(r.sessionId) || !SESSION_ID[e.kind].test(r.sessionId) || !["process", "metadata"].includes(r.evidence)) return null;
      out[id] = { status: "matched", sessionId: r.sessionId, evidence: r.evidence };
    } else {
      if (fields.length !== 1) return null;
      out[id] = { status: r.status };
    }
  }
  return out;
}

export function parseResolverOutput(req, result) {
  if (!isObj(result) || result.code !== 0 || !str(result.stdout)) return null;
  let res;
  try { res = JSON.parse(result.stdout); } catch { return null; }
  return validateResponse(req, res);
}

// Snapshot generation epoch/pid per request entry so late responses never hit a new epoch.
export function resolverContext(j, req) {
  const ctx = {};
  for (const re of req.entries) {
    const e = j.entries[re.entryId];
    if (e) ctx[re.entryId] = { epoch: e.epoch ?? 0, pid: re.pid ?? null, recoveryAt: e.recovery?.at ?? null };
  }
  return ctx;
}

// Apply to the generation each entryId names, verifying epoch and pid still match.
export function applyResolver(j, req, results, now, sent = null, stats = null) {
  const recovered = [];
  for (const re of req.entries) {
    const e = j.entries[re.entryId], r = results[re.entryId];
    if (!e || !r) continue;
    const s = sent?.[re.entryId];
    if (s) {
      if ((e.epoch ?? 0) !== s.epoch || (e.recovery?.at ?? null) !== s.recoveryAt) continue;
      if (e.state === "live" && s.pid !== null && (e.recovery?.fgPid ?? e.agentPid) !== s.pid) continue;
    } else if (e.state === "live" && re.pid !== null && (e.recovery?.fgPid ?? e.agentPid) !== re.pid) {
      continue;
    }
    if (stats) stats.updated = true;
    const res = e.resolve ?? (e.resolve = { tries: 0, next: now, closedTried: false, final: false });
    res.tries = (res.tries ?? 0) + 1;
    if (re.state === "closed") res.closedTried = true;
    delete res.retry;
    if (r.status === "matched") {
      const stronger = !e.sessionId || (e.evidence !== "process" && r.evidence === "process");
      if (e.recovery) { recovered.push([e.key, r.sessionId]); }
      else if (stronger || e.sessionId === r.sessionId) {
        const nextEvidence = e.evidence === "process" ? "process" : r.evidence;
        if (stats && (e.sessionId !== r.sessionId || e.evidence !== nextEvidence)) stats.matched = true;
        e.sessionId = r.sessionId; e.evidence = nextEvidence; e.updated = Math.max(e.updated ?? 0, now);
      }
      if (e.sessionId) res.final = true;
    } else if (r.status === "unsupported") {
      if (re.state === "closed") res.final = true;
      else { res.unsupported = true; res.next = Infinity; }
      if (e.recovery) recovered.push([e.key, null]);
    } else {
      if (r.status === "retryable") res.retry = true;
      res.next = now + RESOLVE_BACKOFF[Math.min(res.tries, RESOLVE_BACKOFF.length - 1)];
      if (e.recovery && (r.status === "unknown" || res.tries >= 3)) recovered.push([e.key, null]);
      if (re.state === "live" && res.tries >= RESOLVE_BACKOFF.length) res.next = Infinity;
    }
  }
  for (const [key, id] of recovered) settleRecovery(j, key, id, now);
  return recovered.length > 0;
}

// The resolver can't run at all (no sessions.py yet, error): try again later, change nothing else.
export function deferResolver(j, req, now, ms = 300000) {
  for (const re of req.entries) {
    const e = j.entries[re.entryId];
    if (e?.resolve) e.resolve.next = now + ms;
    if (e?.recovery && now - e.recovery.at > 15000) settleRecovery(j, e.key, null, now);
  }
}

// ---------------------------------------------------------------- cards

const compareCards = (a, b) => endOf(b) - endOf(a) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

function topCards(items, limit) {
  if (limit <= 0) return [];
  if (items.length <= limit) return items.slice().sort(compareCards);
  if (items.length <= limit * 2) return items.slice().sort(compareCards).slice(0, limit);
  const heap = items.slice(0, limit);
  const siftDown = i => {
    while (true) {
      const l = i * 2 + 1, r = l + 1;
      let worst = i;
      if (l < heap.length && compareCards(heap[l], heap[worst]) > 0) worst = l;
      if (r < heap.length && compareCards(heap[r], heap[worst]) > 0) worst = r;
      if (worst === i) break;
      const tmp = heap[i]; heap[i] = heap[worst]; heap[worst] = tmp;
      i = worst;
    }
  };
  for (let i = (heap.length >> 1) - 1; i >= 0; i--) siftDown(i);
  for (let i = limit; i < items.length; i++) {
    if (compareCards(items[i], heap[0]) < 0) {
      heap[0] = items[i];
      siftDown(0);
    }
  }
  return heap.sort(compareCards);
}

// Closed root cards for the list: newest first.
// view "main": no mark; "hidden": hidden or resumed.
export function cards(j, now, view = "main") {
  const entries = Object.values(j.entries);
  let liveConversations = null;
  if (view === "main") {
    liveConversations = new Set();
    for (const e of entries) {
      if (e.state !== "live") continue;
      const ck = conversationKey(e);
      if (ck) liveConversations.add(ck);
    }
  }
  const out = [];
  for (const e of entries) {
    if (e.state !== "closed" || e.rootKey || now - endOf(e) > RETENTION_MS) continue;
    const mark = j.marks[e.key];
    const resumed = isObj(mark) && mark.resumedBy;
    const hidden = mark === "hidden";
    if (view === "main" && (hidden || resumed || liveConversations.has(conversationKey(e)))) continue;
    if (view === "hidden" && !hidden && !resumed) continue;
    out.push(e);
  }
  out.sort(compareCards);
  return out;
}

// Count closed root cards for `view` without sorting or allocating a result list.
export function countCards(j, now, view = "main") {
  const entries = Object.values(j.entries);
  let liveConversations = null;
  if (view === "main") {
    liveConversations = new Set();
    for (const e of entries) {
      if (e.state !== "live") continue;
      const ck = conversationKey(e);
      if (ck) liveConversations.add(ck);
    }
  }
  let count = 0;
  for (const e of entries) {
    if (e.state !== "closed" || e.rootKey || now - endOf(e) > RETENTION_MS) continue;
    const mark = j.marks[e.key];
    const resumed = isObj(mark) && mark.resumedBy;
    const hidden = mark === "hidden";
    if (view === "main" && (hidden || resumed || liveConversations.has(conversationKey(e)))) continue;
    if (view === "hidden" && !hidden && !resumed) continue;
    count++;
  }
  return count;
}

// Build a `rootKey -> entries[]` index once per render so helper lookup avoids scanning `j.entries`.
export function buildHelpersIndex(j) {
  const byRoot = new Map();
  for (const e of Object.values(j.entries)) {
    if (!e?.rootKey) continue;
    let bucket = byRoot.get(e.rootKey);
    if (!bucket) { bucket = []; byRoot.set(e.rootKey, bucket); }
    bucket.push(e);
  }
  return byRoot;
}

// Single-pass archive view data: top `limit` sorted cards for `view`, total count,
// hidden count (computed without sorting), and the `rootKey -> entries[]` helper index.
export function cardsPage(j, now, view = "main", limit = Infinity) {
  const entries = Object.values(j.entries);
  const liveConversations = view === "main" ? new Set() : null;
  if (liveConversations) {
    for (const e of entries) {
      if (e.state !== "live") continue;
      const ck = conversationKey(e);
      if (ck) liveConversations.add(ck);
    }
  }
  const matched = [];
  const helpersByRoot = new Map();
  let hiddenCount = 0;
  for (const e of entries) {
    if (e?.rootKey) {
      let bucket = helpersByRoot.get(e.rootKey);
      if (!bucket) { bucket = []; helpersByRoot.set(e.rootKey, bucket); }
      bucket.push(e);
      continue;
    }
    if (e.state !== "closed" || now - endOf(e) > RETENTION_MS) continue;
    const mark = j.marks[e.key];
    const resumed = isObj(mark) && mark.resumedBy;
    const hidden = mark === "hidden";
    if (hidden || resumed) hiddenCount++;
    if (view === "main" && (hidden || resumed || liveConversations.has(conversationKey(e)))) continue;
    if (view === "hidden" && !hidden && !resumed) continue;
    matched.push(e);
  }
  return { items: topCards(matched, limit), total: matched.length, hiddenCount, helpersByRoot };
}

export const closedAt = e => endOf(e);

export function helpers(j, key, byRoot = null) {
  const index = byRoot ?? buildHelpersIndex(j);
  const out = [], seen = new Set([key]);
  const walk = k => {
    const kids = index.get(k);
    if (!kids) return;
    for (const h of kids) {
      if (seen.has(h.key)) continue;
      seen.add(h.key);
      if (h.state === "closed") out.push(h);
      walk(h.key);
    }
  };
  walk(key);
  return out.sort((a, b) => endOf(b) - endOf(a));
}

export function displayName(e) {
  if (e.tabName && !/^\d+$/.test(e.tabName)) return e.tabName;
  const title = (e.title ?? "").trim();
  if (title && !/^[^@\s]+@[^:\s]+:/.test(title)) return title;
  return leafName(e.lastCwd || e.launchCwd || "");
}

export function setHidden(j, key, hidden) {
  if (!j.entries[key]) return false;
  if (hidden) j.marks[key] = "hidden";
  else if (j.marks[key] === "hidden" || isObj(j.marks[key])) delete j.marks[key];
  return true;
}

// ---------------------------------------------------------------- resume

// Where to open it: the space it came from, else a space of the same checkout
// on the same machine, else a new space there.
export function chooseTarget(e, spaces, { checkoutOf = () => null, keyOf } = {}) {
  const same = spaces.filter(s => (s.machine ?? null) === (e.machine ?? null));
  const origin = same.find(s => s.id === e.space);
  if (origin) return { command: "tab.new", space: origin.id };
  const key = e.checkoutRoot && keyOf ? keyOf(e.machine ?? null, e.checkoutRoot) : null;
  if (key) {
    const peer = same.find(s => { const root = checkoutOf(s); return root && keyOf(s.machine ?? null, root) === key; });
    if (peer) return { command: "tab.new", space: peer.id };
  }
  return { command: "space.new", machine: e.machine ?? "" };
}

// exists: { [path]: true|false } from the target machine; null = unreachable.
export function chooseFolder(e, exists, home) {
  if (exists === null) return { error: "offline" };
  for (const p of [e.lastCwd, e.launchCwd]) if (isAbsolutePath(p) && exists[p] === true) return { folder: p, fallback: false };
  if (!isAbsolutePath(home)) return { error: "no-folder" };
  return { folder: home, fallback: true };
}

export function launchArgs(e, target, folder, projectName) {
  const argv = resumeArgv(e);
  const name = e.tabName && !/^\d+$/.test(e.tabName) ? e.tabName : null;
  if (target.command === "tab.new") return ["tab.new", { space: target.space, folder, ...(argv ? { argv } : {}), ...(name ? { name } : {}), focus: true }];
  return ["space.new", { name: projectName || leafName(folder), folder, ...(name ? { tab: name } : {}), ...(argv ? { argv } : {}), machine: target.machine, focus: true }];
}

// `herdr-app do` answer: {space, tab, terminal} or {error}, mapped to short error codes.
export function parseDoResult(result) {
  if (!isObj(result) || !str(result.stdout)) return { error: "no-answer" };
  let d;
  try { d = JSON.parse(result.stdout); } catch { return { error: "bad-answer" }; }
  if (!isObj(d)) return { error: "bad-answer" };
  if (result.code !== 0 || str(d.error)) {
    const msg = str(d.error) ? d.error : "";
    if (/no such file|not found|does not exist|cannot find|no such directory|не найден|нет такого/i.test(msg)) return { error: "no-folder" };
    if (/unavailable|unreachable|offline|not connected|connection|ssh|timed out|timeout|недоступн/i.test(msg)) return { error: "offline" };
    return { error: "launch-failed" };
  }
  if (!str(d.space) || !str(d.tab) || !str(d.terminal)) return { error: "bad-answer" };
  return { space: d.space, tab: d.tab, terminal: d.terminal };
}

// Launch locks live in j.launching, separate from j.marks visibility/resumed marks.
export function beginLaunch(j, key, now) {
  if (!j.launching) j.launching = {};
  const l = j.launching[key];
  if (isObj(l) && now - l.at < LAUNCH_STALE_MS) return false;
  const m = j.marks[key];
  if (isObj(m) && m.resumedBy) return false;
  if (!j.entries[key]) return false;
  j.launching[key] = { at: now, terminal: null, uncertain: false, folder: null, machine: j.entries[key].machine ?? null };
  return true;
}

export function touchLaunch(j, key, now, folder = null) {
  const l = j.launching?.[key];
  if (!isObj(l)) return;
  if (isInt(now)) l.at = now;
  if (str(folder)) l.folder = folder;
}

export function launchStarted(j, key, answer, now = null) {
  const l = j.launching?.[key];
  if (!isObj(l)) return;
  if (answer.terminal) { l.terminal = answer.terminal; l.uncertain = false; }
  if (isInt(now)) l.at = now;
}

export function launchUncertain(j, key, now = null) {
  const l = j.launching?.[key];
  if (!isObj(l)) return;
  l.uncertain = true;
  if (isInt(now)) l.at = now;
}

export function failLaunch(j, key) {
  if (j.launching) delete j.launching[key];
}

// Each snapshot: confirm ONLY by the terminal address from `do`; candidate search
// runs only after timeout/uncertain outcome and only if there is a unique match.
export function checkLaunches(j, snapTerms, now) {
  const events = [];
  if (!j.launching) return events;
  for (const [key, l] of Object.entries(j.launching)) {
    if (!isObj(l)) { delete j.launching[key]; continue; }
    const e = j.entries[key];
    if (!e) { delete j.launching[key]; continue; }
    const machine = e.machine ?? null;
    let terminal = l.terminal;
    if (!terminal && l.uncertain) {
      const want = [l.folder, e.lastCwd, e.launchCwd].filter(Boolean);
      const matches = [...snapTerms.values()].filter(o => (o.machine ?? null) === machine && o.createdMs >= l.at - 1000 && o.root === o.address
        && (KINDS.includes(e.kind) ? (o.kind === e.kind && (o.programAgent || o.fgKind === e.kind)) : true) && want.includes(o.cwd));
      if (matches.length === 1) terminal = l.terminal = matches[0].address;
    }
    const o = terminal ? [...snapTerms.values()].find(x => x.address === terminal) : null;
    const ok = o && (KINDS.includes(e.kind) ? (o.kind === e.kind && (o.programAgent || o.fgKind === e.kind)) : true);
    if (ok) {
      delete j.launching[key];
      j.marks[key] = { resumedBy: terminal, at: now, machine };
      events.push({ key, ok: true, terminal });
    } else if (now - l.at > LAUNCH_CONFIRM_MS) {
      delete j.launching[key];
      events.push({ key, ok: false });
    }
  }
  return events;
}
