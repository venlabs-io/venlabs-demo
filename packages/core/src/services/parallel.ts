/**
 * Parallel Task API (https://docs.parallel.ai) — web research for company enrichment.
 * The key stays in PARALLEL_API_KEY and is never written into the repo.
 */

const PARALLEL_API = "https://api.parallel.ai/v1/tasks/runs";

export interface ParallelFounder {
  name: string;
  title: string;
}

/** Metadata the automatic Website Enricher fills (core processor). */
export interface ParallelCompanyProfile {
  description: string;
  sector: string;
  location: string;
  foundedYear: number | null;
  employeeCount: number | null;
  latestRound: string;
  linkedinUrl: string;
  founders: ParallelFounder[];
}

/** One public financial fact from the dedicated Financials Enricher (pro+). */
export interface ParallelFinancialFact {
  key: string;
  label: string;
  value: number | string | null;
  unit: string;
  period: string;
  asOf: string;
  notes: string;
  confidence: string | null;
  sources: Array<{ url: string; excerpt: string }>;
}

export interface ParallelFinancialsResearch {
  summary: string;
  facts: ParallelFinancialFact[];
  askUsd: number | null;
  valuationUsd: number | null;
  arrUsd: number | null;
  yoyGrowthPct: number | null;
  netBurnUsd: number | null;
  cashUsd: number | null;
  runwayMonths: number | null;
  processor: string;
  researchedAt: string;
}

/** Market Context agent — comps / stage heuristics. Never company-reported books. */
export interface MarketContextInference {
  label: string;
  value: string;
  basis: string;
  kind: "inferred" | "comp_band" | "calculated";
}

export interface MarketContextComp {
  name: string;
  stage: string;
  raise: string;
  valuation: string;
  note: string;
  url: string;
}

export interface MarketContextResearch {
  summary: string;
  stageGuess: { label: string; rationale: string; confidence: "low" | "medium" | "high" } | null;
  inferences: MarketContextInference[];
  comps: MarketContextComp[];
  ranges: Array<{ metric: string; band: string; basis: string }>;
  processor: string;
  researchedAt: string;
}

/** Core (~10 fields): company metadata only. Money deep-dive is a separate agent. */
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

/** Pro: flexible facts + convenience scalars. Citations come back on Parallel basis. */
const FINANCIALS_DEEP_OUTPUT_SCHEMA = {
  type: "json",
  json_schema: {
    type: "object",
    additionalProperties: false,
    required: [
      "summary",
      "facts",
      "ask_usd",
      "valuation_usd",
      "arr_usd",
      "yoy_growth_pct",
      "net_burn_usd",
      "cash_usd",
      "runway_months",
    ],
    properties: {
      summary: {
        type: "string",
        description:
          "2-4 sentences on the company's public financial posture: revenue scale, growth, capitalization, and what is unknown.",
      },
      facts: {
        type: "array",
        description:
          "Every material public financial figure you can find: revenue by year, ARR, gross margin, EBITDA, net income, cash, burn, runway, raise sizes, valuations, backlog, bookings, etc. Include multiple years when available. Empty array only if nothing public exists. Do not guess.",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["key", "label", "value_usd", "value_text", "unit", "period", "as_of", "notes"],
          properties: {
            key: {
              type: "string",
              description: "Stable snake_case id such as revenue, arr, cash, valuation, series_b_raise.",
            },
            label: { type: "string", description: "Human label, e.g. Revenue or Cash on hand." },
            value_usd: {
              type: ["integer", "null"],
              description: "Numeric USD amount when the fact is money; otherwise null.",
            },
            value_text: {
              type: "string",
              description: "Non-money value (e.g. 18% margin) or empty string when value_usd is set.",
            },
            unit: {
              type: "string",
              description: "usd, usd_per_month, percent, months, or multiple.",
            },
            period: {
              type: "string",
              description: "FY2024, 2023, TTM, Q2 2025, or empty if not time-bound.",
            },
            as_of: {
              type: "string",
              description: "ISO date or month the figure refers to, or empty.",
            },
            notes: {
              type: "string",
              description: "Caveat in one short sentence, or empty.",
            },
          },
        },
      },
      ask_usd: {
        type: ["integer", "null"],
        description: "Current raise ask in USD, or null.",
      },
      valuation_usd: {
        type: ["integer", "null"],
        description: "Last known valuation in USD, or null.",
      },
      arr_usd: {
        type: ["integer", "null"],
        description:
          "Best public ARR or annual revenue / run-rate in USD. Null if unknown.",
      },
      yoy_growth_pct: {
        type: ["number", "null"],
        description: "YoY revenue growth percent, or null.",
      },
      net_burn_usd: {
        type: ["integer", "null"],
        description: "Net burn USD per month, or null.",
      },
      cash_usd: {
        type: ["integer", "null"],
        description: "Cash on hand USD, or null.",
      },
      runway_months: {
        type: ["integer", "null"],
        description: "Runway in months, or null.",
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

/** Automatic Website Enricher — core processor, metadata only. */
export async function researchCompanyProfile(
  input: { name: string; domain: string },
): Promise<{ profile: ParallelCompanyProfile } | { error: string }> {
  const apiKey = parallelApiKey();
  if (!apiKey) return { error: "PARALLEL_API_KEY is not set" };
  const processor = process.env.PARALLEL_PROCESSOR?.trim() || "core";
  const result = await runParallelTask(
    apiKey,
    processor,
    { company_name: input.name, company_website: input.domain },
    PROFILE_OUTPUT_SCHEMA,
    3 * 60_000,
  );
  if ("error" in result) return { error: result.error };
  const profile = parseParallelProfile(result.content);
  if (!profile) return { error: "Parallel returned no company profile" };
  return { profile };
}

/** Financials card button — pro (or PARALLEL_FINANCIALS_PROCESSOR), flexible facts + scalars. */
export async function researchCompanyFinancials(
  input: { name: string; domain: string },
): Promise<{ research: ParallelFinancialsResearch; basis: unknown } | { error: string }> {
  const apiKey = parallelApiKey();
  if (!apiKey) return { error: "PARALLEL_API_KEY is not set" };
  const processor = process.env.PARALLEL_FINANCIALS_PROCESSOR?.trim() || "pro";
  const result = await runParallelTask(
    apiKey,
    processor,
    { company_name: input.name, company_website: input.domain },
    FINANCIALS_DEEP_OUTPUT_SCHEMA,
    12 * 60_000,
  );
  if ("error" in result) return { error: result.error };
  const research = parseParallelFinancialsDeep(result.content, processor);
  if (!research) return { error: "Parallel financials response was unreadable" };
  return { research, basis: result.basis ?? null };
}

const MARKET_CONTEXT_OUTPUT_SCHEMA = {
  type: "json",
  json_schema: {
    type: "object",
    additionalProperties: false,
    required: ["summary", "stage_guess", "inferences", "comps", "ranges"],
    properties: {
      summary: {
        type: "string",
        description:
          "2-3 sentences of market/stage context for diligence. Never invent this company's private metrics.",
      },
      stage_guess: {
        type: ["object", "null"],
        additionalProperties: false,
        required: ["label", "rationale", "confidence"],
        properties: {
          label: {
            type: "string",
            description: "e.g. Pre-seed / seed, convertible note, Series A.",
          },
          rationale: { type: "string", description: "Why this stage guess, citing public signals." },
          confidence: { type: "string", enum: ["low", "medium", "high"] },
        },
      },
      inferences: {
        type: "array",
        description:
          "Labeled inferences or sector bands — each must say it is not this company's reported figure.",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["label", "value", "basis", "kind"],
          properties: {
            label: { type: "string" },
            value: { type: "string" },
            basis: { type: "string", description: "Why this is reasonable (stage, sector, public comps)." },
            kind: { type: "string", enum: ["inferred", "comp_band", "calculated"] },
          },
        },
      },
      comps: {
        type: "array",
        description: "3-6 named peer / comparable companies with public raise or stage context.",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["name", "stage", "raise", "valuation", "note", "url"],
          properties: {
            name: { type: "string" },
            stage: { type: "string" },
            raise: { type: "string", description: "Public raise size or empty." },
            valuation: { type: "string", description: "Public valuation or empty." },
            note: { type: "string" },
            url: { type: "string" },
          },
        },
      },
      ranges: {
        type: "array",
        description: "Sector/stage bands for ask, valuation, ARR when useful.",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["metric", "band", "basis"],
          properties: {
            metric: { type: "string", description: "Ask, Valuation, ARR, etc." },
            band: { type: "string", description: "e.g. $1–3M seed ask (sector typical)." },
            basis: { type: "string" },
          },
        },
      },
    },
  },
};

/** Market Context agent — core processor, comps + stage heuristics (not company books). */
export async function researchCompanyMarketContext(
  input: { name: string; domain: string; sector?: string | null },
): Promise<{ research: MarketContextResearch } | { error: string }> {
  const apiKey = parallelApiKey();
  if (!apiKey) return { error: "PARALLEL_API_KEY is not set" };
  const processor =
    process.env.PARALLEL_MARKET_CONTEXT_PROCESSOR?.trim() ||
    process.env.PARALLEL_PROCESSOR?.trim() ||
    "core";
  // Fold sector into the name so Parallel still sees it with the fixed input schema.
  const companyName = input.sector?.trim()
    ? `${input.name} (${input.sector.trim()} sector)`
    : input.name;
  const result = await runParallelTask(
    apiKey,
    processor,
    { company_name: companyName, company_website: input.domain },
    MARKET_CONTEXT_OUTPUT_SCHEMA,
    4 * 60_000,
  );
  if ("error" in result) return { error: result.error };
  const research = parseMarketContext(result.content, processor);
  if (!research) return { error: "Parallel market context response was unreadable" };
  return { research };
}

export function parseMarketContext(content: unknown, processor: string): MarketContextResearch | null {
  const row = unwrapJsonObject(content);
  if (!row) return null;
  const summary = typeof row.summary === "string" ? row.summary.trim() : "";
  const stageRaw = row.stage_guess && typeof row.stage_guess === "object" ? (row.stage_guess as Record<string, unknown>) : null;
  const confRaw = typeof stageRaw?.confidence === "string" ? stageRaw.confidence.toLowerCase() : "";
  const confidence =
    confRaw === "high" || confRaw === "medium" || confRaw === "low" ? (confRaw as "low" | "medium" | "high") : "low";
  const stageGuess =
    stageRaw && typeof stageRaw.label === "string" && stageRaw.label.trim()
      ? {
          label: String(stageRaw.label).trim().slice(0, 80),
          rationale: typeof stageRaw.rationale === "string" ? stageRaw.rationale.trim().slice(0, 400) : "",
          confidence,
        }
      : null;

  const inferences: MarketContextInference[] = [];
  if (Array.isArray(row.inferences)) {
    for (const item of row.inferences) {
      if (!item || typeof item !== "object") continue;
      const o = item as Record<string, unknown>;
      const label = typeof o.label === "string" ? o.label.trim() : "";
      const value = typeof o.value === "string" ? o.value.trim() : "";
      if (!label || !value) continue;
      const kindRaw = typeof o.kind === "string" ? o.kind : "inferred";
      const kind =
        kindRaw === "comp_band" || kindRaw === "calculated" || kindRaw === "inferred"
          ? kindRaw
          : "inferred";
      inferences.push({
        label: label.slice(0, 80),
        value: value.slice(0, 160),
        basis: typeof o.basis === "string" ? o.basis.trim().slice(0, 300) : "",
        kind,
      });
      if (inferences.length >= 8) break;
    }
  }

  const comps: MarketContextComp[] = [];
  if (Array.isArray(row.comps)) {
    for (const item of row.comps) {
      if (!item || typeof item !== "object") continue;
      const o = item as Record<string, unknown>;
      const name = typeof o.name === "string" ? o.name.trim() : "";
      if (!name) continue;
      comps.push({
        name: name.slice(0, 80),
        stage: typeof o.stage === "string" ? o.stage.trim().slice(0, 60) : "",
        raise: typeof o.raise === "string" ? o.raise.trim().slice(0, 60) : "",
        valuation: typeof o.valuation === "string" ? o.valuation.trim().slice(0, 60) : "",
        note: typeof o.note === "string" ? o.note.trim().slice(0, 240) : "",
        url: typeof o.url === "string" ? o.url.trim().slice(0, 500) : "",
      });
      if (comps.length >= 6) break;
    }
  }

  const ranges: MarketContextResearch["ranges"] = [];
  if (Array.isArray(row.ranges)) {
    for (const item of row.ranges) {
      if (!item || typeof item !== "object") continue;
      const o = item as Record<string, unknown>;
      const metric = typeof o.metric === "string" ? o.metric.trim() : "";
      const band = typeof o.band === "string" ? o.band.trim() : "";
      if (!metric || !band) continue;
      ranges.push({
        metric: metric.slice(0, 40),
        band: band.slice(0, 120),
        basis: typeof o.basis === "string" ? o.basis.trim().slice(0, 240) : "",
      });
      if (ranges.length >= 6) break;
    }
  }

  if (!summary && !stageGuess && !inferences.length && !comps.length && !ranges.length) return null;
  return {
    summary: summary.slice(0, 800),
    stageGuess,
    inferences,
    comps,
    ranges,
    processor,
    researchedAt: new Date().toISOString(),
  };
}

/** @deprecated use researchCompanyProfile — kept for any stray imports */
export async function researchCompany(
  input: { name: string; domain: string },
): Promise<{ profile: ParallelCompanyProfile; financials: { status: "ok" | "empty" | "error"; error?: string } } | { error: string }> {
  const out = await researchCompanyProfile(input);
  if ("error" in out) return out;
  return { profile: out.profile, financials: { status: "empty" } };
}

export function parseParallelFinancialsDeep(
  content: unknown,
  processor: string,
): ParallelFinancialsResearch | null {
  const row = unwrapJsonObject(content);
  if (!row) return null;
  const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  const factsRaw = Array.isArray(row.facts) ? row.facts : [];
  const facts: ParallelFinancialFact[] = [];
  for (const item of factsRaw) {
    if (!item || typeof item !== "object") continue;
    const f = item as Record<string, unknown>;
    const key = text(f.key).slice(0, 80).toLowerCase().replace(/\s+/g, "_");
    if (!key) continue;
    const valueUsd = parseUsd(f.value_usd);
    const valueText = text(f.value_text).slice(0, 120);
    const value: number | string | null = valueUsd ?? (valueText || null);
    if (value == null) continue;
    facts.push({
      key,
      label: text(f.label).slice(0, 120) || key,
      value,
      unit: text(f.unit).slice(0, 40) || (valueUsd != null ? "usd" : ""),
      period: text(f.period).slice(0, 40),
      asOf: text(f.as_of).slice(0, 40),
      notes: text(f.notes).slice(0, 240),
      confidence: null,
      sources: [],
    });
    if (facts.length >= 40) break;
  }
  return {
    summary: text(row.summary).slice(0, 2000),
    facts,
    askUsd: parseUsd(row.ask_usd),
    valuationUsd: parseUsd(row.valuation_usd),
    arrUsd: parseUsd(row.arr_usd),
    yoyGrowthPct: numInRange(stripPercent(row.yoy_growth_pct), 0, 5_000),
    netBurnUsd: parseUsd(row.net_burn_usd),
    cashUsd: parseUsd(row.cash_usd),
    runwayMonths: intInRange(row.runway_months, 1, 240),
    processor,
    researchedAt: new Date().toISOString(),
  };
}

/** Attach Parallel FieldBasis citations onto facts by key / field path. */
export function attachFinancialBasis(
  research: ParallelFinancialsResearch,
  basis: unknown,
): ParallelFinancialsResearch {
  if (!Array.isArray(basis)) return research;
  const byField = new Map<string, { confidence: string | null; sources: Array<{ url: string; excerpt: string }> }>();
  for (const entry of basis) {
    if (!entry || typeof entry !== "object") continue;
    const row = entry as Record<string, unknown>;
    const field = typeof row.field === "string" ? row.field : "";
    if (!field) continue;
    const confidence = typeof row.confidence === "string" ? row.confidence : null;
    const sources: Array<{ url: string; excerpt: string }> = [];
    if (Array.isArray(row.citations)) {
      for (const c of row.citations) {
        if (!c || typeof c !== "object") continue;
        const cite = c as Record<string, unknown>;
        const url = typeof cite.url === "string" ? cite.url.trim().slice(0, 500) : "";
        if (!url) continue;
        const excerpts = Array.isArray(cite.excerpts)
          ? cite.excerpts.filter((e): e is string => typeof e === "string")
          : [];
        sources.push({ url, excerpt: (excerpts[0] ?? "").slice(0, 400) });
        if (sources.length >= 4) break;
      }
    }
    byField.set(field, { confidence, sources });
  }
  const facts = research.facts.map((fact, i) => {
    const hit =
      byField.get(`facts.${i}`) ||
      byField.get(fact.key) ||
      byField.get(`facts`);
    if (!hit) return fact;
    return {
      ...fact,
      confidence: hit.confidence,
      sources: hit.sources.length ? hit.sources : fact.sources,
    };
  });
  return { ...research, facts };
}

async function runParallelTask(
  apiKey: string,
  processor: string,
  payload: { company_name: string; company_website: string },
  outputSchema: unknown,
  deadlineMs: number,
): Promise<{ content: unknown; basis?: unknown } | { error: string }> {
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
  const deadline = Date.now() + deadlineMs;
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
      const basis =
        output && typeof output === "object" && "basis" in output
          ? (output as { basis?: unknown }).basis
          : undefined;
      return { content, basis };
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
