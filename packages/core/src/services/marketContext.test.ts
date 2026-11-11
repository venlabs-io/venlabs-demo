import { describe, expect, it } from "vitest";
import { isFinancialsSparse, countFilledHeadlines } from "./marketContext.js";
import { parseMarketContext } from "./parallel.js";

describe("isFinancialsSparse", () => {
  it("treats failed / empty enrichments as sparse", () => {
    expect(isFinancialsSparse({ enriched: false, factCount: 0, metricsFilled: 0 })).toBe(true);
  });

  it("flags early-startup style cards (few facts, empty headlines)", () => {
    expect(isFinancialsSparse({ enriched: true, factCount: 2, metricsFilled: 0 })).toBe(true);
    expect(isFinancialsSparse({ enriched: true, factCount: 4, metricsFilled: 1 })).toBe(true);
  });

  it("does not flag well-populated public books", () => {
    expect(isFinancialsSparse({ enriched: true, factCount: 12, metricsFilled: 3 })).toBe(false);
    expect(isFinancialsSparse({ enriched: true, factCount: 9, metricsFilled: 2 })).toBe(false);
  });
});

describe("countFilledHeadlines", () => {
  it("counts non-null diligence scalars", () => {
    expect(
      countFilledHeadlines({
        askUsd: null,
        valuationUsd: 1e9,
        arrUsd: null,
        yoyGrowthPct: 40,
        netBurnUsd: null,
        cashUsd: null,
        runwayMonths: null,
      }),
    ).toBe(2);
  });
});

describe("parseMarketContext", () => {
  it("parses comps and inferences", () => {
    const research = parseMarketContext(
      {
        summary: "Early AI infra seed company; public books are thin.",
        stage_guess: {
          label: "Seed / convertible note",
          rationale: "Small reported raise and note instrument.",
          confidence: "medium",
        },
        inferences: [
          {
            label: "Typical seed ask (sector)",
            value: "$1–3M",
            basis: "US software seed medians",
            kind: "comp_band",
          },
        ],
        comps: [
          {
            name: "Peer Co",
            stage: "Seed",
            raise: "$2M",
            valuation: "",
            note: "Similar stage AI tooling.",
            url: "https://example.com",
          },
        ],
        ranges: [{ metric: "Ask", band: "$1–3M", basis: "Seed software" }],
      },
      "core",
    );
    expect(research?.stageGuess?.label).toContain("Seed");
    expect(research?.comps).toHaveLength(1);
    expect(research?.inferences[0]?.kind).toBe("comp_band");
    expect(research?.processor).toBe("core");
  });
});
