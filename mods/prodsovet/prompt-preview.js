// SPDX-License-Identifier: Apache-2.0
// Pure helpers for extracting, sanitizing, and formatting a short waiting-prompt
// preview from terminal screen lines (Claude Code, Antigravity, Hermes, generic).

const ANSI_CSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
const ANSI_OSC_RE = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
const ANSI_OTHER_RE = /\x1b[@-Z\\-_]/g;
const BOX_EDGE_CHARS = "│┃┆┇┊┋╎╏▏║";
const BOX_EDGE_RE = new RegExp(`^[${BOX_EDGE_CHARS}\\s]+|[${BOX_EDGE_CHARS}\\s]+$`, "g");
const DIVIDER_ONLY_RE = /^[\s─━╌╍┄┅┈┉\-–—_=·•.╭╮╰╯┌┐└┘├┤┬┴┼│┃┆┇┊┋╎╏▏║*]+$/;
const SECTION_DIVIDER_RE = /^(?=.*[─━╌╍┄┅┈┉\-–—·.]{4,})[\s─━╌╍┄┅┈┉\-–—·.]+$/;

const FOOTER_HINT_RE =
  /^(?:esc\s+to\s+cancel|enter\s+to\s+(?:confirm|select)|tab\s+to\s+amend|shift\+tab|use\s+arrow|↑\/↓|[↑↓]\s*\d+\s+more\s+lines?\b|press\s+enter|\?\s+for\s+shortcuts|type\s+your\s+answer|accept\s+edits|bypass\s+permissions|ctrl\+[a-z])/i;

const OPTION_LINE_RE =
  /^(?:[❯›>*•]\s*)?(?:\d+[.)]\s+|\[(?:allow(?:\s+once|\s+always)?|deny|yes|no|y\/n)\]|(?:allow\s+once|allow\s+always|allow\s+for\s+session|yes,\s+and\s+don't\s+ask|yes|no|deny|reject|cancel|type\s+something)\b|\[\s*y\s*\/\s*n\s*\]|\(\s*y\s*\/\s*n\s*\))/i;

const APPROVAL_OPTION_RE =
  /\b(?:allow|approve|proceed|deny|reject|don't ask again|yes|no|разрешить|отклонить)\b|\[\s*y\s*\/\s*n\s*\]|\(\s*y\s*\/\s*n\s*\)/i;

const PERMISSION_HEADER_RE =
  /^(?:do you want to proceed|allow\b|approve\b|requesting permission|bash command|run command|execute\b|edit(?:\s+file)?|write(?:\s+file)?|read(?:\s+file)?|web\s*fetch|web\s*search|notebook\s*edit|permission(?:\s+required)?|confirm command|tool call|разрешить|выполнить|запрос разрешения)/i;

const TOOL_HEADER_ONLY_RE =
  /^(?:bash command|run command|approve command|execute command|execute tool|requesting permission(?:\s+for)?|edit(?:\s+file)?|write(?:\s+file)?|read(?:\s+file)?|web\s*fetch|web\s*search|notebook\s*edit|tool call|command|bash|permission required|confirmation|do you want to proceed\??|want to proceed\??|proceed\??|запрос разрешения|выполнить команду|команда|хотите продолжить\??):?$/i;

const NOTE_OR_WARNING_RE =
  /^(?:reason\s*:|warning\s*:|note\s*:|⚠|a\s+variable\s+in\s+this\s+command|\(permissions\.|причина\s*:|предупреждение\s*:)/i;

const GENERIC_HEADER_RE =
  /^(?:options|choose|select an option|pick one|варианты):?$/i;

const SHELL_PROMPT_ONLY_RE = /^[$%>❯›#]+\s*$/;

export function stripAnsi(text) {
  return String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(ANSI_OSC_RE, "")
    .replace(ANSI_CSI_RE, "")
    .replace(ANSI_OTHER_RE, "");
}

function parseScreenEntries(screenText, tailLimit = 50) {
  const rawLines = stripAnsi(screenText).split("\n");
  const entries = [];
  for (const raw of rawLines) {
    const trimmedRaw = raw.trim();
    if (!trimmedRaw) continue;
    if (SECTION_DIVIDER_RE.test(trimmedRaw)) {
      entries.push({ text: "", isDivider: true });
      continue;
    }
    const line = raw.replace(BOX_EDGE_RE, "").replace(/\s+/g, " ").trim();
    if (!line || DIVIDER_ONLY_RE.test(line) || SHELL_PROMPT_ONLY_RE.test(line)) continue;
    entries.push({ text: line, isDivider: false });
  }
  return entries.slice(-tailLimit);
}

export function cleanScreenLines(screenText, tailLimit = 35) {
  return parseScreenEntries(screenText, tailLimit * 2)
    .filter((e) => !e.isDivider)
    .map((e) => e.text)
    .slice(-tailLimit);
}

export function maskSecrets(text) {
  let out = String(text ?? "");
  // Authorization headers
  out = out.replace(/\b(Bearer)\s+[A-Za-z0-9._\-+/=]{8,}/gi, "$1 ***");
  out = out.replace(/\b(Basic)\s+[A-Za-z0-9+/=]{8,}/gi, "$1 ***");
  // Known token prefixes
  out = out.replace(/\b(?:sk-ant-[A-Za-z0-9_-]{12,}|sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z\-_]{20,}|AKIA[0-9A-Z]{16})\b/g, "***");
  // JWTs
  out = out.replace(/\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}(?:\.[A-Za-z0-9_-]+)?\b/g, "***");
  // KEY=value / TOKEN: value / SECRET="value" / PASSWORD='value'
  out = out.replace(
    /\b([A-Za-z0-9_.-]*(?:TOKEN|KEY|SECRET|PASSWORD|PASSWD|PWD|CREDENTIAL|AUTH(?!orization\b))[A-Za-z0-9_.-]*)\s*([=:])\s*(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,
    "$1$2***",
  );
  // CLI flags like --token abc, --api-key xyz, --password secret
  out = out.replace(
    /(--(?:token|api-key|apikey|secret|password|passwd|auth-token|bearer)\s+)(?:"[^"]*"|'[^']*'|[^\s]+)/gi,
    "$1***",
  );
  // Long padded base64 and long hex strings
  out = out.replace(/(?<![A-Za-z0-9_/.-])[A-Za-z0-9+/]{20,}={1,2}(?![A-Za-z0-9_/.-])/g, "***");
  out = out.replace(/\b[0-9a-fA-F]{32,}\b/g, "***");
  // Long mixed-case+digit token-like strings (avoiding filesystem paths)
  out = out.replace(
    /\b(?=[A-Za-z0-9_-]*[A-Z])(?=[A-Za-z0-9_-]*[a-z])(?=[A-Za-z0-9_-]*[0-9])[A-Za-z0-9_-]{32,}\b/g,
    "***",
  );
  return out;
}

export function truncateText(text, maxChars = 160) {
  const limit = typeof maxChars === "number" && Number.isFinite(maxChars) ? Math.max(20, Math.min(2000, Math.round(maxChars))) : 160;
  const s = String(text ?? "").trim();
  const chars = Array.from(s);
  if (chars.length <= limit) return s;
  return `${chars.slice(0, limit - 1).join("").trimEnd()}…`;
}

export function waitingFallbackText({ reportMsg = null, lang = "ru", maxChars = 160 } = {}) {
  const msg = typeof reportMsg === "string" ? reportMsg.replace(/\s+/g, " ").trim() : "";
  if (msg) return truncateText(maskSecrets(msg), maxChars);
  return lang === "ru" ? "Ждёт ответа" : "Needs your input";
}

export function loadingPromptText(lang = "ru") {
  return lang === "ru" ? "Ждёт ответа…" : "Needs your input…";
}

function stripOptionDecor(line) {
  return line.replace(/^[❯›>*•]\s*/, "").replace(/^(?:command|команда)\s*:\s*/i, "").trim();
}

export function extractPromptSummary(screenText, { lang = "ru" } = {}) {
  const entries = parseScreenEntries(screenText, 60);
  while (entries.length && (entries.at(-1).isDivider || FOOTER_HINT_RE.test(entries.at(-1).text))) entries.pop();
  if (!entries.length) return "";

  const lines = entries.filter((e) => !e.isDivider).map((e) => e.text);
  if (!lines.length) return "";

  let optEnd = -1;
  for (let i = lines.length - 1; i >= Math.max(0, lines.length - 10); i--) {
    if (OPTION_LINE_RE.test(lines[i])) {
      optEnd = i;
      break;
    }
  }

  let optStart = -1;
  let optionsText = "";
  if (optEnd !== -1) {
    optStart = optEnd;
    while (optStart > 0 && OPTION_LINE_RE.test(lines[optStart - 1])) optStart--;
    optionsText = lines.slice(optStart, optEnd + 1).join(" ");
  }

  const firstOptionLine = optStart !== -1 ? lines[optStart] : null;
  let entryContextEnd = entries.length;
  if (optStart !== -1) {
    let seenNonDiv = 0;
    for (let i = 0; i < entries.length; i++) {
      if (!entries[i].isDivider) {
        if (seenNonDiv === optStart) {
          entryContextEnd = i;
          break;
        }
        seenNonDiv++;
      }
    }
  }

  const rawContextEntries = entries
    .slice(Math.max(0, entryContextEnd - 28), entryContextEnd)
    .filter((e) => e.isDivider || (!FOOTER_HINT_RE.test(e.text) && !GENERIC_HEADER_RE.test(e.text)));
  const contextLines = rawContextEntries.filter((e) => !e.isDivider).map((e) => e.text).slice(-16);

  if (!contextLines.length) {
    if (firstOptionLine && OPTION_LINE_RE.test(firstOptionLine)) {
      return lines.slice(-2).map(stripOptionDecor).filter(Boolean).join(" · ");
    }
    return lines.slice(-2).map(stripOptionDecor).filter(Boolean).join(" · ");
  }

  const tailInlineConfirm = /\s*(?:\[\s*y\s*\/\s*n\s*\]|\(\s*y\s*\/\s*n\s*\))\s*$/i;
  const hasInlineConfirm = contextLines.some((l) => tailInlineConfirm.test(l));
  const isApproval =
    APPROVAL_OPTION_RE.test(optionsText) ||
    hasInlineConfirm ||
    contextLines.some((l) => PERMISSION_HEADER_RE.test(l));

  if (isApproval) {
    const prefix = lang === "ru" ? "Разрешить" : "Allow";
    const hasDividers = rawContextEntries.some((e) => e.isDivider);

    // New Claude Code sectioned prompt (header/description, ╌╌╌╌, command lines, ╌╌╌╌, warning lines).
    if (hasDividers) {
      let headerEntryIdx = -1;
      for (let i = rawContextEntries.length - 1; i >= 0; i--) {
        const e = rawContextEntries[i];
        if (!e.isDivider && TOOL_HEADER_ONLY_RE.test(e.text) && i < rawContextEntries.length - 1) {
          const hasUsefulAfter = rawContextEntries.slice(i + 1).some((x) => !x.isDivider && !TOOL_HEADER_ONLY_RE.test(x.text));
          if (hasUsefulAfter) {
            headerEntryIdx = i;
            break;
          }
        }
      }
      const scoped = headerEntryIdx >= 0 ? rawContextEntries.slice(headerEntryIdx + 1) : rawContextEntries;
      const sections = [];
      let cur = [];
      for (const e of scoped) {
        if (e.isDivider) {
          if (cur.length) {
            sections.push(cur);
            cur = [];
          }
        } else {
          const t = e.text.replace(tailInlineConfirm, "").replace(/^(?:command|команда)\s*:\s*/i, "").trim();
          if (t && !TOOL_HEADER_ONLY_RE.test(t)) cur.push(t);
        }
      }
      if (cur.length) sections.push(cur);

      if (sections.length >= 2) {
        const joined = sections.map((sec) => sec.join(" "));
        const detail = joined.join(" — ");
        if (/^(?:allow|разрешить)\b/i.test(detail)) return detail;
        return `${prefix}: ${detail}`;
      }
      if (sections.length === 1) {
        const detail = sections[0].join(" ");
        if (/^(?:allow|разрешить)\b/i.test(detail)) return detail;
        return `${prefix}: ${detail}`;
      }
    }

    // Standard (non-sectioned) prompt layout
    let startIdx = 0;
    let hasToolHeader = false;
    for (let i = contextLines.length - 1; i >= 0; i--) {
      if (TOOL_HEADER_ONLY_RE.test(contextLines[i]) && i < contextLines.length - 1) {
        const after = contextLines.slice(i + 1).some((l) => !TOOL_HEADER_ONLY_RE.test(l));
        if (after) {
          startIdx = i + 1;
          hasToolHeader = true;
          break;
        }
      }
    }
    const useful = contextLines
      .slice(startIdx)
      .map((l) => l.replace(tailInlineConfirm, "").replace(/^(?:command|команда)\s*:\s*/i, "").trim())
      .filter((l) => l && !TOOL_HEADER_ONLY_RE.test(l));

    let detail;
    if (hasToolHeader && useful.length) {
      const noteIdx = useful.findIndex((l, idx) => idx > 0 && NOTE_OR_WARNING_RE.test(l));
      if (noteIdx > 0) {
        const cmdPart = useful.slice(0, noteIdx).join(" — ");
        const notePart = useful.slice(noteIdx).join(" ");
        detail = `${cmdPart} — ${notePart}`;
      } else {
        detail = useful.join(" — ");
      }
    } else if (useful.length) {
      const explicitPerm = [...useful].reverse().find((l) => /^(?:allow|approve|разрешить)\b/i.test(l));
      detail = explicitPerm ?? useful.slice(-2).join(" — ");
    } else {
      detail = contextLines.at(-1).replace(tailInlineConfirm, "").trim();
    }
    if (/^(?:allow|разрешить)\b/i.test(detail)) return detail;
    return `${prefix}: ${detail}`;
  }

  const questionLine = [...contextLines].reverse().find((l) => l.endsWith("?") || /^(?:question|вопрос)\s*:/i.test(l));
  if (questionLine || optStart !== -1) {
    const q = (questionLine ?? contextLines.at(-1)).replace(/^(?:question|вопрос)\s*:\s*/i, "").trim();
    const prefix = lang === "ru" ? "Вопрос" : "Question";
    if (/^(?:question|вопрос)\s*:/i.test(questionLine ?? "")) return `${prefix}: ${q}`;
    return `${prefix}: ${q}`;
  }

  return contextLines.slice(-2).join("\n");
}

export function formatPromptPreview(screenText, { lang = "ru", maxChars = 160, fallbackMsg = null } = {}) {
  const extracted = extractPromptSummary(screenText, { lang });
  if (!extracted) return waitingFallbackText({ reportMsg: fallbackMsg, lang, maxChars });
  return truncateText(maskSecrets(extracted), maxChars);
}
