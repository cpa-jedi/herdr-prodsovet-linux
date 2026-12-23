// SPDX-License-Identifier: Apache-2.0
// Model/effort launch flags per agent type and argv composition.
// Pure data and functions, no side effects.
import { normalizeAgentType, isValidModel, isValidEffort, resolveRole } from "./roles-model.js";

const dict = entries => Object.assign(Object.create(null), entries);

const FLAG_PARTS = dict({
  claude: { model: ["--model", "M"], effort: ["--effort", "E"] },
  codex: { model: ["-m", "M"], effort: ["-c", 'model_reasoning_effort="E"'] },
  agy: { model: ["--model", "M"], effort: ["--effort", "E"] },
  pi: { model: ["--model", "M"], effort: ["--thinking", "E"] },
  hermes: { model: ["-m", "M"], effort: null },
});

export const MODEL_FLAGS = dict(Object.fromEntries(
  Object.entries(FLAG_PARTS).map(([type, parts]) => [type, [...parts.model, ...(parts.effort ?? [])].join(" ")])
));

export const EFFORTS = dict({
  claude: ["low", "medium", "high", "xhigh", "max"],
  codex: ["minimal", "low", "medium", "high", "xhigh"],
  agy: ["none", "low", "medium", "high", "xhigh", "max"],
  pi: ["off", "minimal", "low", "medium", "high", "xhigh", "max"],
  hermes: [],
});

export const MODEL_SUGGESTIONS = dict({
  claude: ["claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5", "claude-fable-5-2"],
  codex: ["gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna"],
  agy: ["Gemini Helium (High)", "Gemini Helium (XHigh)", "Gemini Hydrogen (High)", "Gemini Neon (High)"],
  pi: ["deepseek/deepseek-v4.1-flash-1214", "z-ai/glm-5.4", "z-ai/glm-5.3-flash", "moonshotai/kimi-k3.1-pro", "moonshotai/kimi-k3"],
});

export function withModelFlags(agentType, argv, { model, effort } = {}) {
  const out = Array.isArray(argv) ? [...argv] : [];
  const type = normalizeAgentType(agentType);
  const parts = type ? FLAG_PARTS[type] : null;
  if (!parts) return out;
  if (isValidModel(model)) out.push(...parts.model.map(token => (token === "M" ? model : token)));
  if (parts.effort && isValidEffort(effort) && EFFORTS[type].includes(effort)) {
    out.push(...parts.effort.map(token => token.replace("E", effort)));
  }
  return out;
}

export function launchSpec(data, agentType, projKey, argv) {
  const res = resolveRole(data, agentType, projKey);
  if (!res.role) return Array.isArray(argv) ? [...argv] : [];
  const spec = res.models && Object.hasOwn(res.models, res.role) ? res.models[res.role] : {};
  return withModelFlags(res.type ?? agentType, argv, { model: spec.model, effort: spec.effort });
}
