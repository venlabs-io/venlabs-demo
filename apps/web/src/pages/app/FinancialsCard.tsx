import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../lib/api";
import { Button, money } from "../../components/ui";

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

export interface FinancialsSnapshot {
  summary?: string;
  facts?: FinancialFact[];
  processor?: string;
  researchedAt?: string;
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

function isFinancialsAgent(a: ActivityItem): boolean {
  const name = typeof a.data?.agentName === "string" ? a.data.agentName : "";
  return (
    name === "Financials Enricher" ||
    a.summary.startsWith("Financials Enricher") ||
    a.summary.startsWith("Financials researched")
  );
}

/** Old API builds treat Financials Enricher as a generic custom agent (thesis score). */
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
    // "finished" with no enrichment payload is not success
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
  const filled = METRICS.filter((m) => values[m.key] != null);
  const missing = METRICS.filter((m) => values[m.key] == null).map((m) => m.label);
  const state = financialsState(activity);
  const pending = state === "pending" || run.isPending;
  const ask = founderAsk(companyName, missing, founders);
  const hasResearch = Boolean(snapshot?.researchedAt) || facts.length > 0 || state === "ok";
  const disabledReason = !domain
    ? "Add a website on this company first."
    : agentsReady && !financialsId
      ? "Financials Enricher is still provisioning — refresh in a moment."
      : !agentsReady
        ? "Loading agents…"
        : null;
  const canRun = Boolean(domain && financialsId && !pending);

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
              : "Headline metrics plus every public figure Parallel finds (by period, with sources). Does not overwrite numbers already on file."}
          </p>
        </div>
        <Button
          type="button"
          size="xs"
          variant={hasResearch ? "outline" : "primary"}
          disabled={!canRun}
          title={disabledReason ?? undefined}
          onClick={() => run.mutate()}
        >
          {pending ? "Researching…" : hasResearch ? "Re-run financials" : "Research financials"}
        </Button>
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

      {domain && snapshot?.summary && (
        <p className="border-b border-paper-900/[0.08] px-3 py-2 text-[12px] leading-5 text-paper-700">
          {snapshot.summary}
        </p>
      )}

      {domain && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] border-collapse text-[12px] leading-4">
            <thead>
              <tr className="border-b border-paper-900/[0.1] bg-paper-50 text-left text-[10px] font-medium text-paper-500">
                <th className="whitespace-nowrap px-2 py-1.5 font-medium">Metric</th>
                <th className="num whitespace-nowrap px-2 py-1.5 text-right font-medium">Value</th>
                <th className="whitespace-nowrap px-2 py-1.5 font-medium">Period</th>
                <th className="whitespace-nowrap px-2 py-1.5 font-medium">Source</th>
              </tr>
            </thead>
            <tbody>
              {METRICS.map((m) => {
                const value = values[m.key];
                return (
                  <tr key={m.key} className="border-b border-paper-900/[0.06] align-top">
                    <th className="whitespace-nowrap px-2 py-1.5 text-left font-medium text-paper-900">{m.label}</th>
                    <td className="num whitespace-nowrap px-2 py-1.5 text-right font-medium text-paper-900">
                      {value == null ? "—" : formatValue(value, m.unit)}
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-paper-500">—</td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-[11px] text-paper-600">
                      {value == null ? "—" : "On file"}
                    </td>
                  </tr>
                );
              })}
              {facts.map((fact, i) => {
                const src = fact.sources?.[0];
                return (
                  <tr key={`${fact.key}-${fact.period ?? ""}-${i}`} className="border-b border-paper-900/[0.06] align-top">
                    <th className="px-2 py-1.5 text-left font-medium text-paper-900">
                      {fact.label}
                      {fact.notes ? (
                        <span className="mt-0.5 block text-[10px] font-normal text-paper-500">{fact.notes}</span>
                      ) : null}
                    </th>
                    <td className="num whitespace-nowrap px-2 py-1.5 text-right font-medium text-paper-900">
                      {formatFactValue(fact)}
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-paper-500">
                      {fact.period || fact.asOf || "—"}
                    </td>
                    <td className="px-2 py-1.5 text-[11px] text-paper-600">
                      {src?.url ? (
                        <a
                          href={src.url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-ink underline-offset-2 hover:underline"
                          title={src.excerpt || src.url}
                        >
                          {fact.confidence ? `${fact.confidence} · ` : ""}
                          source
                        </a>
                      ) : (
                        "Financials Enricher"
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {domain && missing.length > 0 && state !== "pending" && (
        <p
          className={`border-t border-paper-900/[0.08] px-3 py-2 text-[12px] leading-4 ${
            state === "stale_api" ? "text-red-700" : "text-paper-600"
          }`}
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
                      return `${have ? `Headline on file: ${have}. ` : ""}${facts.length ? `${facts.length} additional public fact${facts.length === 1 ? "" : "s"} listed. ` : ""}Still missing ${gap}.`;
                    }
                    return `Financials Enricher ran and found no public figures for the headline rows. Gaps: ${gap}.`;
                  })()
                : `Empty until you run Financials Enricher${domain ? ` on ${domain}` : ""}. Automatic Website Enricher only fills company metadata.`}
        </p>
      )}

      {ask && state !== "pending" && state !== "stale_api" && missing.length > 0 && (
        <div className="border-t border-paper-900/[0.08] px-3 py-2.5">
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
    </section>
  );
}
