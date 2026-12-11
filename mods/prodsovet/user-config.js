// SPDX-License-Identifier: Apache-2.0
// Read-only loader for optional user preferences in data/prodsovet/config.json.
// Never creates or writes the file; missing or invalid values fall back to defaults.
import * as herdr from "herdr";

const CONFIG_FILE = () => `${herdr.appHome()}/data/prodsovet/config.json`;
const FOCUS_REFRESH_MS = 2000;

export const DEFAULT_USER_CONFIG = Object.freeze({
  needsYouTooltipDelayMs: 200,
  needsYouTooltipMaxChars: 160,
});

function parseBoundedInt(value, fallback, min, max, allowZero) {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  if (allowZero ? value < 0 : value <= 0) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

export function parseUserConfig(text) {
  if (text == null || String(text).trim() === "") return { ...DEFAULT_USER_CONFIG };
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ...DEFAULT_USER_CONFIG };
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...DEFAULT_USER_CONFIG };
  }
  return {
    needsYouTooltipDelayMs: parseBoundedInt(
      raw.needsYouTooltipDelayMs,
      DEFAULT_USER_CONFIG.needsYouTooltipDelayMs,
      0,
      5000,
      true,
    ),
    needsYouTooltipMaxChars: parseBoundedInt(
      raw.needsYouTooltipMaxChars,
      DEFAULT_USER_CONFIG.needsYouTooltipMaxChars,
      20,
      2000,
      false,
    ),
  };
}

function spawnIndependent(cx, body) {
  if (cx && typeof cx.spawn === "function") {
    return cx.spawn((acx) => body(acx), { owner: null });
  }
  body(null);
  return { cancel() {}, is_done: () => true };
}

export class UserConfigStore {
  constructor() {
    this.data = { ...DEFAULT_USER_CONFIG };
    this.loaded = false;
    this.lastLoadedAt = 0;
    this.refreshState = null;
    this.listeners = new Set();
  }

  get() {
    return this.data;
  }

  register(cx) {
    if (cx && typeof cx.notify === "function") this.listeners.add(cx);
  }

  unregister(cx) {
    if (cx) this.listeners.delete(cx);
  }

  notifyListeners(acx = null) {
    for (const listener of [...this.listeners]) {
      try {
        listener.notify();
      } catch {
        this.listeners.delete(listener);
      }
    }
    if (acx && !this.listeners.has(acx)) {
      try {
        acx.notify?.();
      } catch { /* closed */ }
    }
  }

  recoverCancelledRefresh() {
    if (this.refreshState && !this.refreshState.settled && this.refreshState.task?.is_done?.()) {
      const stale = this.refreshState;
      this.refreshState = null;
      stale.settled = true;
      stale.settle(this.data);
    }
  }

  attach(acx = null) {
    this.register(acx);
    if (acx?.timer?.every) {
      acx.timer.every(FOCUS_REFRESH_MS, (timerAcx) => this.refreshOnFocus(timerAcx));
    }
    this.refresh(acx, { force: true });
  }

  detach(acx = null) {
    this.unregister(acx);
    this.recoverCancelledRefresh();
  }

  refreshOnFocus(cx = null) {
    if (herdr.window?.()?.active === false) return;
    if (Date.now() - this.lastLoadedAt < FOCUS_REFRESH_MS) return;
    this.refresh(cx);
  }

  refresh(cx = null, { force = false } = {}) {
    this.recoverCancelledRefresh();
    if (!force && this.loaded && Date.now() - this.lastLoadedAt < FOCUS_REFRESH_MS) {
      return Promise.resolve(this.data);
    }
    if (this.refreshState) return this.refreshState.promise;

    let settle;
    const promise = new Promise((resolve) => { settle = resolve; });
    const state = { promise, settle, task: null, settled: false };
    this.refreshState = state;

    const body = async (acx) => {
      try {
        let text = null;
        try {
          if (typeof herdr.readTextFile === "function") {
            text = await herdr.readTextFile(CONFIG_FILE());
          }
        } catch {
          text = null;
        }
        const next = parseUserConfig(text);
        const changed = JSON.stringify(next) !== JSON.stringify(this.data);
        this.data = next;
        this.loaded = true;
        this.lastLoadedAt = Date.now();
        if (changed) this.notifyListeners(acx);
      } finally {
        if (this.refreshState === state) this.refreshState = null;
        state.settled = true;
        state.settle(this.data);
      }
    };

    state.task = spawnIndependent(cx, body);
    return promise;
  }
}

export const userConfig = new UserConfigStore();
