import { eq, and } from "drizzle-orm";
import { companies } from "@copyr/db/schema.js";
import type { CoreContext } from "../context.js";
import { logActivity } from "../activity.js";
import {
  researchCompanyMarketContext,
  type MarketContextResearch,
} from "./parallel.js";

export type { MarketContextResearch };

/** Diligence headlines that Financials Enricher tries to fill from public sources. */
const HEADLINE_KEYS = [
  "askUsd",
  "valuationUsd",
  "arrUsd",
  "yoyGrowthPct",
  "netBurnUsd",
  "cashUsd",
  "runwayMonths",
] as const;

/**
 * True when public financials are too thin for a growth-stage card —
 * seed / convertible-note companies usually land here.
 */
export function isFinancialsSparse(input: {
  enriched: boolean;
  factCount: number;
  metricsFilled: number;
}): boolean {
  if (!input.enriched) return true;
  if (input.metricsFilled === 0 && input.factCount < 8) return true;
  if (input.metricsFilled <= 1 && input.factCount < 5) return true;
  return false;
}

export function countFilledHeadlines(row: {
  askUsd?: number | null;
  valuationUsd?: number | null;
  arrUsd?: number | null;
  yoyGrowthPct?: number | null;
  netBurnUsd?: number | null;
  cashUsd?: number | null;
  runwayMonths?: number | null;
}): number {
  let n = 0;
  for (const key of HEADLINE_KEYS) {
    if (row[key] != null) n += 1;
  }
  return n;
}

/** Market Context — comps and stage heuristics when public books are sparse. */
export async function enrichCompanyMarketContext(
  ctx: CoreContext,
  workspaceId: string,
  companyId: string,
  opts: { announce?: boolean } = {},
): Promise<{ enriched: boolean; detail?: string; domain?: string | null; compCount?: number }> {
  const [company] = await ctx.db
    .select({
      id: companies.id,
      name: companies.name,
      domain: companies.domain,
      sector: companies.sector,
      financialsSnapshot: companies.financialsSnapshot,
    })
    .from(companies)
    .where(and(eq(companies.id, companyId), eq(companies.workspaceId, workspaceId)));
  if (!company) return { enriched: false, detail: "company not found" };
  if (!company.domain) return { enriched: false, detail: "no domain", domain: null };

  const researched = await researchCompanyMarketContext({
    name: company.name,
    domain: company.domain,
    sector: company.sector,
  });
  if ("error" in researched) {
    return { enriched: false, detail: researched.error, domain: company.domain };
  }

  const research = researched.research;
  const prev =
    company.financialsSnapshot && typeof company.financialsSnapshot === "object"
      ? (company.financialsSnapshot as Record<string, unknown>)
      : {};

  try {
    await ctx.db
      .update(companies)
      .set({
        financialsSnapshot: { ...prev, marketContext: research } as never,
        updatedAt: new Date(),
      })
      .where(eq(companies.id, companyId));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      enriched: false,
      detail: /financials_snapshot/i.test(msg)
        ? "financials_snapshot column missing — run migrations"
        : msg.slice(0, 200),
      domain: company.domain,
      compCount: 0,
    };
  }

  const compCount = research.comps.length;
  const enriched =
    Boolean(research.summary) ||
    Boolean(research.stageGuess) ||
    research.inferences.length > 0 ||
    compCount > 0 ||
    research.ranges.length > 0;
  if (!enriched) {
    return { enriched: false, detail: "no market context", domain: company.domain, compCount: 0 };
  }

  if (opts.announce !== false) {
    await logActivity(ctx, ctx.db, {
      workspaceId,
      entityType: "company",
      entityId: companyId,
      companyId,
      dealId: companyId,
      type: "company.updated",
      summary: `Market context for ${company.name} (${compCount} comp${compCount === 1 ? "" : "s"})`,
      actor: "ai",
      data: {
        domain: company.domain,
        agentName: "Market Context",
        compCount,
        processor: research.processor,
      },
    });
  }

  return {
    enriched: true,
    detail: [
      research.stageGuess ? `stage ${research.stageGuess.label}` : null,
      compCount ? `${compCount} comps` : null,
      research.inferences.length ? `${research.inferences.length} inferences` : null,
    ]
      .filter(Boolean)
      .join("; ") || "researched",
    domain: company.domain,
    compCount,
  };
}
