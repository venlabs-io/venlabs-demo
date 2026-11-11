import { eq, and, getTableColumns } from "drizzle-orm";
import { companies, contacts, customFields, fieldValues } from "@copyr/db/schema.js";
import type { CoreContext, Session } from "../context.js";
import { logActivity } from "../activity.js";
import { parseRoundLabel } from "../roundLabel.js";
import { isPlaceholderCopy } from "../screenMaterial.js";
import { researchCompany, type ParallelCompanyProfile } from "./parallel.js";
import { jsKeysForSqlColumn, missingColumnName, omitSqlColumn } from "../bestEffortSql.js";

type CompanyRow = typeof companies.$inferSelect;

/** Research the company with Parallel and fill empty profile fields. */
export async function enrichCompanyFromDomain(
  ctx: CoreContext,
  workspaceId: string,
  companyId: string,
  opts: { announce?: boolean } = {},
): Promise<{ enriched: boolean; detail?: string; domain?: string | null }> {
  const company = await loadCompanyBestEffort(ctx, workspaceId, companyId);
  if (!company) return { enriched: false, detail: "company not found" };
  if (!company.domain) return { enriched: false, detail: "no domain", domain: null };

  const researched = await researchCompany({ name: company.name, domain: company.domain });
  if ("error" in researched) return { enriched: false, detail: researched.error, domain: company.domain };
  const profile = researched.profile;
  const financialsStatus = researched.financials;

  const desc = profile.description;
  const textBlob = [
    desc,
    profile.sector && `Sector: ${profile.sector}`,
    profile.location && `Location: ${profile.location}`,
    `Domain: ${company.domain}`,
  ]
    .filter(Boolean)
    .join("\n\n");
  if (!textBlob.trim()) return { enriched: false, detail: "no content", domain: company.domain };

  let inferredSector: string | null = null;
  let inferredFields: Record<string, unknown> = {};
  try {
    const specs = await ctx.db
      .select()
      .from(customFields)
      .where(and(eq(customFields.workspaceId, workspaceId), eq(customFields.aiExtractable, true)));
    const fieldSpecs = specs
      .filter((s) => s.target === "company")
      .map((s) => ({ key: s.key, label: s.label, type: s.type, options: s.options }));
    if (fieldSpecs.length) {
      const out = await ctx.ai.extractDeck(textBlob, fieldSpecs as never);
      inferredSector = out.company.sector ?? null;
      inferredFields = out.fields ?? {};
    }
  } catch {
    // best-effort
  }

  const profilePatch: Record<string, unknown> = {};
  const metricsPatch: Record<string, unknown> = {};
  const descriptionMissing = !company.description || isPlaceholderCopy(company.description);
  if (descriptionMissing && desc) profilePatch.description = desc.slice(0, 1000);
  const sector = profile.sector || inferredSector;
  if (!company.sector && sector) profilePatch.sector = sector;
  if (!company.location && profile.location) profilePatch.location = profile.location;
  if (company.foundedYear == null && profile.foundedYear != null) profilePatch.foundedYear = profile.foundedYear;
  if (company.employeeCount == null && profile.employeeCount != null) {
    profilePatch.employeeCount = profile.employeeCount;
  }
  if (!company.linkedinUrl && profile.linkedinUrl) profilePatch.linkedinUrl = profile.linkedinUrl;
  if (!company.roundStage && !company.roundLabel && profile.latestRound) {
    profilePatch.roundLabel = profile.latestRound;
    const parsed = parseRoundLabel(profile.latestRound);
    if (parsed.roundStage) profilePatch.roundStage = parsed.roundStage;
  }
  if (company.askAmount == null && profile.askUsd != null) profilePatch.askAmount = String(profile.askUsd);
  if (company.valuation == null && profile.valuationUsd != null) {
    profilePatch.valuation = String(profile.valuationUsd);
  }
  if (company.arrUsd == null && profile.arrUsd != null) metricsPatch.arrUsd = String(profile.arrUsd);
  if (company.yoyGrowthPct == null && profile.yoyGrowthPct != null) {
    metricsPatch.yoyGrowthPct = String(profile.yoyGrowthPct);
  }
  if (company.netBurnUsd == null && profile.netBurnUsd != null) {
    metricsPatch.netBurnUsd = String(profile.netBurnUsd);
  }
  if (company.cashUsd == null && profile.cashUsd != null) metricsPatch.cashUsd = String(profile.cashUsd);
  if (company.runwayMonths == null && profile.runwayMonths != null) {
    metricsPatch.runwayMonths = profile.runwayMonths;
  }

  const foundersAdded = await fillFounders(ctx, workspaceId, companyId, profile);

  const patch: Record<string, unknown> = { ...profilePatch, ...metricsPatch };
  const { wrote, skipped } = await applyPatchBestEffort(ctx, companyId, patch);
  let updated = wrote.length > 0;

  if (Object.keys(inferredFields).length) {
    const { setFieldValues } = await import("./fields.js");
    const session: Session = { workspaceId, actor: { userId: null, source: "agent" } };
    // Only set missing field values — avoid clobbering human input
    const existing = await ctx.db
      .select({ fieldId: fieldValues.fieldId })
      .from(fieldValues)
      .where(and(eq(fieldValues.workspaceId, workspaceId), eq(fieldValues.entityType, "company"), eq(fieldValues.entityId, companyId)));
    const existingIds = new Set(existing.map((r) => r.fieldId));
    // map key -> fieldId for inferred
    const specs = await ctx.db.select().from(customFields).where(eq(customFields.workspaceId, workspaceId));
    const keyToId = new Map(specs.map((s) => [s.key, s.id]));
    const toSet: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(inferredFields)) {
      if (v === null || v === undefined || String(v).trim() === "") continue;
      const fid = keyToId.get(k);
      if (!fid || existingIds.has(fid)) continue;
      toSet[k] = v;
    }
    if (Object.keys(toSet).length) {
      try {
        await setFieldValues(ctx, ctx.db as never, session, "company", companyId, toSet as never, { confidence: 0.65 });
        updated = true;
      } catch {
        // non-fatal
      }
    }
  }

  if (foundersAdded) updated = true;

  const metricKeys = ["arrUsd", "yoyGrowthPct", "netBurnUsd", "cashUsd", "runwayMonths"] as const;
  const wroteMetrics = wrote.filter((k) => (metricKeys as readonly string[]).includes(k));
  const skippedMetrics = skipped.filter((k) => (metricKeys as readonly string[]).includes(k));

  if (!updated) {
    if (financialsStatus.status === "error") {
      return {
        enriched: false,
        detail: `financials research failed: ${financialsStatus.error ?? "unknown"}`,
        domain: company.domain,
      };
    }
    const financialsEmpty =
      company.arrUsd == null &&
      company.yoyGrowthPct == null &&
      company.netBurnUsd == null &&
      company.cashUsd == null &&
      company.runwayMonths == null;
    return {
      enriched: false,
      detail: financialsEmpty ? "no public financials" : "nothing to fill",
      domain: company.domain,
    };
  }

  if (opts.announce !== false) await logActivity(ctx, ctx.db, {
    workspaceId,
    entityType: "company",
    entityId: companyId,
    companyId,
    dealId: companyId,
    type: "company.updated",
    summary: `Researched ${company.name} with Parallel`,
    actor: "ai",
    data: {
      domain: company.domain,
      patchKeys: wrote,
      skippedKeys: skipped,
      financialsStatus: financialsStatus.status,
      financialsError: financialsStatus.error ?? null,
      inferredFields: Object.keys(inferredFields),
      foundersAdded,
    },
  });

  const wroteList = [...wrote, foundersAdded ? "founders" : ""].filter(Boolean);
  let detail = `patched ${wroteList.join(",")}`;
  if (wroteMetrics.length === 0 && financialsStatus.status === "error") {
    detail += `; financials research failed: ${financialsStatus.error ?? "unknown"}`;
  } else if (wroteMetrics.length === 0 && financialsStatus.status === "empty") {
    detail += "; no public financials";
  } else if (skippedMetrics.length) {
    detail += `; skipped ${skippedMetrics.join(",")}`;
  }
  return { enriched: true, detail, domain: company.domain };
}

/** Add founders Parallel found, without duplicating people already on the company. */
async function fillFounders(
  ctx: CoreContext,
  workspaceId: string,
  companyId: string,
  profile: ParallelCompanyProfile,
): Promise<number> {
  if (!profile.founders.length) return 0;
  try {
    const existing = await ctx.db
      .select({ name: contacts.name })
      .from(contacts)
      .where(and(eq(contacts.workspaceId, workspaceId), eq(contacts.companyId, companyId)));
    const have = new Set(existing.map((row) => row.name.trim().toLowerCase()));
    let added = 0;
    for (const founder of profile.founders) {
      const key = founder.name.toLowerCase();
      if (have.has(key)) continue;
      have.add(key);
      try {
        await ctx.db.insert(contacts).values({
          workspaceId,
          companyId,
          name: founder.name,
          title: founder.title || null,
          isFounder: true,
        });
        added += 1;
      } catch {
        // one founder row must not fail the enricher
      }
    }
    return added;
  } catch {
    return 0;
  }
}

async function loadCompanyBestEffort(
  ctx: CoreContext,
  workspaceId: string,
  companyId: string,
): Promise<Partial<CompanyRow> & Pick<CompanyRow, "id" | "name" | "workspaceId"> | null> {
  let cols = getTableColumns(companies);
  for (let i = 0; i < 24; i++) {
    try {
      const [row] = await ctx.db
        .select(cols)
        .from(companies)
        .where(and(eq(companies.id, companyId), eq(companies.workspaceId, workspaceId)));
      return (row ?? null) as Partial<CompanyRow> & Pick<CompanyRow, "id" | "name" | "workspaceId"> | null;
    } catch (err) {
      const missing = missingColumnName(err);
      if (!missing || Object.keys(cols).length <= 4) throw err;
      cols = omitSqlColumn(cols, missing);
    }
  }
  return null;
}

/** Write what the live schema will take. Missing columns / overflow skip that field only. Never throws. */
async function applyPatchBestEffort(
  ctx: CoreContext,
  companyId: string,
  patch: Record<string, unknown>,
): Promise<{ wrote: string[]; skipped: string[] }> {
  const skipped: string[] = [];
  let pending = { ...patch };
  for (let i = 0; i < 24 && Object.keys(pending).length; i++) {
    try {
      await ctx.db
        .update(companies)
        .set({ ...pending, updatedAt: new Date() } as never)
        .where(eq(companies.id, companyId));
      return { wrote: Object.keys(pending), skipped };
    } catch (err) {
      const missing = missingColumnName(err);
      if (missing) {
        const keys = jsKeysForSqlColumn(missing).filter((key) => key in pending);
        if (keys.length) {
          for (const key of keys) {
            skipped.push(key);
            delete pending[key];
          }
          continue;
        }
      }
      // Unknown batch failure — fall through to one field at a time.
      break;
    }
  }

  const wrote: string[] = [];
  for (const [key, value] of Object.entries(pending)) {
    try {
      await ctx.db
        .update(companies)
        .set({ [key]: value, updatedAt: new Date() } as never)
        .where(eq(companies.id, companyId));
      wrote.push(key);
    } catch {
      skipped.push(key);
    }
  }
  return { wrote, skipped };
}
