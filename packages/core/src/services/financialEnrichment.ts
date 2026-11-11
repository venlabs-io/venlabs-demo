import { eq, and } from "drizzle-orm";
import { companies } from "@copyr/db/schema.js";
import type { CoreContext } from "../context.js";
import { logActivity } from "../activity.js";
import { applyPatchBestEffort } from "./enrichment.js";
import {
  attachFinancialBasis,
  researchCompanyFinancials,
  type ParallelFinancialsResearch,
} from "./parallel.js";
import { isFinancialsSparse } from "./marketContext.js";

export type FinancialsSnapshot = ParallelFinancialsResearch & {
  basisStored: boolean;
};

/** Dedicated Financials Enricher — deep Parallel research into snapshot + empty scalars. */
export async function enrichCompanyFinancials(
  ctx: CoreContext,
  workspaceId: string,
  companyId: string,
  opts: { announce?: boolean } = {},
): Promise<{
  enriched: boolean;
  detail?: string;
  domain?: string | null;
  factCount?: number;
  sparse?: boolean;
  metricsFilled?: number;
}> {
  const [company] = await ctx.db
    .select({
      id: companies.id,
      name: companies.name,
      domain: companies.domain,
      askAmount: companies.askAmount,
      valuation: companies.valuation,
      arrUsd: companies.arrUsd,
      yoyGrowthPct: companies.yoyGrowthPct,
      netBurnUsd: companies.netBurnUsd,
      cashUsd: companies.cashUsd,
      runwayMonths: companies.runwayMonths,
    })
    .from(companies)
    .where(and(eq(companies.id, companyId), eq(companies.workspaceId, workspaceId)));
  if (!company) return { enriched: false, detail: "company not found" };
  if (!company.domain) return { enriched: false, detail: "no domain", domain: null };

  const researched = await researchCompanyFinancials({ name: company.name, domain: company.domain });
  if ("error" in researched) {
    return { enriched: false, detail: researched.error, domain: company.domain };
  }

  const research = attachFinancialBasis(researched.research, researched.basis);
  const snapshot: FinancialsSnapshot = { ...research, basisStored: researched.basis != null };

  const metricsPatch: Record<string, unknown> = {};
  if (company.askAmount == null && research.askUsd != null) metricsPatch.askAmount = String(research.askUsd);
  if (company.valuation == null && research.valuationUsd != null) {
    metricsPatch.valuation = String(research.valuationUsd);
  }
  if (company.arrUsd == null && research.arrUsd != null) metricsPatch.arrUsd = String(research.arrUsd);
  if (company.yoyGrowthPct == null && research.yoyGrowthPct != null) {
    metricsPatch.yoyGrowthPct = String(research.yoyGrowthPct);
  }
  if (company.netBurnUsd == null && research.netBurnUsd != null) {
    metricsPatch.netBurnUsd = String(research.netBurnUsd);
  }
  if (company.cashUsd == null && research.cashUsd != null) metricsPatch.cashUsd = String(research.cashUsd);
  if (company.runwayMonths == null && research.runwayMonths != null) {
    metricsPatch.runwayMonths = research.runwayMonths;
  }

  const { wrote, skipped } = await applyPatchBestEffort(ctx, companyId, metricsPatch);

  try {
    await ctx.db
      .update(companies)
      .set({ financialsSnapshot: snapshot as never, updatedAt: new Date() })
      .where(eq(companies.id, companyId));
  } catch (err) {
    // Column missing — still keep scalar writes; surface in detail.
    const msg = err instanceof Error ? err.message : String(err);
    if (research.facts.length === 0 && wrote.length === 0) {
      return {
        enriched: false,
        detail: /financials_snapshot/i.test(msg)
          ? "financials_snapshot column missing — run migrations"
          : msg.slice(0, 200),
        domain: company.domain,
        factCount: 0,
      };
    }
  }

  const factCount = research.facts.length;
  const enriched = factCount > 0 || wrote.length > 0 || Boolean(research.summary);
  const metricsFilled = [
    company.askAmount ?? research.askUsd,
    company.valuation ?? research.valuationUsd,
    company.arrUsd ?? research.arrUsd,
    company.yoyGrowthPct ?? research.yoyGrowthPct,
    company.netBurnUsd ?? research.netBurnUsd,
    company.cashUsd ?? research.cashUsd,
    company.runwayMonths ?? research.runwayMonths,
  ].filter((v) => v != null).length;
  const sparse = isFinancialsSparse({ enriched, factCount, metricsFilled });

  if (!enriched) {
    return {
      enriched: false,
      detail: "no public financials",
      domain: company.domain,
      factCount: 0,
      sparse: true,
      metricsFilled,
    };
  }

  if (opts.announce !== false) {
    await logActivity(ctx, ctx.db, {
      workspaceId,
      entityType: "company",
      entityId: companyId,
      companyId,
      dealId: companyId,
      type: "company.updated",
      summary: `Financials researched for ${company.name} (${factCount} public fact${factCount === 1 ? "" : "s"})`,
      actor: "ai",
      data: {
        domain: company.domain,
        agentName: "Financials Enricher",
        factCount,
        sparse,
        patchKeys: wrote,
        skippedKeys: skipped,
        processor: research.processor,
      },
    });
  }

  const parts = [
    factCount ? `${factCount} facts` : null,
    wrote.length ? `patched ${wrote.join(",")}` : null,
    skipped.length ? `skipped ${skipped.join(",")}` : null,
    sparse ? "sparse" : null,
  ].filter(Boolean);
  return {
    enriched: true,
    detail: parts.join("; ") || "researched",
    domain: company.domain,
    factCount,
    sparse,
    metricsFilled,
  };
}
