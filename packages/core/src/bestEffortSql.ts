import { getTableColumns } from "drizzle-orm";
import { companies } from "@copyr/db/schema.js";

/** Walk drizzle/pg error.cause to the useful Postgres line. */
export function queryErrorText(err: unknown): string {
  const parts: string[] = [];
  let cur: unknown = err;
  for (let i = 0; i < 5 && cur; i++) {
    if (cur instanceof Error) {
      parts.push(cur.message);
      cur = (cur as { cause?: unknown }).cause;
    } else {
      parts.push(String(cur));
      break;
    }
  }
  return parts.join("\n");
}

export function missingColumnName(err: unknown): string | null {
  const m = queryErrorText(err).match(/column "([^"]+)" does not exist/i);
  return m?.[1] ?? null;
}

export function isSkippableWriteError(err: unknown): boolean {
  const text = queryErrorText(err);
  return (
    /column "[^"]+" does not exist/i.test(text) ||
    /numeric field overflow/i.test(text) ||
    /invalid input syntax/i.test(text) ||
    /value too long/i.test(text)
  );
}

const companyCols = () => getTableColumns(companies);

export function jsKeysForSqlColumn(sqlName: string): string[] {
  return Object.entries(companyCols())
    .filter(([, col]) => col.name === sqlName)
    .map(([key]) => key);
}

/** Drop schema fields whose SQL columns are not in `present`. Empty present = keep all. */
export function pickPresentCompanyColumns(present: Set<string>): Record<string, unknown> {
  const cols = companyCols();
  const out: Record<string, unknown> = {};
  for (const [key, col] of Object.entries(cols)) {
    if (present.size === 0 || present.has(col.name)) out[key] = col;
  }
  return out;
}

export function omitSqlColumn<T extends Record<string, { name: string }>>(
  cols: T,
  sqlName: string,
): T {
  const next = { ...cols };
  for (const [key, col] of Object.entries(next)) {
    if (col.name === sqlName) delete next[key];
  }
  return next;
}
