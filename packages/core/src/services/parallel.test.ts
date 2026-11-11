import { describe, expect, it } from "vitest";
import {
  attachFinancialBasis,
  parallelRunStillActive,
  parseParallelFinancials,
  parseParallelFinancialsDeep,
  parseParallelProfile,
  parseUsd,
  readParallelError,
} from "./parallel.js";

describe("parseParallelProfile", () => {
  it("keeps a researched company profile (metadata only)", () => {
    expect(
      parseParallelProfile({
        description: "Builds grid batteries.",
        sector: "Climate",
        location: "Austin, TX",
        founded_year: 2019,
        employee_count: 42,
        latest_round: "Series A",
        linkedin_url: "linkedin.com/company/grid",
        founders: [{ name: "Ada Lovelace", title: "CEO" }, { name: "Ada Lovelace", title: "duplicate" }],
      }),
    ).toEqual({
      description: "Builds grid batteries.",
      sector: "Climate",
      location: "Austin, TX",
      foundedYear: 2019,
      employeeCount: 42,
      latestRound: "Series A",
      linkedinUrl: "https://linkedin.com/company/grid",
      founders: [{ name: "Ada Lovelace", title: "CEO" }],
    });
  });

  it("ignores money fields if a legacy Parallel payload still sends them", () => {
    const profile = parseParallelProfile({
      description: "x",
      sector: "Climate",
      location: "Austin, TX",
      founded_year: 2019,
      employee_count: 10,
      latest_round: "Seed",
      linkedin_url: "",
      founders: [],
      ask_usd: 12_000_000,
      arr_usd: 4_200_000,
    });
    expect(profile).not.toBeNull();
    expect(profile).not.toHaveProperty("arrUsd");
    expect(profile).not.toHaveProperty("askUsd");
  });

  it("reads a still-active run out of Parallel's nested error", () => {
    const body = {
      type: "error",
      error: { ref_id: "abc", message: "Run still active.", detail: null },
    };
    const message = readParallelError(body, JSON.stringify(body));
    expect(message).toBe("Run still active.");
    expect(parallelRunStillActive(408, message)).toBe(true);
  });

  it("drops unknown or nonsense numbers", () => {
    expect(
      parseParallelProfile({
        description: "",
        sector: "",
        location: "",
        founded_year: null,
        employee_count: "many",
      }),
    ).toBeNull();
  });
});

describe("parseUsd / financials", () => {
  it("reads million/billion words and keeps an all-null financials answer", () => {
    expect(parseUsd("4.2 million")).toBe(4_200_000);
    expect(parseUsd("$1.5 billion")).toBe(1_500_000_000);
    expect(parseParallelFinancials({
      arr_usd: null,
      yoy_growth_pct: null,
      net_burn_usd: null,
      cash_usd: null,
      runway_months: null,
    })).toEqual({
      arrUsd: null,
      yoyGrowthPct: null,
      netBurnUsd: null,
      cashUsd: null,
      runwayMonths: null,
    });
    expect(parseParallelFinancials({ content: { arr_usd: "12M", yoy_growth_pct: null, net_burn_usd: null, cash_usd: null, runway_months: null } })?.arrUsd).toBe(12_000_000);
  });

  it("does not treat a unitless 4.2 as four dollars of ARR", () => {
    expect(parseUsd(4.2)).toBeNull();
  });
});

describe("parseParallelFinancialsDeep", () => {
  it("keeps flexible facts plus convenience scalars", () => {
    const research = parseParallelFinancialsDeep(
      {
        summary: "Public filings show multi-year revenue growth.",
        facts: [
          {
            key: "revenue",
            label: "Revenue",
            value_usd: 1_900_000_000,
            value_text: "",
            unit: "usd",
            period: "FY2023",
            as_of: "2023-12-31",
            notes: "SEC filing",
          },
          {
            key: "gross_margin",
            label: "Gross margin",
            value_usd: null,
            value_text: "41%",
            unit: "percent",
            period: "FY2023",
            as_of: "",
            notes: "",
          },
        ],
        ask_usd: null,
        valuation_usd: 1_500_000_000_000,
        arr_usd: null,
        yoy_growth_pct: "22%",
        net_burn_usd: null,
        cash_usd: 8_000_000_000,
        runway_months: null,
      },
      "pro",
    );
    expect(research?.summary).toContain("revenue growth");
    expect(research?.valuationUsd).toBe(1_500_000_000_000);
    expect(research?.yoyGrowthPct).toBe(22);
    expect(research?.cashUsd).toBe(8_000_000_000);
    expect(research?.facts).toEqual([
      {
        key: "revenue",
        label: "Revenue",
        value: 1_900_000_000,
        unit: "usd",
        period: "FY2023",
        asOf: "2023-12-31",
        notes: "SEC filing",
        confidence: null,
        sources: [],
      },
      {
        key: "gross_margin",
        label: "Gross margin",
        value: "41%",
        unit: "percent",
        period: "FY2023",
        asOf: "",
        notes: "",
        confidence: null,
        sources: [],
      },
    ]);
    expect(research?.processor).toBe("pro");
    expect(research?.researchedAt).toMatch(/^\d{4}-/);
  });

  it("attaches Parallel basis citations onto facts", () => {
    const research = parseParallelFinancialsDeep(
      {
        summary: "",
        facts: [
          {
            key: "cash",
            label: "Cash",
            value_usd: 100,
            value_text: "",
            unit: "usd",
            period: "",
            as_of: "",
            notes: "",
          },
        ],
        ask_usd: null,
        valuation_usd: null,
        arr_usd: null,
        yoy_growth_pct: null,
        net_burn_usd: null,
        cash_usd: null,
        runway_months: null,
      },
      "pro",
    )!;
    const withBasis = attachFinancialBasis(research, [
      {
        field: "facts.0",
        confidence: "high",
        citations: [{ url: "https://example.com/10k", excerpts: ["cash of $100"] }],
      },
    ]);
    expect(withBasis.facts[0]?.confidence).toBe("high");
    expect(withBasis.facts[0]?.sources).toEqual([
      { url: "https://example.com/10k", excerpt: "cash of $100" },
    ]);
  });
});
