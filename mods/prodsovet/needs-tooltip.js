// SPDX-License-Identifier: Apache-2.0
// Lazy hover-delayed prompt preview tooltip for "Needs you" / "ЖДЁТ ТЕБЯ" badges.
// Reads screen text strictly on hover after the configured delay, masks secrets,
// and keeps previews in memory only (never persisted to disk or localStorage).
import { div } from "gpui-kit";
import { Popup } from "gpui-base";
import * as herdr from "herdr";
import { fontSize, lang, radius } from "./appearance.js";
import { safeTheme } from "./filesystem.js";
import { formatPromptPreview, loadingPromptText, waitingFallbackText } from "./prompt-preview.js";
import { userConfig } from "./user-config.js";

const HC_TIMEOUT_MS = 1500;
const CACHE_LIMIT = 64;

export function readTerminalRowsText(address) {
  if (!address || typeof herdr.terminalRows !== "function") return null;
  const head = herdr.terminalRows(address, 0, 1);
  if (!head || typeof head.total !== "number") return null;
  if (head.total <= 0) return "";
  const count = Math.min(60, head.total);
  const from = Math.max(0, head.total - count);
  const slice = from === 0 && count === 1 ? head : herdr.terminalRows(address, from, count);
  if (!slice || !Array.isArray(slice.rows)) return null;
  const lines = [];
  let buf = "";
  for (const row of slice.rows) {
    const line = (row?.cells ?? [])
      .map((c) => {
        if (c?.spacer) return "";
        return c?.text === "" || c?.text == null ? " " : String(c.text);
      })
      .join("");
    buf += line;
    if (!row?.wrapped) {
      lines.push(buf.trimEnd());
      buf = "";
    }
  }
  if (buf) lines.push(buf.trimEnd());
  return lines.join("\n");
}

export async function readScreenViaHc(address, acx, timeoutMs = HC_TIMEOUT_MS) {
  let res = null;
  try {
    if (typeof herdr.hc === "function") {
      const call = Promise.resolve(herdr.hc(["read", address, "--json"])).catch(() => null);
      if (typeof acx?.sleep === "function") {
        let timerDone = false;
        const timeout = acx.sleep(timeoutMs).then(() => {
          timerDone = true;
          return null;
        });
        res = await Promise.race([call, timeout]);
        if (timerDone && !res) return null;
      } else {
        res = await call;
      }
    } else if (typeof herdr.exec === "function") {
      res = await herdr.exec("hc", ["read", address, "--json"], { timeout: timeoutMs });
    }
  } catch {
    return null;
  }
  if (!res || res.code !== 0 || typeof res.stdout !== "string") return null;
  try {
    const parsed = JSON.parse(res.stdout);
    return typeof parsed?.text === "string" ? parsed.text : null;
  } catch {
    return null;
  }
}

export class NeedsYouTooltip {
  constructor() {
    this.hoveredKey = null;
    this.openKey = null;
    this.currentText = null;
    this.timerTask = null;
    this.fetchTask = null;
    this.token = 0;
    this.cache = new Map();
  }

  cacheKeyFor({ address, status, since, uiLang, maxChars }) {
    return `${address}\u0000${status ?? ""}\u0000${since ?? ""}\u0000${uiLang}\u0000${maxChars}`;
  }

  setCache(cacheKey, text) {
    if (this.cache.has(cacheKey)) this.cache.delete(cacheKey);
    this.cache.set(cacheKey, text);
    while (this.cache.size > CACHE_LIMIT) {
      const oldest = this.cache.keys().next().value;
      this.cache.delete(oldest);
    }
  }

  cancelPending() {
    this.timerTask?.cancel?.();
    this.timerTask = null;
    this.fetchTask?.cancel?.();
    this.fetchTask = null;
  }

  clear() {
    this.token++;
    this.hoveredKey = null;
    this.openKey = null;
    this.currentText = null;
    this.cancelPending();
  }

  clearIfDragging(dragging) {
    if (dragging && (this.hoveredKey || this.openKey || this.timerTask || this.fetchTask)) {
      this.clear();
    }
  }

  dispose() {
    this.clear();
    this.cache.clear();
  }

  onHover(over, cx, info) {
    const { key } = info;
    if (!over) {
      if (this.hoveredKey === key || this.openKey === key) {
        this.clear();
        cx?.notify?.();
      }
      return;
    }
    if (info.isDragging?.()) return;
    if (this.hoveredKey === key) return;

    this.token++;
    const myToken = this.token;
    this.cancelPending();
    this.hoveredKey = key;
    this.openKey = null;
    this.currentText = null;

    const { needsYouTooltipDelayMs: delayMs } = userConfig.get();
    const openNow = (acx) => {
      if (myToken !== this.token || this.hoveredKey !== key || info.isDragging?.()) return;
      this.openKey = key;
      this.loadPreview(acx, info, myToken);
      acx?.notify?.();
    };

    if (delayMs <= 0 || !cx?.timer?.after) {
      openNow(cx);
    } else {
      this.timerTask = cx.timer.after(delayMs, (acx) => {
        this.timerTask = null;
        openNow(acx);
      });
    }
  }

  loadPreview(cx, info, myToken) {
    const { key, address, status, since, reportMsg } = info;
    const uiLang = lang();
    const { needsYouTooltipMaxChars: maxChars } = userConfig.get();
    const cacheKey = this.cacheKeyFor({ address, status, since, uiLang, maxChars });

    if (this.cache.has(cacheKey)) {
      this.currentText = this.cache.get(cacheKey);
      return;
    }

    const syncText = readTerminalRowsText(address);
    if (syncText !== null) {
      const preview = formatPromptPreview(syncText, { lang: uiLang, maxChars, fallbackMsg: reportMsg });
      this.setCache(cacheKey, preview);
      this.currentText = preview;
      return;
    }

    this.currentText = loadingPromptText(uiLang);
    if (typeof cx?.spawn !== "function") {
      this.currentText = waitingFallbackText({ reportMsg, lang: uiLang, maxChars });
      return;
    }

    this.fetchTask = cx.spawn(async (acx) => {
      const text = await readScreenViaHc(address, acx, HC_TIMEOUT_MS);
      if (myToken !== this.token || this.hoveredKey !== key) return;
      this.fetchTask = null;
      if (text !== null) {
        const preview = formatPromptPreview(text, { lang: uiLang, maxChars, fallbackMsg: reportMsg });
        this.setCache(cacheKey, preview);
        this.currentText = preview;
      } else {
        this.currentText = waitingFallbackText({ reportMsg, lang: uiLang, maxChars });
      }
      try {
        acx?.notify?.();
      } catch { /* view closed */ }
    });
  }

  wrap(t, popupId, trigger, key) {
    const st = safeTheme(t);
    return Popup.new(popupId, trigger)
      .anchor("bottom_left")
      .when(this.openKey === key, (el) =>
        el.content(
          div()
            .max_w(260)
            .px(8)
            .py(6)
            .rounded(radius(6))
            .border_1()
            .border_color(st.border)
            .bg(st.popover)
            .text_size(fontSize("agents.meta"))
            .text_color(st.foreground)
            .whitespace_normal()
            .child(this.currentText || waitingFallbackText({ lang: lang(), maxChars: userConfig.get().needsYouTooltipMaxChars })),
        ),
      );
  }
}
