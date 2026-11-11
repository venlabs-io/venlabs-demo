import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../lib/api";
import { Button, cx, money } from "../../components/ui";

const METRICS = [
  { key: "askAmount", label: "Ask", unit: "$" },
  { key: "valuation", label: "Valuation", unit: "$" },
  { key: "arrUsd", label: "ARR / revenue", unit: "$" },
  { key: "yoyGrowthPct", label: "YoY growth", unit: "%" },
  { key: "netBurnUsd", label: "Net burn", unit: "$/mo" },
  { key: "cashUsd", label: "Cash", unit: "$" },
  { key: "runwayMonths", label: "Runway", unit: "mo" },
] as const;

type MetricKey = (typeof METRICS)[number]["key"];

interface ActivityItem {
  type: string;
  summary: string;
  data?: Record<string, unknown> | null;
}

interface Founder {
  name: string;
  email: string | null;
  isFounder: boolean;
}

interface FinancialFact {
  key: string;
  label: string;
  value: number | string | null;
  unit?: string;
  period?: string;
  asOf?: string;
  notes?: string;
  confidence?: string | null;
  sources?: Array<{ url: string; excerpt?: string }>;
}

export interface MarketContext {
  summary?: string;
  stageGuess?: { label: string; rationale: string; confidence: string } | null;
  inferences?: Array<{ label: string; value: string; basis: string; kind: string }>;
  comps?: Array<{ name: string; stage: string; raise: string; valuation: string; note: string; url: string }>;
  ranges?: Array<{ metric: string; band: string; basis: string }>;
  processor?: string;
  researchedAt?: string;
}

export interface FinancialsSnapshot {
  summary?: string;
  facts?: FinancialFact[];
  processor?: string;
  researchedAt?: string;
  marketContext?: MarketContext | null;
}

interface Props {
  companyId: string;
  companyName: string;
  domain: string | null;
  values: Record<MetricKey, number | null>;
  snapshot: FinancialsSnapshot | null;
  activity: ActivityItem[];
  founders: Founder[];
}

type FactGroupId =
  | "growth"
  | "profitability"
  | "balance"
  | "cashflow"
  | "capital"
  | "segments"
  | "outlook"
  | "other";

const GROUP_META: Array<{ id: FactGroupId; label: string; match: RegExp }> = [
  { id: "growth", label: "Revenue & growth", match: /\b(revenue|arr|yoy|year[_-]?over|growth|sales)\b/i },
  {
    id: "profitability",
    label: "Profitability",
    match: /\b(ebitda|income|margin|profit|net_income|operating_income|earnings)\b/i,
  },
  { id: "balance", label: "Balance sheet", match: /\b(cash|securities|debt|lease|liabilit|asset|equity_book)\b/i },
  {
    id: "cashflow",
    label: "Cash flow",
    match: /\b(operating_cash|cash_flow|financing|capex|capital_expenditure|pp&e|property_plant)\b/i,
  },
  {
    id: "capital",
    label: "Capital & markets",
    match: /\b(ipo|valuation|market_cap|bond|raise|proceeds|financing_lease_commit|notes)\b/i,
  },
  { id: "segments", label: "Segments", match: /\bsegment\b/i },
  { id: "outlook", label: "Outlook & backlog", match: /\b(backlog|target|guidance|pipeline|commit)\b/i },
];

function formatValue(value: number, unit: string): string {
  if (unit === "%") return `${Number.isInteger(value) ? value : value.toFixed(1)}%`;
  if (unit === "mo") return `${value} mo`;
  if (unit === "$/mo") return `${money(value)}/mo`;
  return money(value);
}

function formatFactValue(fact: FinancialFact): string {
  if (typeof fact.value === "number") {
    const unit = (fact.unit ?? "").toLowerCase();
    if (unit === "percent" || unit === "%") return `${fact.value}%`;
    if (unit === "months" || unit === "mo") return `${fact.value} mo`;
    if (unit === "usd_per_month") return `${money(fact.value)}/mo`;
    if (unit === "usd" || unit === "$" || unit === "") return money(fact.value);
    return String(fact.value);
  }
  return fact.value == null ? "—" : String(fact.value);
}

function periodLabel(fact: FinancialFact): string {
  return (fact.period || fact.asOf || "").trim();
}

function periodSortKey(period: string): number {
  const y = /(\d{4})/.exec(period)?.[1];
  if (!y) return 0;
  let base = Number(y) * 10;
  if (/q1/i.test(period)) base += 1;
  else if (/q2/i.test(period)) base += 2;
  else if (/q3/i.test(period)) base += 3;
  else if (/q4/i.test(period)) base += 4;
  else if (/9m|ytd|year-to-date/i.test(period)) base += 5;
  else base += 6;
  return base;
}

function groupIdFor(fact: FinancialFact): FactGroupId {
  const hay = `${fact.key} ${fact.label}`;
  for (const g of GROUP_META) {
    if (g.match.test(hay)) return g.id;
  }
  return "other";
}

function seriesKey(fact: FinancialFact): string {
  return (fact.key || fact.label).toLowerCase().replace(/\s+/g, "_");
}

type FactSeries = {
  key: string;
  label: string;
  points: FinancialFact[];
};

function buildSeries(facts: FinancialFact[]): { series: FactSeries[]; singles: FinancialFact[] } {
  const byKey = new Map<string, FinancialFact[]>();
  for (const fact of facts) {
    const k = seriesKey(fact);
    const list = byKey.get(k) ?? [];
    list.push(fact);
    byKey.set(k, list);
  }
  const series: FactSeries[] = [];
  const singles: FinancialFact[] = [];
  for (const [key, list] of byKey) {
    const withPeriod = list.filter((f) => periodLabel(f));
    const numeric = withPeriod.filter((f) => typeof f.value === "number");
    if (numeric.length >= 2) {
      series.push({
        key,
        label: list[0]?.label || key,
        points: [...numeric].sort((a, b) => periodSortKey(periodLabel(a)) - periodSortKey(periodLabel(b))),
      });
    } else {
      singles.push(...list);
    }
  }
  series.sort((a, b) => b.points.length - a.points.length || a.label.localeCompare(b.label));
  return { series, singles };
}

function groupSingles(facts: FinancialFact[]): Array<{ id: FactGroupId; label: string; facts: FinancialFact[] }> {
  const buckets = new Map<FactGroupId, FinancialFact[]>();
  for (const fact of facts) {
    const id = groupIdFor(fact);
    const list = buckets.get(id) ?? [];
    list.push(fact);
    buckets.set(id, list);
  }
  const labels = new Map<FactGroupId, string>([
    ...GROUP_META.map((g) => [g.id, g.label] as const),
    ["other", "Other figures"],
  ]);
  const order: FactGroupId[] = [
    "growth",
    "profitability",
    "balance",
    "cashflow",
    "capital",
    "segments",
    "outlook",
    "other",
  ];
  return order
    .filter((id) => (buckets.get(id)?.length ?? 0) > 0)
    .map((id) => ({
      id,
      label: labels.get(id) ?? id,
      facts: (buckets.get(id) ?? []).sort(
        (a, b) => periodSortKey(periodLabel(b)) - periodSortKey(periodLabel(a)) || a.label.localeCompare(b.label),
      ),
    }));
}

type SegmentSlice = { label: string; value: number; fact: FinancialFact };

function segmentMix(facts: FinancialFact[]): { period: string; slices: SegmentSlice[]; total: number } | null {
  const candidates = facts.filter(
    (f) =>
      typeof f.value === "number" &&
      /segment/i.test(`${f.key} ${f.label}`) &&
      /revenue/i.test(`${f.key} ${f.label}`),
  );
  if (candidates.length < 2) return null;
  const byPeriod = new Map<string, FinancialFact[]>();
  for (const f of candidates) {
    const p = periodLabel(f) || "latest";
    const list = byPeriod.get(p) ?? [];
    list.push(f);
    byPeriod.set(p, list);
  }
  let best: FinancialFact[] = [];
  let bestPeriod = "";
  for (const [p, list] of byPeriod) {
    if (list.length > best.length) {
      best = list;
      bestPeriod = p;
    }
  }
  if (best.length < 2) return null;
  const slices = best
    .map((fact) => ({
      label: fact.label.replace(/\s*segment\s*revenue/i, "").replace(/\s*revenue/i, "").trim() || fact.label,
      value: fact.value as number,
      fact,
    }))
    .sort((a, b) => b.value - a.value);
  const total = slices.reduce((s, x) => s + x.value, 0) || 1;
  return { period: bestPeriod, slices, total };
}

function isFinancialsAgent(a: ActivityItem): boolean {
  const name = typeof a.data?.agentName === "string" ? a.data.agentName : "";
  return (
    name === "Financials Enricher" ||
    a.summary.startsWith("Financials Enricher") ||
    a.summary.startsWith("Financials researched")
  );
}

function isStaleApiFinancialsOutput(output: Record<string, unknown> | null): boolean {
  if (!output) return false;
  if (output.enriched === true || typeof output.factCount === "number") return false;
  return (
    typeof output.fitScore === "number" ||
    typeof output.recommendation === "string" ||
    output.screened === true
  );
}

function financialsState(activity: ActivityItem[]): "pending" | "ok" | "skipped" | "stale_api" | "none" {
  let skipped = false;
  let stale = false;
  for (const a of activity) {
    if (!isFinancialsAgent(a)) continue;
    if (a.type === "agent_run.queued" || a.type === "agent_run.running") return "pending";
    const output =
      a.data?.output && typeof a.data.output === "object" ? (a.data.output as Record<string, unknown>) : null;
    if (isStaleApiFinancialsOutput(output)) {
      stale = true;
      continue;
    }
    if (output?.enriched === true || /^Financials (Enricher found|researched)/i.test(a.summary)) {
      return "ok";
    }
    if (output?.enriched === false || /skipped|Couldn't enrich|no public financials/i.test(a.summary)) {
      skipped = true;
    }
    if (a.type === "agent_run.completed" && !output?.enriched && !/^Financials (Enricher found|researched)/i.test(a.summary)) {
      if (a.summary === "Financials Enricher finished" || /Financials Enricher finished/i.test(a.summary)) {
        stale = true;
      }
    }
  }
  if (stale) return "stale_api";
  return skipped ? "skipped" : "none";
}

function skipReason(activity: ActivityItem[]): string | null {
  for (const a of activity) {
    if (!isFinancialsAgent(a)) continue;
    const output =
      a.data?.output && typeof a.data.output === "object" ? (a.data.output as Record<string, unknown>) : null;
    if (isStaleApiFinancialsOutput(output) || /Financials Enricher finished/i.test(a.summary)) {
      return "API is still on an old build — it scored the company instead of researching financials. Manual Deploy copyr-api on Render, wait for /health to show gitSha, then re-run.";
    }
    if (typeof output?.detail === "string" && output.detail) {
      if (output.detail.trim() === "no public financials") {
        return "Parallel researched this company and found no public financial figures.";
      }
      return output.detail;
    }
    if (/Couldn't enrich|skipped|Parallel researched |no public/i.test(a.summary)) return a.summary;
  }
  return null;
}

function founderAsk(
  companyName: string,
  missing: string[],
  founders: Founder[],
): { toName: string; toEmail: string | null; body: string } | null {
  if (!missing.length) return null;
  const founder = founders.find((f) => f.isFounder) ?? founders[0];
  if (!founder) return null;
  const list = missing.join(", ").replace(/, ([^,]*)$/, ", and $1");
  return {
    toName: founder.name,
    toEmail: founder.email,
    body: `Hi ${founder.name.split(" ")[0] ?? founder.name} —\n\nCould you send the latest ${list} for ${companyName}? We don't have those on file yet.\n\nThanks`,
  };
}

function SourceLink({ fact }: { fact: FinancialFact }) {
  const src = fact.sources?.[0];
  if (!src?.url) return <span className="text-paper-400">—</span>;
  return (
    <a
      href={src.url}
      target="_blank"
      rel="noreferrer"
      className="text-paper-600 underline-offset-2 hover:text-paper-900 hover:underline"
      title={src.excerpt || src.url}
    >
      {fact.confidence ?? "src"}
    </a>
  );
}

/** Monochrome line chart — ink on paper; hover a point to read period + value. */
function LineChart({
  values,
  labels,
  displayValues,
  height = 56,
}: {
  values: number[];
  labels: string[];
  displayValues: string[];
  height?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const w = 280;
  const h = height;
  const padX = 6;
  const padY = 6;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => {
    const x = padX + (i / Math.max(values.length - 1, 1)) * (w - padX * 2);
    const y = h - padY - ((v - min) / span) * (h - padY * 2);
    return [x, y] as const;
  });
  const line = pts.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const midY = padY + (h - padY * 2) / 2;
  const active = hover != null ? hover : pts.length - 1;
  const tipX = pts[active]?.[0] ?? w / 2;
  const tipLeft = Math.min(Math.max((tipX / w) * 100, 14), 86);

  function indexFromClientX(svg: SVGSVGElement, clientX: number) {
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    const x = ((clientX - rect.left) / rect.width) * w;
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const d = Math.abs(pts[i]![0] - x);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    return best;
  }

  return (
    <div className="relative min-w-0">
      <div
        className={cx(
          "pointer-events-none absolute -top-0.5 z-10 -translate-x-1/2 rounded border border-paper-900/15 bg-white px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-paper-900 shadow-sm transition-opacity",
          hover != null ? "opacity-100" : "opacity-0",
        )}
        style={{ left: `${tipLeft}%` }}
        aria-hidden={hover == null}
      >
        <span className="text-paper-500">{labels[active] || "—"}</span>
        <span className="mx-1 text-paper-300">·</span>
        <span className="font-semibold">{displayValues[active]}</span>
      </div>
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="h-14 w-full cursor-crosshair text-paper-900"
        role="img"
        aria-label={labels
          .map((lab, i) => `${lab}: ${displayValues[i]}`)
          .join("; ")}
        onMouseMove={(e) => setHover(indexFromClientX(e.currentTarget, e.clientX))}
        onMouseLeave={() => setHover(null)}
      >
        <line x1={padX} y1={midY} x2={w - padX} y2={midY} stroke="currentColor" strokeOpacity="0.08" strokeWidth="1" />
        <path d={line} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
        {hover != null && pts[hover] && (
          <line
            x1={pts[hover][0]}
            y1={padY}
            x2={pts[hover][0]}
            y2={h - padY}
            stroke="currentColor"
            strokeOpacity="0.18"
            strokeWidth="1"
          />
        )}
        {pts.map(([x, y], i) => {
          const on = hover === i || (hover == null && i === pts.length - 1);
          return (
            <g key={i}>
              {/* Generous hit target so hover isn't pixel-perfect */}
              <circle cx={x} cy={y} r={10} fill="transparent" />
              <circle
                cx={x}
                cy={y}
                r={on ? 3 : i === pts.length - 1 ? 2.25 : 1.25}
                fill="currentColor"
                className={on && hover != null ? "opacity-100" : undefined}
              />
            </g>
          );
        })}
      </svg>
      <div className="flex justify-between gap-1 font-mono text-[9px] tabular-nums text-paper-500">
        {labels.map((lab, i) => (
          <span
            key={`${lab}-${i}`}
            className={cx("min-w-0 flex-1 truncate text-center", hover === i && "font-semibold text-paper-800")}
          >
            {lab}
          </span>
        ))}
      </div>
    </div>
  );
}

function SeriesPanel({ series }: { series: FactSeries }) {
  const nums = series.points.map((p) => (typeof p.value === "number" ? p.value : 0));
  const first = series.points[0]!;
  const latest = series.points[series.points.length - 1]!;
  const delta =
    typeof latest.value === "number" && typeof first.value === "number" && first.value !== 0
      ? ((latest.value - first.value) / Math.abs(first.value)) * 100
      : null;

  return (
    <div className="min-w-0">
      <div className="mb-3 flex items-baseline justify-between gap-2">
        <p className="truncate text-[12px] text-paper-600">{series.label}</p>
        <p className="num shrink-0 text-[13px] font-semibold text-paper-900">
          {formatFactValue(latest)}
          {delta != null && (
            <span className="ml-1.5 font-mono text-[10px] font-normal text-paper-500">
              {delta >= 0 ? "+" : ""}
              {delta.toFixed(0)}%
            </span>
          )}
        </p>
      </div>
      <LineChart
        values={nums}
        labels={series.points.map((p) => periodLabel(p) || "—")}
        displayValues={series.points.map((p) => formatFactValue(p))}
      />
    </div>
  );
}

function FactRow({ fact }: { fact: FinancialFact }) {
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-baseline gap-x-3 gap-y-0.5 py-1 text-[12px]">
      <span className="min-w-0 truncate text-paper-800">{fact.label}</span>
      <span className="num text-right font-medium text-paper-900">{formatFactValue(fact)}</span>
      <span className="w-14 truncate text-right font-mono text-[10px] text-paper-500">{periodLabel(fact) || "—"}</span>
      {(fact.notes || fact.sources?.[0]?.url) && (
        <p className="col-span-3 truncate text-[10px] text-paper-500">
          {fact.notes ? `${fact.notes} · ` : ""}
          <SourceLink fact={fact} />
        </p>
      )}
    </li>
  );
}

function SegmentBars({ mix }: { mix: { period: string; slices: SegmentSlice[]; total: number } }) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between">
        <p className="text-[11px] text-paper-500">Segment revenue</p>
        <p className="font-mono text-[10px] text-paper-400">{mix.period}</p>
      </div>
      <ul className="space-y-1.5">
        {mix.slices.map((s) => {
          const pct = (s.value / mix.total) * 100;
          return (
            <li key={s.label}>
              <div className="mb-0.5 flex items-baseline justify-between gap-2 text-[11px]">
                <span className="truncate text-paper-700">{s.label}</span>
                <span className="num shrink-0 text-paper-900">
                  {money(s.value)}
                  <span className="ml-1 font-mono text-[10px] text-paper-400">{pct.toFixed(0)}%</span>
                </span>
              </div>
              <div className="h-px bg-paper-200">
                <div className="h-px bg-paper-900" style={{ width: `${pct}%` }} />
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export default function FinancialsCard({
  companyId,
  companyName,
  domain,
  values,
  snapshot,
  activity,
  founders,
}: Props) {
  const qc = useQueryClient();
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const agentsQ = useQuery({
    queryKey: ["agents"],
    queryFn: () => api.get<Array<{ id: string; name: string }>>("/agents"),
  });
  const financialsId = (agentsQ.data ?? []).find((a) => a.name === "Financials Enricher")?.id;
  const agentsReady = agentsQ.isSuccess;
  const run = useMutation({
    mutationFn: () => {
      if (!financialsId) throw new Error("Financials Enricher is not available in this workspace yet.");
      return api.post(`/agents/${financialsId}/runs`, { companyId });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["company", companyId] });
      void qc.invalidateQueries({ queryKey: ["activity", companyId] });
    },
  });

  const facts = Array.isArray(snapshot?.facts) ? snapshot!.facts! : [];
  const market = snapshot?.marketContext ?? null;
  const { series, singles } = useMemo(() => buildSeries(facts), [facts]);
  const groups = useMemo(() => groupSingles(singles), [singles]);
  const previewSeries = series.slice(0, 2);
  const mix = useMemo(() => segmentMix(facts), [facts]);
  const filled = METRICS.filter((m) => values[m.key] != null);
  const missing = METRICS.filter((m) => values[m.key] == null).map((m) => m.label);
  const state = financialsState(activity);
  const marketPending = activity.some((a) => {
    if (a.type !== "agent_run.queued" && a.type !== "agent_run.running") return false;
    const name = typeof a.data?.agentName === "string" ? a.data.agentName : "";
    return name === "Market Context" || a.summary.startsWith("Market Context");
  });
  const pending = state === "pending" || run.isPending || marketPending;
  const ask = founderAsk(companyName, missing, founders);
  const hasResearch = Boolean(snapshot?.researchedAt) || facts.length > 0 || state === "ok";
  const hasMarket =
    Boolean(market?.summary) ||
    Boolean(market?.stageGuess) ||
    (market?.comps?.length ?? 0) > 0 ||
    (market?.inferences?.length ?? 0) > 0 ||
    (market?.ranges?.length ?? 0) > 0;
  const disabledReason = !domain
    ? "Add a website on this company first."
    : agentsReady && !financialsId
      ? "Financials Enricher is still provisioning — refresh in a moment."
      : !agentsReady
        ? "Loading agents…"
        : null;
  const canRun = Boolean(domain && financialsId && !pending);
  const summary = snapshot?.summary?.trim() ?? "";
  const summaryLead = summary.split(/(?<=\.)\s+/)[0] ?? summary;
  const hasDetail = Boolean(summary || facts.length || series.length || mix || hasMarket);

  async function copyAsk() {
    if (!ask) return;
    const text = ask.toEmail ? `To: ${ask.toName} <${ask.toEmail}>\n\n${ask.body}` : ask.body;
    await navigator.clipboard.writeText(text);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  }

  return (
    <section className="panel mt-4 overflow-hidden" aria-labelledby="financials-heading">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-paper-900/[0.09] px-3 py-2">
        <div className="min-w-0">
          <h2 id="financials-heading" className="text-[13px] font-semibold text-paper-900">
            Financials
          </h2>
          <p className="text-[11px] text-paper-500">
            {pending
              ? "Financials Enricher is running a deeper Parallel research pass (often a few minutes)…"
              : "On-file headlines and public research. Expand for the full trail."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {hasDetail && (
            <Button type="button" size="xs" variant="ghost" onClick={() => setExpanded((v) => !v)}>
              {expanded ? "Collapse" : "Expand"}
            </Button>
          )}
          <Button
            type="button"
            size="xs"
            variant={hasResearch ? "outline" : "primary"}
            disabled={!canRun}
            title={disabledReason ?? undefined}
            onClick={() => run.mutate()}
          >
            {pending ? "Researching…" : hasResearch ? "Re-run" : "Research"}
          </Button>
        </div>
      </header>

      {disabledReason && !pending && (
        <p className="px-3 py-2 text-[12px] text-paper-600">{disabledReason}</p>
      )}

      {run.isError && (
        <p className="px-3 py-2 text-[12px] text-red-700">
          {run.error instanceof Error ? run.error.message : "Financials Enricher failed to start."}
        </p>
      )}

      {!domain && (
        <p className="px-3 py-3 text-[13px] leading-5 text-paper-600">
          Add a website on this company. Financials Enricher researches public filings, news, and decks for this card.
        </p>
      )}

      {domain && (
        <>
          {/* Always-visible: headline metrics */}
          <div className="grid grid-cols-2 gap-x-4 gap-y-2 border-b border-paper-900/[0.08] px-3 py-2.5 sm:grid-cols-4 lg:grid-cols-7">
            {METRICS.map((m) => {
              const value = values[m.key];
              return (
                <div key={m.key} className="min-w-0">
                  <p className="text-[10px] text-paper-400">{m.label}</p>
                  <p className={cx("num mt-0.5 truncate text-[13px] font-semibold", value == null ? "text-paper-300" : "text-paper-900")}>
                    {value == null ? "—" : formatValue(value, m.unit)}
                  </p>
                </div>
              );
            })}
          </div>

          {/* Always-visible: condensed brief + primary charts */}
          {(summary || previewSeries.length > 0 || mix) && (
            <div className="border-b border-paper-900/[0.08] px-3 py-2.5">
              {summary && (
                <p className="text-[12px] leading-5 text-paper-700">{expanded ? summary : summaryLead}</p>
              )}

              {(previewSeries.length > 0 || mix) && (
                <div
                  className={cx(
                    "grid gap-4",
                    summary && "mt-3",
                    previewSeries.length && mix ? "lg:grid-cols-[1.4fr_1fr]" : "grid-cols-1",
                  )}
                >
                  {previewSeries.length > 0 && (
                    <div className={cx("grid gap-3", previewSeries.length > 1 && "sm:grid-cols-2")}>
                      {previewSeries.map((s) => (
                        <SeriesPanel key={s.key} series={s} />
                      ))}
                    </div>
                  )}
                  {mix && <SegmentBars mix={mix} />}
                </div>
              )}
            </div>
          )}

          {/* Expanded: full research trail — flat sections, no nested toggles */}
          {expanded && facts.length > 0 && (
            <div className="border-b border-paper-900/[0.08] px-3 py-2">
              {series.length > 0 && (
                <div className="mb-3">
                  <p className="mb-2 font-mono text-[10px] uppercase tracking-wide text-paper-400">
                    Series · {series.length}
                  </p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {series.map((s) => (
                      <div key={s.key} className="border-t border-paper-900/[0.06] pt-2">
                        <SeriesPanel series={s} />
                        <ul className="mt-1 border-t border-paper-900/[0.04]">
                          {s.points.map((p, i) => (
                            <FactRow key={`${s.key}-${periodLabel(p)}-${i}`} fact={p} />
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {groups.map((g) => (
                <div key={g.id} className="mb-3 last:mb-0">
                  <p className="mb-1 font-mono text-[10px] uppercase tracking-wide text-paper-400">
                    {g.label} · {g.facts.length}
                  </p>
                  <ul className="border-t border-paper-900/[0.06]">
                    {g.facts.map((fact, i) => (
                      <FactRow key={`${fact.key}-${periodLabel(fact)}-${i}`} fact={fact} />
                    ))}
                  </ul>
                </div>
              ))}

              <div className="mt-2 flex justify-end border-t border-paper-900/[0.06] pt-2">
                <Button type="button" size="xs" variant="ghost" onClick={() => setExpanded(false)}>
                  Collapse
                </Button>
              </div>
            </div>
          )}

          {!expanded && hasDetail && facts.length > 0 && (
            <button
              type="button"
              className="flex w-full items-center justify-between border-b border-paper-900/[0.08] px-3 py-2 text-left text-[12px] text-paper-600 hover:bg-paper-50 hover:text-paper-900"
              onClick={() => setExpanded(true)}
            >
              <span>
                Show all {facts.length} figures
                {series.length ? ` · ${series.length} series` : ""}
                {groups.length ? ` · ${groups.length} categories` : ""}
              </span>
              <span className="font-mono text-[11px] text-paper-400">Expand ▾</span>
            </button>
          )}

          {missing.length > 0 && state !== "pending" && (
            <p
              className={cx(
                "border-b border-paper-900/[0.08] px-3 py-2 text-[12px] leading-4",
                state === "stale_api" ? "text-red-700" : "text-paper-600",
              )}
            >
              {state === "stale_api"
                ? skipReason(activity)
                : state === "skipped"
                  ? skipReason(activity) ?? "Financials research did not fill headline metrics."
                  : hasResearch
                    ? (() => {
                        const gap = missing.join(", ").replace(/, ([^,]*)$/, ", and $1");
                        const have = filled.map((m) => m.label).join(", ").replace(/, ([^,]*)$/, ", and $1");
                        if (filled.length || facts.length) {
                          return `${have ? `On file: ${have}. ` : ""}${facts.length ? `${facts.length} public figures. ` : ""}Still need ${gap}.`;
                        }
                        return `No public figures for headline rows. Gaps: ${gap}.`;
                      })()
                    : `Empty until you run Financials Enricher${domain ? ` on ${domain}` : ""}.`}
            </p>
          )}

          {marketPending && !hasMarket && (
            <p className="animate-status-in border-b border-paper-900/[0.08] px-3 py-2 text-[12px] text-paper-600">
              <span className="mr-1.5 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500 align-middle" />
              Public books look thin — Market Context is pulling comps and stage bands…
            </p>
          )}

          {hasMarket && market && (
            <div className="animate-status-in border-b border-paper-900/[0.08] px-3 py-2.5">
              <div className="mb-1.5 flex flex-wrap items-baseline gap-2">
                <p className="text-[12px] font-semibold text-paper-900">Market context</p>
                <span className="rounded border border-paper-900/15 bg-paper-50 px-1.5 py-px font-mono text-[9px] uppercase tracking-wide text-paper-500">
                  Not company-reported
                </span>
                {market.stageGuess?.label && (
                  <span className="text-[11px] text-paper-600">
                    Stage guess · {market.stageGuess.label}
                    {market.stageGuess.confidence ? (
                      <span className="text-paper-400"> · {market.stageGuess.confidence}</span>
                    ) : null}
                  </span>
                )}
              </div>
              {market.summary && (
                <p className="text-[12px] leading-5 text-paper-700">{market.summary}</p>
              )}
              {market.stageGuess?.rationale && (
                <p className="mt-1 text-[11px] leading-4 text-paper-500">{market.stageGuess.rationale}</p>
              )}
              {(market.ranges?.length ?? 0) > 0 && (
                <ul className="mt-2 space-y-1 border-t border-paper-900/[0.06] pt-2">
                  {market.ranges!.map((r, i) => (
                    <li key={`${r.metric}-${i}`} className="flex items-baseline justify-between gap-3 text-[12px]">
                      <span className="text-paper-600">{r.metric}</span>
                      <span className="num text-right text-paper-900">{r.band}</span>
                    </li>
                  ))}
                </ul>
              )}
              {(market.inferences?.length ?? 0) > 0 && (
                <ul className="mt-2 space-y-1.5 border-t border-paper-900/[0.06] pt-2">
                  {market.inferences!.map((inf, i) => (
                    <li key={`${inf.label}-${i}`} className="text-[12px]">
                      <div className="flex flex-wrap items-baseline gap-1.5">
                        <span className="font-medium text-paper-800">{inf.label}</span>
                        <span className="num text-paper-900">{inf.value}</span>
                        <span className="rounded border border-amber-500/25 bg-amber-50 px-1 py-px font-mono text-[9px] uppercase tracking-wide text-amber-800">
                          {inf.kind === "comp_band" ? "comp band" : inf.kind}
                        </span>
                      </div>
                      {inf.basis && <p className="mt-0.5 text-[10px] text-paper-500">{inf.basis}</p>}
                    </li>
                  ))}
                </ul>
              )}
              {(market.comps?.length ?? 0) > 0 && (
                <div className="mt-2 border-t border-paper-900/[0.06] pt-2">
                  <p className="mb-1 font-mono text-[10px] uppercase tracking-wide text-paper-400">
                    Comps · {market.comps!.length}
                  </p>
                  <ul className="space-y-1.5">
                    {market.comps!.map((c, i) => (
                      <li key={`${c.name}-${i}`} className="text-[12px]">
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          {c.url ? (
                            <a
                              href={c.url}
                              target="_blank"
                              rel="noreferrer"
                              className="font-medium text-paper-900 underline-offset-2 hover:underline"
                            >
                              {c.name}
                            </a>
                          ) : (
                            <span className="font-medium text-paper-900">{c.name}</span>
                          )}
                          {c.stage && <span className="text-paper-500">{c.stage}</span>}
                          {c.raise && <span className="num text-paper-800">{c.raise}</span>}
                          {c.valuation && <span className="num text-paper-800">{c.valuation}</span>}
                        </div>
                        {c.note && <p className="text-[10px] text-paper-500">{c.note}</p>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {ask && state !== "pending" && state !== "stale_api" && missing.length > 0 && (
            <div className="px-3 py-2.5">
              <p className="whitespace-pre-wrap text-[12px] leading-[17px] text-paper-800">{ask.body}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button type="button" size="xs" variant="primary" onClick={() => void copyAsk()}>
                  {copied ? "Copied" : "Copy founder ask"}
                </Button>
                {ask.toEmail && (
                  <a
                    href={`mailto:${ask.toEmail}?subject=${encodeURIComponent(`${companyName} financials`)}&body=${encodeURIComponent(ask.body)}`}
                    className="inline-flex h-6 items-center rounded-md border border-paper-900/[0.14] px-2 text-[11px] font-medium text-paper-800 hover:bg-paper-100"
                  >
                    Open in mail
                  </a>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
