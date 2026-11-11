/**
 * Parallel Task API (https://docs.parallel.ai) — web research for company enrichment.
 * The key stays in PARALLEL_API_KEY and is never written into the repo.
 */

const PARALLEL_API = "https://api.parallel.ai/v1/tasks/runs";

export interface ParallelFounder {
  name: string;
  title: string;
}

/** Facts the company page actually shows. */
export interface ParallelCompanyProfile {
  description: string;
  sector: string;
  location: string;
  foundedYear: number | null;
  employeeCount: number | null;
  latestRound: string;
  askUsd: number | null;
  valuationUsd: number | null;
  arrUsd: number | null;
  yoyGrowthPct: number | null;
  netBurnUsd: number | null;
  cashUsd: number | null;
  runwayMonths: number | null;
  linkedinUrl: string;
  founders: ParallelFounder[];
}

/** Core is reliable up to ~10 output fields. Profile and financials are separate runs. */
const PROFILE_OUTPUT_SCHEMA = {
  type: "json",
  json_schema: {
    type: "object",
    additionalProperties: false,
    required: [
      "description",
      "sector",
      "location",
      "founded_year",
      "employee_count",
      "latest_round",
      "ask_usd",
      "valuation_usd",
      "linkedin_url",
      "founders",
    ],
    properties: {
      description: {
        type: "string",
        description: "What the company does, in 2-3 sentences, from public sources. Empty string if unknown.",
      },
      sector: {
        type: "string",
        description: "Short industry label, such as Climate, Dev Tools, or Healthcare. Empty string if unknown.",
      },
      location: {
        type: "string",
        description: "Headquarters as City, Region. Empty string if unknown.",
      },
      founded_year: {
        type: ["integer", "null"],
        description: "Four-digit founding year, or null if unknown.",
      },
      employee_count: {
        type: ["integer", "null"],
        description: "Approximate current employee count as an integer, or null if unknown.",
      },
      latest_round: {
        type: "string",
        description:
          "Latest known round in plain language, such as Seed or $2.3B Series D. Empty string if unknown. Do not guess.",
      },
      ask_usd: {
        type: ["integer", "null"],
        description:
          "Amount they are raising now, in USD, only when a current fundraise is stated. Null if unknown. Do not reuse a past round size.",
      },
      valuation_usd: {
        type: ["integer", "null"],
        description: "Last known valuation in USD, or null if unknown.",
      },
      linkedin_url: {
        type: "string",
        description: "Company LinkedIn URL, or empty string if unknown.",
      },
      founders: {
        type: "array",
        description: "Founders or co-founders named in public sources. Empty array if unknown.",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["name", "title"],
          properties: {
            name: { type: "string", description: "Full name" },
            title: { type: "string", description: "Role, such as CEO, or empty string." },
          },
        },
      },
    },
  },
};

const FINANCIALS_OUTPUT_SCHEMA = {
  type: "json",
  json_schema: {
    type: "object",
    additionalProperties: false,
    required: ["arr_usd", "yoy_growth_pct", "net_burn_usd", "cash_usd", "runway_months"],
    properties: {
      arr_usd: {
        type: ["integer", "null"],
        description:
          "Best public annual revenue figure as an integer USD amount (4200000, not 4.2). Prefer ARR for SaaS; otherwise use publicly stated annual revenue / run-rate (e.g. Starlink revenue). Search the company site, news, interviews, fundraising coverage, and company databases. Null only if no public figure exists. Do not guess.",
      },
      yoy_growth_pct: {
        type: ["number", "null"],
        description:
          "Year-over-year revenue growth as a percent (180 for 180%). Search the same public sources. Null if unknown. Do not convert from a multiple.",
      },
      net_burn_usd: {
        type: ["integer", "null"],
        description:
          "Net burn in USD per month as an integer (250000, not 0.25). Search public sources. Null if unknown. Do not guess.",
      },
      cash_usd: {
        type: ["integer", "null"],
        description: "Cash on hand in USD as an integer. Search public sources. Null if unknown.",
      },
      runway_months: {
        type: ["integer", "null"],
        description: "Runway in months. Search public sources. Null if unknown.",
      },
    },
  },
};

const INPUT_SCHEMA = {
  type: "json",
  json_schema: {
    type: "object",
    required: ["company_name", "company_website"],
    properties: {
      company_name: { type: "string", description: "The company to research" },
      company_website: { type: "string", description: "The company website or domain" },
    },
  },
};

export function parallelApiKey(): string | null {
  const key = process.env.PARALLEL_API_KEY?.trim();
  return key ? key : null;
}

export function parseParallelProfile(content: unknown): ParallelCompanyProfile | null {
  const row = unwrapJsonObject(content);
  if (!row) return null;
  const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  const year = intInRange(row.founded_year, 1800, 2100);
  const employees = intInRange(row.employee_count, 1, 5_000_000);
  const profile: ParallelCompanyProfile = {
    description: text(row.description).slice(0, 2000),
    sector: text(row.sector).slice(0, 80),
    location: text(row.location).slice(0, 120),
    foundedYear: year,
    employeeCount: employees,
    latestRound: text(row.latest_round).slice(0, 160),
    askUsd: parseUsd(row.ask_usd),
    valuationUsd: parseUsd(row.valuation_usd),
    arrUsd: parseUsd(row.arr_usd),
    yoyGrowthPct: numInRange(stripPercent(row.yoy_growth_pct), 0, 5_000),
    netBurnUsd: parseUsd(row.net_burn_usd),
    cashUsd: parseUsd(row.cash_usd),
    runwayMonths: intInRange(row.runway_months, 1, 240),
    linkedinUrl: cleanHttpUrl(row.linkedin_url),
    founders: parseFounders(row.founders),
  };
  const hasFact =
    profile.description ||
    profile.sector ||
    profile.location ||
    profile.latestRound ||
    profile.linkedinUrl ||
    profile.foundedYear != null ||
    profile.employeeCount != null ||
    profile.askUsd != null ||
    profile.valuationUsd != null ||
    profile.arrUsd != null ||
    profile.yoyGrowthPct != null ||
    profile.netBurnUsd != null ||
    profile.cashUsd != null ||
    profile.runwayMonths != null ||
    profile.founders.length > 0;
  if (!hasFact) return null;
  return profile;
}

function cleanHttpUrl(value: unknown): string {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return "";
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    return url.toString().slice(0, 300);
  } catch {
    return "";
  }
}

function parseFounders(value: unknown): ParallelFounder[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const founders: ParallelFounder[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const name = typeof row.name === "string" ? row.name.trim().slice(0, 120) : "";
    if (name.length < 2) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const title = typeof row.title === "string" ? row.title.trim().slice(0, 80) : "";
    founders.push({ name, title });
    if (founders.length >= 8) break;
  }
  return founders;
}

function intInRange(value: unknown, min: number, max: number): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  if (!Number.isInteger(n) || n < min || n > max) return null;
  return n;
}

function numInRange(value: unknown, min: number, max: number): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return n;
}

function stripPercent(value: unknown): unknown {
  if (typeof value === "string" && value.trim().endsWith("%")) return value.trim().slice(0, -1);
  return value;
}

/** Fits companies money columns numeric(20, 2) and JS safe integers. */
export const MAX_NUMERIC_USD = 99_999_999_999_999;

/**
 * Integer USD. Accepts 4200000, "4200000", "$4.2M", "4.2 million".
 * Drops unitless 4.2 so millions are not stored as $4.
 */
export function parseUsd(value: unknown, min = 1, max = MAX_NUMERIC_USD): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    if (!Number.isInteger(value) && Math.abs(value) < 1000) return null;
    const n = Math.round(value);
    if (n < min || n > max) return null;
    return n;
  }
  if (typeof value !== "string") return null;
  let s = value
    .trim()
    .toLowerCase()
    .replace(/,/g, "")
    .replace(/\$/g, "")
    .replace(/\busd\b/g, "")
    .replace(/\bmillions?\b/g, "m")
    .replace(/\bbillions?\b/g, "b")
    .replace(/\bthousands?\b/g, "k")
    .replace(/\bmm\b/g, "m")
    .replace(/\s+/g, "");
  const m = s.match(/^(-?\d+(?:\.\d+)?)(k|m|mm|b)?$/);
  if (!m) return null;
  const raw = Number(m[1]);
  if (!Number.isFinite(raw)) return null;
  const unit = m[2];
  const mul = unit === "k" ? 1e3 : unit === "m" || unit === "mm" ? 1e6 : unit === "b" ? 1e9 : 1;
  if (!unit && !Number.isInteger(raw) && Math.abs(raw) < 1000) return null;
  const n = Math.round(raw * mul);
  if (n < min || n > max) return null;
  return n;
}

/** Financials-only parse — keeps all-null results so we know Parallel answered, not failed. */
export function parseParallelFinancials(content: unknown): {
  arrUsd: number | null;
  yoyGrowthPct: number | null;
  netBurnUsd: number | null;
  cashUsd: number | null;
  runwayMonths: number | null;
} | null {
  const row = unwrapJsonObject(content);
  if (!row) return null;
  return {
    arrUsd: parseUsd(row.arr_usd),
    yoyGrowthPct: numInRange(stripPercent(row.yoy_growth_pct), 0, 5_000),
    netBurnUsd: parseUsd(row.net_burn_usd),
    cashUsd: parseUsd(row.cash_usd),
    runwayMonths: intInRange(row.runway_months, 1, 240),
  };
}

function unwrapJsonObject(content: unknown): Record<string, unknown> | null {
  let cur: unknown = content;
  if (typeof cur === "string") {
    try {
      cur = JSON.parse(cur) as unknown;
    } catch {
      return null;
    }
  }
  if (!cur || typeof cur !== "object") return null;
  const obj = cur as Record<string, unknown>;
  if (obj.content != null && typeof obj.content === "object") {
    return obj.content as Record<string, unknown>;
  }
  if (typeof obj.content === "string") {
    try {
      const inner = JSON.parse(obj.content) as unknown;
      if (inner && typeof inner === "object") return inner as Record<string, unknown>;
    } catch {
      /* fall through */
    }
  }
  return obj;
}

export type CompanyResearch = {
  profile: ParallelCompanyProfile;
  /** Financials Parallel pass outcome — never pretend a failed pass was “no public figures”. */
  financials: { status: "ok" | "empty" | "error"; error?: string };
};

export async function researchCompany(
  input: { name: string; domain: string },
): Promise<CompanyResearch | { error: string }> {
  const apiKey = parallelApiKey();
  if (!apiKey) return { error: "PARALLEL_API_KEY is not set" };

  const processor = process.env.PARALLEL_PROCESSOR?.trim() || "core";
  const payload = { company_name: input.name, company_website: input.domain };
  const [profileResult, financialsResult] = await Promise.all([
    runParallelTask(apiKey, processor, payload, PROFILE_OUTPUT_SCHEMA),
    runParallelTask(apiKey, processor, payload, FINANCIALS_OUTPUT_SCHEMA),
  ]);
  if ("error" in profileResult && "error" in financialsResult) {
    return { error: profileResult.error };
  }

  const profile = "content" in profileResult ? parseParallelProfile(profileResult.content) : null;

  let financialsStatus: CompanyResearch["financials"] = { status: "empty" };
  let financials: ReturnType<typeof parseParallelFinancials> = null;
  if ("error" in financialsResult) {
    financialsStatus = { status: "error", error: financialsResult.error };
  } else {
    financials = parseParallelFinancials(financialsResult.content);
    if (!financials) {
      financialsStatus = { status: "error", error: "Parallel financials response was unreadable" };
    } else {
      const any =
        financials.arrUsd != null ||
        financials.yoyGrowthPct != null ||
        financials.netBurnUsd != null ||
        financials.cashUsd != null ||
        financials.runwayMonths != null;
      financialsStatus = { status: any ? "ok" : "empty" };
    }
  }

  if (!profile && !financials) return { error: "Parallel returned no company profile" };
  const merged: ParallelCompanyProfile = {
    description: profile?.description ?? "",
    sector: profile?.sector ?? "",
    location: profile?.location ?? "",
    foundedYear: profile?.foundedYear ?? null,
    employeeCount: profile?.employeeCount ?? null,
    latestRound: profile?.latestRound ?? "",
    askUsd: profile?.askUsd ?? null,
    valuationUsd: profile?.valuationUsd ?? null,
    arrUsd: financials?.arrUsd ?? profile?.arrUsd ?? null,
    yoyGrowthPct: financials?.yoyGrowthPct ?? profile?.yoyGrowthPct ?? null,
    netBurnUsd: financials?.netBurnUsd ?? profile?.netBurnUsd ?? null,
    cashUsd: financials?.cashUsd ?? profile?.cashUsd ?? null,
    runwayMonths: financials?.runwayMonths ?? profile?.runwayMonths ?? null,
    linkedinUrl: profile?.linkedinUrl ?? "",
    founders: profile?.founders ?? [],
  };
  return { profile: merged, financials: financialsStatus };
}

async function runParallelTask(
  apiKey: string,
  processor: string,
  payload: { company_name: string; company_website: string },
  outputSchema: unknown,
): Promise<{ content: unknown } | { error: string }> {
  let runId: string;
  try {
    const created = await parallelFetch(apiKey, PARALLEL_API, {
      method: "POST",
      body: JSON.stringify({
        processor,
        input: payload,
        task_spec: { input_schema: INPUT_SCHEMA, output_schema: outputSchema },
      }),
    });
    const id = created.run_id;
    if (typeof id !== "string" || !id) return { error: "Parallel did not return a run id" };
    runId = id;
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Parallel request failed" };
  }

  // A 408 here means the run is still going, not that research failed.
  const deadline = Date.now() + 3 * 60_000;
  while (Date.now() < deadline) {
    try {
      const result = await parallelFetch(apiKey, `${PARALLEL_API}/${runId}/result?timeout=45`, {
        method: "GET",
        timeoutMs: 55_000,
      });
      const output = result.output;
      const content =
        output && typeof output === "object" && "content" in output
          ? (output as { content?: unknown }).content
          : output;
      return { content };
    } catch (err) {
      if (err instanceof ParallelStillActive) {
        await sleep(2_000);
        continue;
      }
      return { error: err instanceof Error ? err.message : "Parallel result failed" };
    }
  }
  return { error: "Parallel is still researching" };
}

/** Parallel nests the useful line under error.message. The body itself is not a message. */
export function readParallelError(body: Record<string, unknown>, fallback: string): string {
  const nested = body.error;
  if (nested && typeof nested === "object" && typeof (nested as { message?: unknown }).message === "string") {
    return (nested as { message: string }).message.trim();
  }
  if (typeof body.message === "string" && body.message.trim()) return body.message.trim();
  return fallback.trim().slice(0, 180);
}

export function parallelRunStillActive(status: number, message: string): boolean {
  return status === 408 || /still active/i.test(message);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class ParallelStillActive extends Error {
  constructor() {
    super("Parallel is still researching");
  }
}

async function parallelFetch(
  apiKey: string,
  url: string,
  init: { method: string; body?: string; timeoutMs?: number },
): Promise<Record<string, unknown>> {
  const res = await fetch(url, {
    method: init.method,
    headers: {
      "x-api-key": apiKey,
      Accept: "application/json",
      "User-Agent": "VentureLabs/1.0",
      "content-type": "application/json",
    },
    body: init.body,
    signal: AbortSignal.timeout(init.timeoutMs ?? 20_000),
  });
  const text = await res.text();
  let body: Record<string, unknown> = {};
  try {
    body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    body = {};
  }
  if (!res.ok) {
    const message = readParallelError(body, text);
    if (parallelRunStillActive(res.status, message)) throw new ParallelStillActive();
    throw new Error(`Parallel ${res.status}${message ? `: ${message}` : ""}`);
  }
  return body;
}
