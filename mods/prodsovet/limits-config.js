// SPDX-License-Identifier: Apache-2.0
// Pure configuration schema, defaults, and normalization for the limits block.

export const LIMITS_PANEL_VERSION = 1;
export const DEFAULT_CODEX_SESSION_WARN_TOKENS = 5_000_000;
export const LIMITS_AGENTS = ["claude", "codex", "antigravity"];
export const AGENT_LABELS = {
  claude: "Claude",
  codex: "Codex",
  antigravity: "Agy",
};

export const PROVIDER_DEFAULTS = {
  closerouter: { name: "CloseRouter" },
  "hermes-local": { name: "Hermes" },
};

export const KNOWN_PROVIDER_TYPES = new Set(Object.keys(PROVIDER_DEFAULTS));

const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

export function defaultLimitsPanelConfig() {
  return {
    version: LIMITS_PANEL_VERSION,
    agents: [...LIMITS_AGENTS],
    codexSessionWarnTokens: DEFAULT_CODEX_SESSION_WARN_TOKENS,
    providers: [
      { id: "cr", type: "closerouter", name: "CloseRouter", enabled: true },
      { id: "hermes", type: "hermes-local", name: "Hermes", enabled: true },
    ],
  };
}

export function serializeDefaultLimitsPanelConfig() {
  return JSON.stringify(defaultLimitsPanelConfig(), null, 2) + "\n";
}

export function parseLimitsPanelConfig(rawText, knownTypes = KNOWN_PROVIDER_TYPES) {
  if (rawText == null || (typeof rawText === "string" && !rawText.trim())) {
    return { config: defaultLimitsPanelConfig(), status: "missing" };
  }
  let raw;
  try {
    raw = typeof rawText === "string" ? JSON.parse(rawText) : rawText;
  } catch {
    return { config: defaultLimitsPanelConfig(), status: "corrupt" };
  }
  if (!isPlainObject(raw)) {
    return { config: defaultLimitsPanelConfig(), status: "corrupt" };
  }

  let agents;
  if (Array.isArray(raw.agents)) {
    const seen = new Set();
    agents = [];
    for (const item of raw.agents) {
      if (typeof item === "string" && LIMITS_AGENTS.includes(item) && !seen.has(item)) {
        seen.add(item);
        agents.push(item);
      }
    }
  } else {
    agents = [...LIMITS_AGENTS];
  }

  let providers;
  if (Array.isArray(raw.providers)) {
    const seen = new Set();
    providers = [];
    for (const entry of raw.providers) {
      if (!isPlainObject(entry)) continue;
      const id = typeof entry.id === "string" ? entry.id.trim() : "";
      const type = typeof entry.type === "string" ? entry.type.trim() : "";
      if (!id || seen.has(id) || !knownTypes.has(type)) continue;
      seen.add(id);
      const fallbackName = PROVIDER_DEFAULTS[type]?.name ?? id;
      const name = typeof entry.name === "string" && entry.name.trim() ? entry.name.trim() : fallbackName;
      const item = {
        id,
        type,
        name,
        enabled: entry.enabled !== false,
      };
      if (typeof entry.path === "string" && entry.path.trim()) {
        item.path = entry.path.trim();
      }
      providers.push(item);
    }
  } else {
    providers = defaultLimitsPanelConfig().providers;
  }

  const rawWarn = raw.codexSessionWarnTokens;
  const codexSessionWarnTokens =
    typeof rawWarn === "number" && Number.isFinite(rawWarn) && rawWarn >= 0
      ? Math.floor(rawWarn)
      : DEFAULT_CODEX_SESSION_WARN_TOKENS;

  return {
    config: {
      version: typeof raw.version === "number" ? raw.version : LIMITS_PANEL_VERSION,
      agents,
      codexSessionWarnTokens,
      providers,
    },
    status: "ok",
  };
}

export function enabledProviders(config) {
  return (config?.providers ?? []).filter((p) => p.enabled !== false);
}
