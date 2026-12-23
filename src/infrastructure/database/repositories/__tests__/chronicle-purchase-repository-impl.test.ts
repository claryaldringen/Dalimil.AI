// @vitest-environment node
import { describe, it, expect } from "vitest";
import { drizzle, type NodePgClient } from "drizzle-orm/node-postgres";
import type { Database } from "../../client";
import * as schema from "../../schema";
import { ChroniclePurchaseRepositoryImpl } from "../chronicle-purchase-repository-impl";

/**
 * The repository against a fake Postgres client that records the SQL and its
 * parameters and answers every statement with `rows` (drizzle's array row mode).
 */
function fakeDb(rows: unknown[][] = []) {
  const queries: { text: string; values: unknown[] }[] = [];
  const client = {
    query: async (config: { text: string }, values: unknown[] = []) => {
      queries.push({ text: config.text, values });
      return { rows, rowCount: rows.length, fields: [] };
    },
  };
  const db = drizzle({
    client: client as unknown as NodePgClient,
    schema,
  }) as unknown as Database;
  return { repo: new ChroniclePurchaseRepositoryImpl(db), queries };
}

describe("ChroniclePurchaseRepositoryImpl", () => {
  it("sets continuedAt only while it is null and says whether it did", async () => {
    const first = fakeDb([["p1"]]);
    await expect(first.repo.markContinued("p1")).resolves.toBe(true);
    expect(first.queries[0].text).toMatch(
      /^update "chronicle_purchases" set "continued_at" = \$1 where \("chronicle_purchases"\."id" = \$2 and "chronicle_purchases"\."continued_at" is null\) returning/,
    );
    const second = fakeDb([]);
    await expect(second.repo.markContinued("p1")).resolves.toBe(false);
  });

  it("finds the pending purchase of a chronicle", async () => {
    const { repo, queries } = fakeDb([]);
    await expect(repo.findPending("c1")).resolves.toBeNull();
    expect(queries[0].text).toMatch(
      /"chronicle_entry_id" = \$1 and "chronicle_purchases"\."status" = \$2/,
    );
    expect(queries[0].values).toEqual(["c1", "pending", 1]);
  });
});
