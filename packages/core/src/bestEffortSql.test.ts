import { describe, expect, it } from "vitest";
import {
  isSkippableWriteError,
  jsKeysForSqlColumn,
  missingColumnName,
  omitSqlColumn,
  pickPresentCompanyColumns,
} from "./bestEffortSql.js";
import { getTableColumns } from "drizzle-orm";
import { companies } from "@copyr/db/schema.js";

describe("missingColumnName", () => {
  it("reads the column out of a drizzle Failed query + pg cause", () => {
    const cause = Object.assign(new Error('column "arr_usd" does not exist'), { code: "42703" });
    const err = Object.assign(new Error('Failed query: update "companies" set "arr_usd" = $1'), { cause });
    expect(missingColumnName(err)).toBe("arr_usd");
    expect(isSkippableWriteError(err)).toBe(true);
  });

  it("treats overflow as skippable so one fat valuation does not fail the run", () => {
    expect(isSkippableWriteError(new Error("numeric field overflow"))).toBe(true);
  });
});

describe("company column picking", () => {
  it("maps arr_usd back to arrUsd", () => {
    expect(jsKeysForSqlColumn("arr_usd")).toEqual(["arrUsd"]);
  });

  it("omits a missing SQL column from a drizzle select object", () => {
    const cols = omitSqlColumn(getTableColumns(companies), "arr_usd");
    expect("arrUsd" in cols).toBe(false);
    expect("name" in cols).toBe(true);
  });

  it("keeps only columns the live database actually has", () => {
    const present = new Set(["id", "name", "domain", "sector"]);
    const picked = pickPresentCompanyColumns(present);
    expect("arrUsd" in picked).toBe(false);
    expect("name" in picked).toBe(true);
    expect("sector" in picked).toBe(true);
  });
});
