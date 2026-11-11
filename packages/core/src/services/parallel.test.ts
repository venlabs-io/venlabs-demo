import { describe, expect, it } from "vitest";
import {
  parallelRunStillActive,
  parseParallelFinancials,
  parseParallelProfile,
  parseUsd,
  readParallelError,
} from "./parallel.js";

describe("parseParallelProfile", () => {
  it("keeps a researched company profile", () => {
    expect(
      parseParallelProfile({
        description: "Builds grid batteries.",
        sector: "Climate",
        location: "Austin, TX",
        founded_year: 2019,
        employee_count: 42,
        latest_round: "Series A",
        ask_usd: 12_000_000,
        valuation_usd: 48_000_000,
        arr_usd: 4_200_000,
        yoy_growth_pct: 180,
        net_burn_usd: 250_000,
        cash_usd: 8_000_000,
        runway_months: 18,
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
      askUsd: 12_000_000,
      valuationUsd: 48_000_000,
      arrUsd: 4_200_000,
      yoyGrowthPct: 180,
      netBurnUsd: 250_000,
      cashUsd: 8_000_000,
      runwayMonths: 18,
      linkedinUrl: "https://linkedin.com/company/grid",
      founders: [{ name: "Ada Lovelace", title: "CEO" }],
    });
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

  it("reads dollar-suffix financials and percent strings", () => {
    const profile = parseParallelProfile({
      arr_usd: "$4.2M",
      yoy_growth_pct: "180%",
      net_burn_usd: "250k",
      cash_usd: 8_000_000.4,
      runway_months: 18,
    });
    expect(profile?.arrUsd).toBe(4_200_000);
    expect(profile?.yoyGrowthPct).toBe(180);
    expect(profile?.netBurnUsd).toBe(250_000);
    expect(profile?.cashUsd).toBe(8_000_000);
    expect(profile?.runwayMonths).toBe(18);
  });

  it("does not treat a unitless 4.2 as four dollars of ARR", () => {
    expect(parseParallelProfile({ arr_usd: 4.2 })?.arrUsd ?? null).toBeNull();
  });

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
});
