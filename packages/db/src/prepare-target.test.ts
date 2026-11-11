import { describe, it, expect } from "vitest";
import {
  isCopyrDealsTable,
  shouldPreserveNonCopyrDeals,
  renameDealsIdent,
  COMPANY_OPERATING_METRICS_SQL,
} from "./prepare-target.js";
import { getTableColumns } from "drizzle-orm";
import { companies } from "./schema.js";

describe("scaffold deals detection", () => {
  it("recognizes Copyr deals columns", () => {
    expect(isCopyrDealsTable(["id", "workspace_id", "company_id", "pipeline_id", "stage_id", "title"])).toBe(
      true,
    );
    expect(shouldPreserveNonCopyrDeals(["id", "workspace_id", "pipeline_id", "stage_id"])).toBe(false);
  });

  it("flags a thin scaffold table for rename (never drop)", () => {
    expect(shouldPreserveNonCopyrDeals(["id", "created_at", "name"])).toBe(true);
    expect(shouldPreserveNonCopyrDeals(["id", "title"])).toBe(true);
    expect(shouldPreserveNonCopyrDeals([])).toBe(false);
  });

  it("renames deals_* identifiers onto the scaffold table", () => {
    expect(renameDealsIdent("deals_pkey", "deals_scaffold")).toBe("deals_scaffold_pkey");
    expect(renameDealsIdent("deals_scaffold_pkey", "deals_scaffold")).toBe("deals_scaffold_pkey");
  });
});

describe("company operating metrics", () => {
  it("covers every 0009 column on schema.ts companies", () => {
    const schemaCols = getTableColumns(companies);
    for (const name of ["arr_usd", "yoy_growth_pct", "net_burn_usd", "cash_usd", "runway_months"]) {
      const col = Object.values(schemaCols).find((c) => c.name === name);
      expect(col, `schema.ts is missing ${name}`).toBeDefined();
      expect(COMPANY_OPERATING_METRICS_SQL).toContain(`ADD COLUMN IF NOT EXISTS "${name}"`);
    }
  });
});
