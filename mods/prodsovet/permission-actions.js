// SPDX-License-Identifier: Apache-2.0
// Background permission-prompt classifier and guarded Yes/No responder.
// Classifies blocked main-card sessions in memory by (address, since) without
// reading screens synchronously in render(), and re-reads + verifies the prompt
// signature immediately before sending keys via `hc keys`.
import * as herdr from "herdr";
import { L } from "./appearance.js";
import { readScreenViaHc, readTerminalRowsText } from "./needs-tooltip.js";
import { classifyPermissionPrompt } from "./prompt-preview.js";

const HC_TIMEOUT_MS = 1500;
const RETRY_COOLDOWN_MS = 5000;
const MAX_CONCURRENT_CHECKS = 4;
const CACHE_LIMIT = 64;

function notifyWarning(title, body) {
  try {
    herdr.notify?.({ title, body, level: "warning" });
  } catch { /* ignore outside app */ }
}

async function runHcKeys(address, keys, acx, timeoutMs = HC_TIMEOUT_MS) {
  const args = ["keys", address, ...keys];
  try {
    if (typeof herdr.hc === "function") {
      const call = Promise.resolve(herdr.hc(args)).catch(() => null);
      if (typeof acx?.sleep === "function") {
        let timedOut = false;
        const timeout = acx.sleep(timeoutMs).then(() => {
          timedOut = true;
          return null;
        });
        const res = await Promise.race([call, timeout]);
        if (timedOut && !res) return { code: 124, stdout: "", stderr: "timeout" };
        return res;
      }
      return await call;
    }
    if (typeof herdr.exec === "function") {
      return await herdr.exec("hc", args, { timeout: timeoutMs });
    }
  } catch (err) {
    return { code: 1, stdout: "", stderr: String(err?.message ?? err) };
  }
  return { code: 1, stdout: "", stderr: "hc unavailable" };
}

export class PermissionActions {
  constructor() {
    this.cache = new Map();
    this.pending = new Map();
    this.inFlight = new Set();
    this.disposed = false;
  }

  setCache(address, entry) {
    if (this.cache.has(address)) this.cache.delete(address);
    this.cache.set(address, entry);
    while (this.cache.size > CACHE_LIMIT) {
      const oldest = this.cache.keys().next().value;
      this.cache.delete(oldest);
    }
  }

  dispose() {
    this.disposed = true;
    for (const task of this.pending.values()) task?.cancel?.();
    this.pending.clear();
    this.inFlight.clear();
    this.cache.clear();
  }

  isSending(address) {
    return this.inFlight.has(address);
  }

  getAction(address, since = null) {
    const entry = this.cache.get(address);
    if (!entry || entry.failed || entry.since !== since) return null;
    return entry.result?.kind === "permission" ? entry.result : null;
  }

  syncBlocked(cx, blockedAgents, liveMap) {
    if (this.disposed) return;
    const active = new Map();
    for (const a of blockedAgents ?? []) {
      if (!a?.address) continue;
      const since = a.since ?? liveMap?.get?.(a.address)?.status_ms ?? null;
      active.set(a.address, since);
    }

    for (const addr of [...this.cache.keys()]) {
      if (!active.has(addr)) this.cache.delete(addr);
    }
    for (const [addr, task] of [...this.pending.entries()]) {
      if (!active.has(addr)) {
        task?.cancel?.();
        this.pending.delete(addr);
      }
    }

    if (typeof cx?.spawn !== "function") return;
    const now = Date.now();
    for (const [address, since] of active.entries()) {
      const cached = this.cache.get(address);
      if (cached && cached.since === since) {
        if (!cached.failed || now - cached.checkedAt < RETRY_COOLDOWN_MS) continue;
      }
      if (this.pending.has(address)) continue;
      if (this.pending.size >= MAX_CONCURRENT_CHECKS) break;

      const task = cx.spawn(async (acx) => {
        try {
          // Yield once so sync render() never runs terminalRows or hc synchronously.
          await Promise.resolve();
          if (this.disposed || !this.pending.has(address)) return;
          let text = readTerminalRowsText(address);
          if (text === null) text = await readScreenViaHc(address, acx, HC_TIMEOUT_MS);
          if (this.disposed) return;
          if (text === null) {
            this.setCache(address, {
              since,
              result: { kind: "other", yesKeys: null, noKeys: null, signature: null },
              checkedAt: Date.now(),
              failed: true,
            });
            return;
          }
          const result = classifyPermissionPrompt(text);
          this.setCache(address, { since, result, checkedAt: Date.now(), failed: false });
          try {
            acx?.notify?.();
          } catch { /* view closed */ }
        } finally {
          this.pending.delete(address);
        }
      });
      if (task) this.pending.set(address, task);
    }
  }

  respond(cx, { address, since = null, choice }) {
    if (this.disposed || !address || this.inFlight.has(address)) return;
    if (choice !== "yes" && choice !== "no") return;
    const shown = this.getAction(address, since);
    if (!shown) return;
    if (typeof cx?.spawn !== "function") return;

    this.inFlight.add(address);
    try {
      cx?.notify?.();
    } catch { /* ignore */ }

    cx.spawn(async (acx) => {
      try {
        const term = (herdr.terminals?.() ?? []).find((t) => t.address === address);
        if (!term || term.state !== "live" || term.status !== "blocked") {
          this.cache.delete(address);
          notifyWarning(
            L("Session is no longer waiting", "Сессия уже не ждёт ответа"),
            L("Nothing was sent.", "Ответ не отправлен."),
          );
          return;
        }

        let freshScreen = readTerminalRowsText(address);
        if (freshScreen === null) freshScreen = await readScreenViaHc(address, acx, HC_TIMEOUT_MS);
        if (this.disposed) return;

        if (freshScreen === null) {
          notifyWarning(
            L("Could not verify prompt", "Не удалось проверить запрос"),
            L("Could not read the terminal screen; nothing was sent.", "Не удалось перечитать экран терминала — ответ не отправлен."),
          );
          return;
        }

        const fresh = classifyPermissionPrompt(freshScreen);
        if (fresh.kind !== "permission" || fresh.signature !== shown.signature) {
          this.setCache(address, { since, result: fresh, checkedAt: Date.now(), failed: false });
          notifyWarning(
            L("Prompt changed", "Запрос изменился"),
            L("The terminal prompt changed; nothing was sent.", "На экране уже другой запрос — ответ не отправлен."),
          );
          return;
        }

        const keys = choice === "yes" ? fresh.yesKeys : fresh.noKeys;
        if (!keys?.length) {
          notifyWarning(
            L("Prompt changed", "Запрос изменился"),
            L("No matching choice found; nothing was sent.", "Не найден подходящий вариант — ответ не отправлен."),
          );
          return;
        }

        const res = await runHcKeys(address, keys, acx, HC_TIMEOUT_MS);
        if (this.disposed) return;
        if (!res || res.code !== 0) {
          notifyWarning(
            L("Could not send response", "Не удалось отправить ответ"),
            res?.stderr?.trim() || L("Terminal did not accept keys.", "Терминал не принял клавиши."),
          );
          return;
        }

        this.cache.delete(address);
      } finally {
        this.inFlight.delete(address);
        try {
          acx?.notify?.();
        } catch { /* view closed */ }
      }
    });
  }
}
