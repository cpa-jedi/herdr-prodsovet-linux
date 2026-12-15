// SPDX-License-Identifier: Apache-2.0
// Single shared limits poller and limits-panel.json loader/auto-creator.
import * as herdr from "herdr";
import { python, onWindows } from "./filesystem.js";
import {
  defaultLimitsPanelConfig,
  parseLimitsPanelConfig,
  serializeDefaultLimitsPanelConfig,
} from "./limits-config.js";

export const POLL_MS = 180000;
export const SHARED_LIMITS_KEY = "prodsovet.limits.v1";

const DATA_DIR = () => `${herdr.appHome()}/data/prodsovet`;
const CONFIG_FILE = () => `${DATA_DIR()}/limits-panel.json`;

async function ensureDataDir() {
  const dir = DATA_DIR();
  try {
    if (onWindows()) {
      await herdr.exec(
        "powershell",
        ["-NoProfile", "-Command", "New-Item -ItemType Directory -Force -Path $args[0] | Out-Null", dir],
        { timeout: 8000 },
      );
    } else {
      await herdr.exec("mkdir", ["-p", dir], { timeout: 8000 });
    }
  } catch { /* best effort */ }
}

function spawnIndependent(cx, body) {
  if (cx && typeof cx.spawn === "function") {
    return cx.spawn((acx) => body(acx), { owner: null });
  }
  body(null);
  return { cancel() {}, is_done: () => true };
}

export class LimitsService {
  constructor() {
    this.config = defaultLimitsPanelConfig();
    this.configStatus = "missing";
    this.data = null;
    this.lastAttemptAt = -Infinity;
    this.inFlight = null;
    this.subscribers = new Set();
    this.configReady = false;
  }

  get disabled() {
    return typeof herdr.checking === "function" ? herdr.checking() : false;
  }

  snapshot() {
    if (this.data) return this.data;
    const fromShared = typeof herdr.shared === "function" ? herdr.shared(SHARED_LIMITS_KEY) : null;
    return fromShared && typeof fromShared === "object" ? fromShared : null;
  }

  notifyAll() {
    for (const sub of [...this.subscribers]) {
      try { sub.notify(); } catch { this.subscribers.delete(sub); }
    }
  }

  attach(cx) {
    if (cx && typeof cx.notify === "function") this.subscribers.add(cx);
    if (this.disabled) return;
    if (!this.data) {
      const fromShared = typeof herdr.shared === "function" ? herdr.shared(SHARED_LIMITS_KEY) : null;
      if (fromShared && typeof fromShared === "object") {
        this.data = fromShared;
        if (typeof fromShared.at === "number" && this.lastAttemptAt === -Infinity) {
          this.lastAttemptAt = fromShared.at * 1000;
        }
      }
    }
    if (cx?.timer?.every) {
      cx.timer.every(POLL_MS, (timerCx) => this.refresh(timerCx));
    }
    this.refresh(cx);
  }

  detach(cx) {
    if (cx) this.subscribers.delete(cx);
  }

  async ensureConfig() {
    if (typeof herdr.readTextFile !== "function") {
      this.config = defaultLimitsPanelConfig();
      this.configStatus = "ok";
      return CONFIG_FILE();
    }
    let text = null;
    let readFailed = false;
    try {
      text = await herdr.readTextFile(CONFIG_FILE());
    } catch {
      readFailed = true;
    }
    if (!readFailed && text === null) {
      const initial = serializeDefaultLimitsPanelConfig();
      this.config = defaultLimitsPanelConfig();
      this.configStatus = "ok";
      if (!this.configReady && typeof herdr.writeTextFile === "function") {
        try {
          await ensureDataDir();
          await herdr.writeTextFile(CONFIG_FILE(), initial, null);
          this.configReady = true;
        } catch { /* best effort; keep defaults in memory */ }
      }
      return CONFIG_FILE();
    }
    if (!readFailed) {
      const parsed = parseLimitsPanelConfig(text);
      this.config = parsed.config;
      this.configStatus = parsed.status;
      this.configReady = true;
    }
    return CONFIG_FILE();
  }

  refresh(cx = null, { force = false } = {}) {
    if (this.disabled) return Promise.resolve(this.snapshot());
    if (this.inFlight) return this.inFlight;
    const now = Date.now();
    if (!force && this.lastAttemptAt > -Infinity && now - this.lastAttemptAt < POLL_MS - 1000) {
      return Promise.resolve(this.snapshot());
    }
    this.lastAttemptAt = now;

    let resolveRun;
    const promise = new Promise((res) => { resolveRun = res; });
    this.inFlight = promise;

    spawnIndependent(cx, async () => {
      try {
        const configPath = await this.ensureConfig();
        const r = await python(
          [`${herdr.appHome()}/mods/prodsovet/limits.py`, "--panel-config", configPath],
          { timeout: 40000 },
        );
        if (r?.code === 0 && typeof r.stdout === "string" && r.stdout.trim()) {
          const parsed = JSON.parse(r.stdout);
          this.data = parsed;
          if (typeof herdr.setShared === "function") {
            herdr.setShared(SHARED_LIMITS_KEY, parsed);
          }
          this.notifyAll();
        }
      } catch {
        // Keep last cached limits snapshot on transient failure.
      } finally {
        if (this.inFlight === promise) this.inFlight = null;
        resolveRun(this.snapshot());
      }
    });

    return promise;
  }
}

export const limitsService = new LimitsService();
