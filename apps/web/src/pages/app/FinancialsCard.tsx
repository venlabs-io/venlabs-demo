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

interface Props {
  companyId: string;
  companyName: string;
  domain: string | null;
  values: Record<MetricKey, number | null>;
  activity: ActivityItem[];
  founders: Founder[];
}

function formatValue(value: number, unit: string): string {
  if (unit === "%") return `${Number.isInteger(value) ? value : value.toFixed(1)}%`;
  if (unit === "mo") return `${value} mo`;
  if (unit === "$/mo") return `${money(value)}/mo`;
  return money(value);
}

function patchedKeys(activity: ActivityItem[]): Set<string> {
  const keys = new Set<string>();
  for (const a of activity) {
    const fromData = a.data?.patchKeys;
    if (Array.isArray(fromData)) {
      for (const k of fromData) if (typeof k === "string") keys.add(k);
    }
    const output =
      a.data?.output && typeof a.data.output === "object" ? (a.data.output as Record<string, unknown>) : null;
    const detail = typeof output?.detail === "string" ? output.detail : "";
    const patched = detail.startsWith("patched ") ? detail.slice("patched ".length) : "";
    if (patched) for (const k of patched.split(",")) keys.add(k.trim());
    const summaryMatch = a.summary.match(/(?:Researched .+ with Parallel|Enriched [^()]+)\s*\((.+)\)/);
    if (summaryMatch?.[1]) for (const k of summaryMatch[1].split(",")) keys.add(k.trim());
  }
  return keys;
}

function isEnricher(a: ActivityItem): boolean {
  const name = typeof a.data?.agentName === "string" ? a.data.agentName : "";
  return (
    name === "Website Enricher" ||
    a.summary.startsWith("Website Enricher") ||
    a.summary.startsWith("Enriched ") ||
    a.summary.startsWith("Parallel researched ") ||
    /with Parallel/.test(a.summary)
  );
}

function enricherState(activity: ActivityItem[]): "pending" | "ok" | "skipped" | "none" {
  let skipped = false;
  for (const a of activity) {
    if (!isEnricher(a)) continue;
    if (a.type === "agent_run.queued" || a.type === "agent_run.running") return "pending";
    const output =
      a.data?.output && typeof a.data.output === "object" ? (a.data.output as Record<string, unknown>) : null;
    if (
      output?.enriched === true ||
      /Researched .+ with Parallel/.test(a.summary) ||
      /^Enriched /.test(a.summary)
    ) {
      return "ok";
    }
    if (output?.enriched === false || /skipped|Couldn't enrich/i.test(a.summary)) skipped = true;
  }
  return skipped ? "skipped" : "none";
}

function skipReason(activity: ActivityItem[]): string | null {
  for (const a of activity) {
    if (!isEnricher(a)) continue;
    const output =
      a.data?.output && typeof a.data.output === "object" ? (a.data.output as Record<string, unknown>) : null;
    if (typeof output?.detail === "string" && output.detail) {
      if (output.detail.trim() === "no public financials") {
        return "Parallel researched this company and found no public ARR, growth, burn, cash, or runway.";
      }
      if (/financials research failed/i.test(output.detail)) {
        return "Financials research failed — profile fields may still have been filled. Re-run Website Enricher.";
      }
      return output.detail;
    }
    if (/Couldn't enrich|skipped|Parallel researched /i.test(a.summary)) return a.summary;
  }
  return null;
}

function founderAsk(companyName: string, missing: string[], founders: Founder[]): { toName: string; toEmail: string | null; body: string } | null {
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
  activity,
  founders,
}: Props) {
  const qc = useQueryClient();
  const [copied, setCopied] = useState(false);
  const agentsQ = useQuery({
    queryKey: ["agents"],
    queryFn: () => api.get<Array<{ id: string; name: string }>>("/agents"),
  });
  const enricherId = (agentsQ.data ?? []).find((a) => a.name === "Website Enricher")?.id;
  const run = useMutation({
    mutationFn: () => api.post(`/agents/${enricherId}/runs`, { companyId }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["company", companyId] });
      void qc.invalidateQueries({ queryKey: ["activity", companyId] });
    },
  });

  const filled = METRICS.filter((m) => values[m.key] != null);
  const missing = METRICS.filter((m) => values[m.key] == null).map((m) => m.label);
  const sourceKeys = patchedKeys(activity);
  const state = enricherState(activity);
  const pending = state === "pending" || run.isPending;
  const ask = founderAsk(companyName, missing, founders);

  function sourceFor(key: MetricKey): string {
    if (sourceKeys.has(key)) return "Website Enricher";
    return "On file";
  }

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
              ? "Website Enricher is researching public sources…"
              : "Shows public figures Parallel finds and leaves gaps where nothing public turned up. Does not overwrite numbers already on file."}
          </p>
        </div>
        <Button
          type="button"
          size="xs"
          variant={filled.length ? "outline" : "primary"}
          disabled={pending || !enricherId || !domain}
          onClick={() => run.mutate()}
        >
          {pending ? "Enriching…" : filled.length ? "Re-run enricher" : "Run Website Enricher"}
        </Button>
      </header>

      {run.isError && (
        <p className="px-3 py-2 text-[12px] text-red-700">
          {run.error instanceof Error ? run.error.message : "Enricher failed to start."}
        </p>
      )}

      {!domain && (
        <p className="px-3 py-3 text-[13px] leading-5 text-paper-600">
          Add a website on this company. The enricher researches the domain and writes ask, valuation, ARR, growth,
          burn, cash, and runway into this card when public.
        </p>
      )}

      {domain && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] border-collapse text-[12px] leading-4">
            <thead>
              <tr className="border-b border-paper-900/[0.1] bg-paper-50 text-left text-[10px] font-medium text-paper-500">
                <th className="whitespace-nowrap px-2 py-1.5 font-medium">Metric</th>
                <th className="num whitespace-nowrap px-2 py-1.5 text-right font-medium">Value</th>
                <th className="whitespace-nowrap px-2 py-1.5 font-medium">Unit</th>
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
                    <td className="whitespace-nowrap px-2 py-1.5 text-paper-500">{m.unit}</td>
                    <td className="whitespace-nowrap px-2 py-1.5 text-[11px] text-paper-600">
                      {value == null ? "—" : sourceFor(m.key)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {domain && missing.length > 0 && state !== "pending" && (
        <p className="border-t border-paper-900/[0.08] px-3 py-2 text-[12px] leading-4 text-paper-600">
          {state === "skipped"
            ? skipReason(activity) ?? "Enrichment did not fill these rows."
            : state === "ok"
              ? (() => {
                  const detail = skipReason(activity) ?? "";
                  const gap = missing.join(", ").replace(/, ([^,]*)$/, ", and $1");
                  const have = filled.map((m) => m.label).join(", ").replace(/, ([^,]*)$/, ", and $1");
                  if (/financials research failed/i.test(detail)) {
                    return `Website Enricher filled what it could, but the operating-metrics research pass failed. Gaps left: ${gap}.`;
                  }
                  if (filled.length) {
                    return `On file from public sources: ${have}. Still missing ${gap}.`;
                  }
                  return `Website Enricher ran and found no public figures for this card. Gaps: ${gap}.`;
                })()
              : filled.length > 0
                ? `On file: ${filled.map((m) => m.label).join(", ").replace(/, ([^,]*)$/, ", and $1")}. Still missing ${missing.join(", ").replace(/, ([^,]*)$/, ", and $1")}.`
                : `Empty until Website Enricher runs${domain ? ` on ${domain}` : ""}.`}
        </p>
      )}

      {ask && state !== "pending" && missing.length > 0 && (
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
