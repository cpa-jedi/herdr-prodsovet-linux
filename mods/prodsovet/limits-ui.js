// SPDX-License-Identifier: Apache-2.0
// Collapsible right-side Limits & Providers block (agents + pluggable usage providers).
import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { theme, shared, setShared, layout, run, settings } from "herdr";
import { appearance, fontSize, metric, radius, labelFont, L, lang } from "./appearance.js";
import { icon } from "./agency.js";
import { alpha, safeTheme } from "./filesystem.js";
import { AGENT_LABELS, enabledProviders } from "./limits-config.js";
import { limitsService } from "./limits-service.js";

const WINDOW_SEC = { "5h": 5 * 3600, "7d": 7 * 86400 };
const DAYS = () => (lang() === "ru" ? ["ВС", "ПН", "ВТ", "СР", "ЧТ", "ПТ", "СБ"] : ["SU", "MO", "TU", "WE", "TH", "FR", "SA"]);
const COLLAPSED_SHARED_KEY = "prodsovet.limitsCollapsed";
const COLLAPSED_STORAGE_KEY = "limitsCollapsed";

function findNode(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const hit = findNode(child, id);
    if (hit) return hit;
  }
  return null;
}

export function toResetSec(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  return value > 1e11 ? value / 1000 : value;
}

export function resetIn(rawSec) {
  const sec = toResetSec(rawSec);
  if (!sec) return "";
  const left = sec * 1000 - Date.now();
  if (left <= 0) return "";
  if (left < 3600e3) return `↻${Math.ceil(left / 60e3)}${L("M", "М")}`;
  if (left < 24 * 3600e3) return `↻${Math.round(left / 3600e3)}${L("H", "Ч")}`;
  return `↻${DAYS()[new Date(sec * 1000).getDay()]}`;
}

export const usd = (v) => (typeof v !== "number" ? "-" : v > 0 && v < 0.01 ? "<$0.01" : `$${v.toFixed(2)}`);
export const fmtTokens = (v) => (v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${Math.round(v / 1e3)}k` : `${v ?? 0}`);

function heavySessionsFromSnapshot(snapshot) {
  if (!Array.isArray(snapshot?.codexHeavy)) return [];
  return snapshot.codexHeavy.filter(
    (s) => s && typeof s === "object" && typeof s.cwd === "string" && typeof s.tokens === "number" && Number.isFinite(s.tokens),
  );
}

export const CODEX_WARN_ICON_SIZE = 9;
const CODEX_WARN_ICON_GAP = 1;

export function formatCodexHeavyTooltip(heavy, guardInfo = null) {
  return heavy.map((item) => {
    const info = typeof item.session === "string" && guardInfo instanceof Map
      ? guardInfo.get(item.session)
      : null;
    const project = typeof info?.project === "string" ? info.project.trim() : "";
    const terminal = typeof info?.terminal === "string" && info.terminal.trim() ? info.terminal.trim() : null;
    const sent = info?.sent === true;
    const reason = info?.reason ?? "";
    const tokText = fmtTokens(item.tokens);
    const lines = [L("Heavy Codex session", "Тяжёлая сессия Codex")];
    lines.push(project ? `${project} · ${item.cwd}` : item.cwd);
    const termPart = terminal
      ? L(`terminal ${terminal}`, `терминал ${terminal}`)
      : L("terminal not found", "терминал не найден");
    const sincePart = item.since ? L(`since ${item.since}`, `с ${item.since}`) : "";
    lines.push([termPart, sincePart, L(`${tokText} input tokens`, `${tokText} входных токенов`)].filter(Boolean).join(" · "));
    if (sent) {
      lines.push(L("Warning sent to the lead.", "Ведущему отправлено предупреждение."));
    } else if (reason === "already-notified") {
      lines.push(L("Warning was already sent.", "Предупреждение уже отправлялось."));
    } else if (reason === "unconfirmed") {
      lines.push(L("Delivery not confirmed.", "Доставка не подтверждена."));
    } else if (reason === "no-parent" && terminal) {
      lines.push(L(
        "Warning not sent: lead terminal not found.",
        "Предупреждение не отправлено: ведущий не найден.",
      ));
    } else if (!terminal) {
      lines.push(L(
        "Warning not sent: terminal could not be determined.",
        "Предупреждение не отправлено: терминал не определён.",
      ));
    } else {
      lines.push(L("Warning not sent.", "Предупреждение не отправлено."));
    }
    return lines.join("\n");
  }).join("\n\n");
}

function readCollapsed() {
  const sh = typeof shared === "function" ? shared(COLLAPSED_SHARED_KEY) : undefined;
  if (typeof sh === "boolean") return sh;
  try {
    const raw = localStorage.getItem(COLLAPSED_STORAGE_KEY);
    if (raw !== null) {
      const val = JSON.parse(raw);
      if (typeof val === "boolean") return val;
    }
  } catch { /* ignore storage errors */ }
  return false;
}

const BAR_MIN_W = 4;
const CELL_BAR_GAP = 3;
const CELL_TEXT_GAP = 2;
const ROW_COL_GAP = 6;

function trackWidth(el, map, key, notifyCx, { min = 0, round = Math.ceil } = {}) {
  return el.on_size_change((size, elCx) => {
    const zoom = settings()?.zoom || 1;
    const raw = size?.width > 0 ? round(size.width / zoom) : 0;
    const nextW = raw > 0 ? Math.max(min, raw) : 0;
    if (nextW > 0 && nextW !== map.get(key)) {
      map.set(key, nextW);
      (elCx ?? notifyCx)?.notify?.();
    }
  });
}

export function formatLimitPercent(used) {
  if (typeof used !== "number" || !Number.isFinite(used)) return "–";
  const rounded = Math.round(used);
  if (rounded > 999) return "999+";
  if (rounded < 0) return "<0%";
  return `${rounded}%`;
}

function renderPlanFactBar(t, barKey, used, resets, key, barWidths, notifyCx) {
  const span = WINDOW_SEC[key];
  const resetsSec = toResetSec(resets);
  const plan = resetsSec && span && resetsSec > Date.now() / 1000
    ? Math.min(1, Math.max(0, 1 - (resetsSec - Date.now() / 1000) / span))
    : null;
  const hasUsed = typeof used === "number" && Number.isFinite(used);
  const fact = hasUsed ? Math.min(1, Math.max(0, used / 100)) : 0;
  const color = !hasUsed ? t.dim : used >= 80 ? t.blocked : plan != null && fact > plan + 0.05 ? t.working : t.done;
  const W = barWidths.get(barKey) ?? BAR_MIN_W;
  const fillW = fact > 0 ? Math.min(W, Math.max(1, Math.round(W * fact))) : 0;
  return trackWidth(
    div().id(`limits-bar-${barKey}`).flex_1().flex_shrink(1).min_w(BAR_MIN_W).h(5).relative().bg(alpha(t.input, "66")),
    barWidths,
    barKey,
    notifyCx,
    { min: BAR_MIN_W, round: Math.round },
  )
    .when(fillW > 0, (el) => el.child(div().absolute().top(0).left(0).h(5).w(fillW).bg(color)))
    .when(plan != null, (el) =>
      el.child(div().absolute().top(-2).left(Math.min(W - 1, Math.max(0, Math.round(W * plan)))).w(1).h(9).bg(t.foreground)),
    );
}

function providerTooltip(provider, src) {
  if (!src) return `${provider.name}: ${L("loading", "загрузка")}`;
  if (src.error) return `${provider.name}: ${src.error}`;
  const periods = ["D", "7D", "30D"];
  return [
    provider.name,
    ...periods.map((p) => {
      const w = src[p];
      if (!w) return `${p}  -`;
      const cache = (w.cache_read_tokens ?? 0) + (w.cache_creation_tokens ?? 0);
      return `${p}  ${usd(w.cost)}  in ${fmtTokens(w.prompt_tokens)} · out ${fmtTokens(w.completion_tokens)} · cache ${fmtTokens(cache)} · ${w.requests ?? 0} req`;
    }),
  ].join("\n");
}

function renderSpendingProvider(t, provider, src) {
  const periods = ["D", "7D", "30D"];
  const tip = providerTooltip(provider, src);
  const ok = Boolean(src && !src.error && src.D);
  const tokPeriod = ok && ((src.D.prompt_tokens ?? 0) + (src.D.completion_tokens ?? 0) > 0) ? "D" : "30D";
  const tw = ok ? src[tokPeriod] : null;
  const cacheTot = tw ? (tw.cache_read_tokens ?? 0) + (tw.cache_creation_tokens ?? 0) : 0;

  return v_flex().id(`limits-provider-${provider.id}`).gap(3).py(4).tooltip(tip)
    .child(h_flex().items_center().justify_between().gap(6).text_size(fontSize("limits.body"))
      .child(div().min_w(0).truncate().font_weight(appearance().weights.medium).text_color(t.foreground).child(provider.name))
      .when(typeof src?.balance === "number", (el) =>
        el.child(h_flex().flex_none().gap(4).items_center().text_size(fontSize("limits.meta"))
          .child(div().text_color(t.dim).child(L("BAL", "БАЛ")))
          .child(div().text_color(src.balance < 1 ? t.blocked : t.foreground).child(usd(src.balance)))))
      .when(Boolean(src?.error), (el) =>
        el.child(div().flex_none().text_size(fontSize("limits.meta")).text_color(t.dim).child("-"))))
    .when(!ok, (el) =>
      el.child(div().text_size(fontSize("limits.meta")).text_color(t.dim)
        .child(src?.error ? L("Unavailable", "Нет данных") : "...")))
    .when(ok, (el) =>
      el.child(h_flex().items_center().gap(10).text_size(fontSize("limits.meta"))
        .children(periods.map((p) =>
          h_flex().flex_none().gap(4).items_center()
            .child(div().text_color(t.dim).child(p))
            .child(div().text_color((src[p]?.cost ?? 0) > 0 ? t.foreground : t.muted).child(usd(src[p]?.cost))))))
      .when(Boolean(tw), (row) =>
        row.child(div().truncate().text_size(fontSize("limits.meta")).text_color(t.dim)
          .child(`${tokPeriod}: in ${fmtTokens(tw.prompt_tokens)} · out ${fmtTokens(tw.completion_tokens)} · cache ${fmtTokens(cacheTot)}`))));
}

function closerouterKeys(src) {
  if (!Array.isArray(src?.keys)) return [];
  return src.keys.filter((k) => k && typeof k === "object" && typeof k.name === "string" && k.name);
}

function renderCloseRouterProvider(t, provider, src) {
  const periods = ["D", "7D", "30D"];
  const tip = providerTooltip(provider, src);
  const ok = Boolean(src && !src.error && src.D);
  const keyRows = ok ? closerouterKeys(src) : [];

  return v_flex().id(`limits-provider-${provider.id}`).gap(2).py(2).tooltip(tip)
    .child(h_flex().items_center().justify_between().gap(6).text_size(fontSize("limits.body"))
      .child(div().min_w(0).truncate().font_weight(appearance().weights.medium).text_color(t.foreground).child(provider.name))
      .when(typeof src?.balance === "number", (el) =>
        el.child(h_flex().flex_none().gap(4).items_center().text_size(fontSize("limits.meta"))
          .child(div().text_color(t.dim).child(L("BAL", "БАЛ")))
          .child(div().text_color(src.balance < 1 ? t.blocked : t.foreground).child(usd(src.balance)))))
      .when(Boolean(src?.error), (el) =>
        el.child(div().flex_none().text_size(fontSize("limits.meta")).text_color(t.dim).child("-"))))
    .when(!ok, (el) =>
      el.child(div().text_size(fontSize("limits.meta")).text_color(t.dim)
        .child(src?.error ? L("Unavailable", "Нет данных") : "...")))
    .when(ok && keyRows.length === 0, (el) =>
      el.child(h_flex().items_center().gap(10).text_size(fontSize("limits.meta"))
        .children(periods.map((p) =>
          h_flex().flex_none().gap(4).items_center()
            .child(div().text_color(t.dim).child(p))
            .child(div().text_color((src[p]?.cost ?? 0) > 0 ? t.foreground : t.muted).child(usd(src[p]?.cost)))))))
    .when(ok && keyRows.length > 0, (el) =>
      el.children(keyRows.map((k, idx) =>
        h_flex().id(`limits-provider-${provider.id}-key-${idx}`).pl(4).items_center().justify_between().gap(6).text_size(fontSize("limits.meta"))
          .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(k.name))
          .child(h_flex().flex_none().items_center().gap(8)
            .children(periods.map((p) =>
              h_flex().flex_none().gap(3).items_center()
                .child(div().text_color(t.dim).child(p))
                .child(div().text_color((k[p] ?? 0) > 0 ? t.foreground : t.muted).child(usd(k[p])))))))));
}

// Adapter-style renderer registry: adding a provider format only needs one entry here.
export const PROVIDER_RENDERERS = {
  closerouter: renderCloseRouterProvider,
  "hermes-local": renderSpendingProvider,
};

function resolveWindowState(src, windowKey) {
  const w = src && !src.error ? src[windowKey] : null;
  const resetsSec = w ? toResetSec(w.resets) : null;
  const expired = resetsSec !== null && resetsSec <= Date.now() / 1000;
  const hasUsed = w != null && typeof w.used === "number" && Number.isFinite(w.used);
  const used = hasUsed ? (expired ? 0 : Math.round(w.used)) : null;
  const activeResets = expired ? null : resetsSec;
  const rst = activeResets ? resetIn(activeResets) : "";
  return { used, activeResets, rst, rstText: rst || "–" };
}

export class LimitsView {
  init(_p, cx) {
    this.collapsed = readCollapsed();
    limitsService.attach(cx);
    this.lastSyncedTarget = null;
    this.barWidths = new Map();
    this.nameWidths = new Map();
    this.pctWidths = new Map();
    this.rstWidths = new Map();
    this.tableWidth = null;
    this.lastRstFontSize = null;
    this.lastRstZoom = null;
  }

  close() {
    limitsService.detach(this.cx);
  }

  desiredHeight(agentCount, providerCount) {
    if (this.collapsed) return metric("limits.header");
    const header = metric("limits.header");
    const row = metric("limits.row");
    const prov = metric("limits.providerRow");
    const tableHead = agentCount > 0 ? 22 : 0;
    const agentsHeight = agentCount > 0 ? tableHead + agentCount * row : 26;
    const providersHeight = providerCount > 0 ? 12 + providerCount * prov : 0;
    return Math.min(460, Math.max(96, header + agentsHeight + providersHeight + 14));
  }

  syncHeight(agentCount, providerCount, force = false) {
    const node = findNode(typeof layout === "function" ? layout() : null, "limits");
    if (!node) return;
    const want = this.desiredHeight(agentCount, providerCount);
    const currentPx = node?.size?.px;
    if (force || (this.collapsed && currentPx > metric("limits.header") + 2) || (!this.collapsed && typeof currentPx === "number" && currentPx <= metric("limits.header") + 2) || (this.lastSyncedTarget !== want && this.lastSyncedTarget !== null)) {
      if (currentPx !== want) {
        this.lastSyncedTarget = want;
        run("layout.resize", { id: "limits", px: want });
        return;
      }
    }
    this.lastSyncedTarget = want;
  }

  toggleCollapse(cx) {
    this.collapsed = !this.collapsed;
    setShared(COLLAPSED_SHARED_KEY, this.collapsed);
    try { localStorage.setItem(COLLAPSED_STORAGE_KEY, JSON.stringify(this.collapsed)); } catch {}
    const config = limitsService.config;
    const snapshot = limitsService.snapshot();
    const visibleAgents = this.visibleAgents(config, snapshot);
    const providers = enabledProviders(config);
    this.syncHeight(visibleAgents.length, providers.length, true);
    cx?.notify?.();
  }

  visibleAgents(config, snapshot) {
    const configured = config?.agents ?? [];
    if (!snapshot) return [];
    return configured.filter((key) => Object.prototype.hasOwnProperty.call(snapshot, key) && snapshot[key] != null);
  }

  renderWindowCell(t, agentKey, windowKey, src, colWidths = {}) {
    const label = AGENT_LABELS[agentKey] ?? agentKey;
    const wLabel = windowKey === "5h" ? L("5H", "5Ч") : L("7D", "7Д");
    const bodySize = fontSize("limits.body");
    const barWidths = (this.barWidths ??= new Map());
    const pctWidths = (this.pctWidths ??= new Map());
    const rstWidths = (this.rstWidths ??= new Map());
    const cellKey = `${agentKey}-${windowKey}`;

    const { used, activeResets, rst, rstText } = resolveWindowState(src, windowKey);
    const pctText = formatLimitPercent(used);
    const rawPctText = used !== null ? `${used}%` : "–";
    const pctColor = used === null ? t.dim : used >= 80 ? t.blocked : used >= 50 ? t.foreground : t.muted;
    const tip = src?.error
      ? `${label}: ${src.error}`
      : `${label} ${wLabel}: ${rawPctText}${rst ? ` ${rst}` : ""}`;

    const maxPctW = colWidths.percent ?? 0;
    const maxRstW = colWidths.reset ?? 0;
    const showReset = colWidths.showReset !== false;

    return h_flex().id(`limits-cell-${cellKey}`).flex_1().flex_shrink(1).min_w(0).gap(CELL_BAR_GAP).items_center().tooltip(tip)
      .child(renderPlanFactBar(t, cellKey, used, activeResets, windowKey, barWidths, this.cx))
      .child(
        h_flex().flex_none().gap(CELL_TEXT_GAP).items_center()
          .child(
            h_flex().flex_none().justify_end().items_center()
              .when(maxPctW > 0, (el) => el.min_w(maxPctW))
              .child(
                trackWidth(
                  div().id(`limits-pct-${cellKey}`).flex_none().whitespace_nowrap().text_size(bodySize).text_color(pctColor).child(pctText),
                  pctWidths,
                  cellKey,
                  this.cx,
                ),
              ),
          )
          .when(showReset, (group) =>
            group.child(
              h_flex().flex_none().justify_start().items_center()
                .when(maxRstW > 0, (el) => el.min_w(maxRstW))
                .child(
                  trackWidth(
                    div().id(`limits-rst-${cellKey}`).flex_none().whitespace_nowrap().text_size(bodySize).text_color(t.dim).child(rstText),
                    rstWidths,
                    cellKey,
                    this.cx,
                  ),
                ),
            ),
          ),
      );
  }

  renderAgentRow(t, agentKey, src, colWidths = {}, heavy = []) {
    const label = AGENT_LABELS[agentKey] ?? agentKey;
    const nameWidths = (this.nameWidths ??= new Map());
    const maxNameW = colWidths.name ?? 0;
    const showHeavyIcon = agentKey === "codex" && heavy.length > 0;
    const codexNameW = nameWidths.get("codex") ?? 0;
    return h_flex().id(`limits-agent-${agentKey}`).w_full().min_w(0).h(metric("limits.row")).flex_none().items_center().gap(ROW_COL_GAP)
      .child(
        h_flex().flex_none().justify_start().items_center()
          .when(maxNameW > 0, (el) => el.min_w(maxNameW))
          .when(showHeavyIcon, (el) => el.relative())
          .child(
            trackWidth(
              div().id(`limits-name-${agentKey}`).flex_none().whitespace_nowrap().text_size(fontSize("limits.body")).text_color(src?.error ? t.dim : t.foreground)
                .when(Boolean(src?.error), (el) => el.tooltip(`${label}: ${src.error}`))
                .child(label),
              nameWidths,
              agentKey,
              this.cx,
            ),
          )
          .when(showHeavyIcon, (el) =>
            el.child(
              h_flex().id("limits-codex-heavy-icon")
                .absolute().top(0).bottom(0).left(codexNameW > 0 ? codexNameW + CODEX_WARN_ICON_GAP : 0)
                .items_center()
                .text_size(CODEX_WARN_ICON_SIZE)
                .text_color(t.blocked)
                .tooltip(formatCodexHeavyTooltip(heavy, limitsService.guardInfo))
                .child("⚠"),
            ),
          ),
      )
      .child(
        h_flex().flex_1().min_w(0).gap(ROW_COL_GAP).items_center()
          .child(this.renderWindowCell(t, agentKey, "5h", src, colWidths))
          .child(this.renderWindowCell(t, agentKey, "7d", src, colWidths)),
      );
  }

  renderProvider(t, provider, snapshot) {
    const src = snapshot?.providers?.[provider.id] ?? (provider.type === "closerouter" ? snapshot?.closerouter : null);
    const renderer = PROVIDER_RENDERERS[provider.type];
    return renderer ? renderer(t, provider, src) : null;
  }

  render(cx) {
    this.cx = cx;
    const t = safeTheme(theme());
    const config = limitsService.config;
    const snapshot = limitsService.snapshot();
    const agentsList = this.visibleAgents(config, snapshot);
    const providers = enabledProviders(config);
    const heavy = heavySessionsFromSnapshot(snapshot);
    this.syncHeight(agentsList.length, providers.length, false);

    const activeKeys = new Set();
    const activeNames = new Set(["__header__"]);
    for (const key of agentsList) {
      activeKeys.add(`${key}-5h`);
      activeKeys.add(`${key}-7d`);
      activeNames.add(key);
    }
    const bodySize = fontSize("limits.body");
    const zoom = settings()?.zoom || 1;
    if (this.lastRstFontSize !== bodySize || this.lastRstZoom !== zoom) {
      this.rstWidths?.clear();
      this.lastRstFontSize = bodySize;
      this.lastRstZoom = zoom;
    }
    for (const map of [this.barWidths, this.pctWidths, this.rstWidths]) {
      if (!map) continue;
      for (const k of map.keys()) {
        if (!activeKeys.has(k)) map.delete(k);
      }
    }
    if (this.nameWidths) {
      for (const k of this.nameWidths.keys()) {
        if (!activeNames.has(k)) this.nameWidths.delete(k);
      }
    }
    const nameColW = this.nameWidths?.size ? Math.max(0, ...this.nameWidths.values()) : 0;
    const pctColW = this.pctWidths?.size ? Math.max(0, ...this.pctWidths.values()) : 0;
    const rstColW = this.rstWidths?.size ? Math.max(0, ...this.rstWidths.values()) : 0;
    const cellFixedWithReset = BAR_MIN_W + CELL_BAR_GAP + pctColW + (rstColW > 0 ? CELL_TEXT_GAP + rstColW : 0);
    const requiredWithReset = nameColW + ROW_COL_GAP * 2 + cellFixedWithReset * 2;
    const showReset = this.tableWidth == null || rstColW === 0 || this.tableWidth >= requiredWithReset;
    const colWidths = {
      name: nameColW,
      percent: pctColW,
      reset: rstColW,
      showReset,
    };

    const chevron = icon(
      this.collapsed ? "chevron-right" : "chevron-down",
      `mods/workspace-chrome/${this.collapsed ? "chevron-right" : "chevron-down"}.svg`,
    );

    return v_flex().id("limits-panel").size_full().min_h(0).rounded(radius(10)).overflow_hidden()
      .bg(t.background).border_1().border_color(t.border).text_color(t.foreground)
      .child(
        h_flex().id("limits-toggle").h(metric("limits.header")).flex_none().px(10).gap(6).items_center().cursor_pointer()
          .when(!this.collapsed, (el) => el.border_b(1).border_color(t.border))
          .hover((s) => s.bg(t.hover))
          .on_click((_e, clickCx) => this.toggleCollapse(clickCx))
          .child(svg(chevron).size(13).flex_none().text_color(t.dim))
          .child(div().flex_1().truncate().font_weight(appearance().weights.semibold)
            .when(Boolean(labelFont()), (el) => el.font_family(labelFont()))
            .text_size(fontSize("limits.title")).text_color(t.foreground)
            .child(L("LIMITS", "ЛИМИТЫ"))),
      )
      .when(!this.collapsed, (root) =>
        root.child(
          v_flex().id("limits-body").flex_1().min_h(0).w_full().overflow_y_scrollbar().px(10).py(6).gap(6)
            .when(agentsList.length > 0, (body) =>
              body.child(
                v_flex().id("limits-agents-table").relative().w_full().min_w(0).gap(2)
                  .on_size_change((size, tableCx) => {
                    const curZoom = settings()?.zoom || 1;
                    const nextW = size?.width > 0 ? Math.floor(size.width / curZoom) : 0;
                    if (nextW > 0 && nextW !== this.tableWidth) {
                      this.tableWidth = nextW;
                      (tableCx ?? this.cx)?.notify?.();
                    }
                  })
                  .child(
                    h_flex().w_full().min_w(0).h(20).flex_none().items_center().gap(ROW_COL_GAP).text_size(fontSize("limits.meta")).text_color(t.dim)
                      .child(
                        h_flex().flex_none().justify_start().items_center()
                          .when(colWidths.name > 0, (el) => el.min_w(colWidths.name))
                          .child(
                            trackWidth(
                              div().id("limits-name-header").flex_none().whitespace_nowrap().child(L("Agent", "Агент")),
                              (this.nameWidths ??= new Map()),
                              "__header__",
                              this.cx,
                            ),
                          ),
                      )
                      .child(
                        h_flex().flex_1().min_w(0).gap(ROW_COL_GAP).items_center()
                          .child(div().flex_1().flex_shrink(1).min_w(0).child(L("5H", "5Ч")))
                          .child(div().flex_1().flex_shrink(1).min_w(0).child(L("7D", "7Д"))),
                      ),
                  )
                  .children(
                    agentsList.map((key) => this.renderAgentRow(t, key, snapshot[key], colWidths, key === "codex" ? heavy : [])),
                  )
                  .when(!showReset, (table) =>
                    table.child(
                      v_flex().id("limits-rst-probes").absolute().top(0).left(0).items_start().invisible().opacity(0)
                        .children(
                          agentsList.flatMap((key) =>
                            ["5h", "7d"].map((wKey) => {
                              const cellKey = `${key}-${wKey}`;
                              const { rstText } = resolveWindowState(snapshot[key], wKey);
                              return trackWidth(
                                div().id(`limits-rst-probe-${cellKey}`).flex_none().whitespace_nowrap().text_size(bodySize).child(rstText),
                                (this.rstWidths ??= new Map()),
                                cellKey,
                                this.cx,
                              );
                            }),
                          ),
                        ),
                    ),
                  ),
              ),
            )
            .when(agentsList.length === 0, (body) =>
              body.child(
                div().id("limits-agents-empty").py(4).text_size(fontSize("limits.meta")).text_color(t.dim)
                  .child(snapshot ? L("No enabled agent limits", "Нет включённых лимитов") : L("Loading limits…", "Загрузка лимитов…")),
              ),
            )
            .when(providers.length > 0, (body) =>
              body.child(
                v_flex().id("limits-providers").pt(6).gap(2).border_t(1).border_color(t.border)
                  .children(providers.map((p) => this.renderProvider(t, p, snapshot)).filter(Boolean)),
              ),
            ),
        ),
      );
  }
}
