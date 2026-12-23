// @vitest-environment node
import { describe, it, expect } from "vitest";
import { drizzle, type NodePgClient } from "drizzle-orm/node-postgres";
import type { Database } from "../../client";
import * as schema from "../../schema";
import { AiUsageRepositoryImpl } from "../ai-usage-repository-impl";

/**
 * The repository against a fake Postgres client that records the SQL and its
 * parameters and answers every SELECT with `rows` (in drizzle's array row
 * mode). Postgres returns `sum` of integers as a string, and `null` over no rows.
 */
function fakeDb(rows: unknown[][] = []) {
  const queries: { text: string; values: unknown[] }[] = [];
  const client = {
    query: async (config: { text: string }, values: unknown[] = []) => {
      queries.push({ text: config.text, values });
      return /^\s*select/i.test(config.text)
        ? { rows, fields: [] }
        : { rows: [], rowCount: 1, fields: [] };
    },
  };
  const db = drizzle({
    client: client as unknown as NodePgClient,
    schema,
  }) as unknown as Database;
  return { repo: new AiUsageRepositoryImpl(db), queries };
}

describe("AiUsageRepositoryImpl", () => {
  it("records a row in ai_usage", async () => {
    const { repo, queries } = fakeDb();
    await repo.record({
      userId: null,
      municipalityId: "m1",
      chronicleEntryId: null,
      purpose: "website",
      modelId: "anthropic:claude-haiku-5-5",
      inputTokens: 10,
      outputTokens: 5,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      webSearches: 0,
      webFetches: 0,
      costHaler: 1,
    });
    expect(queries[0].text).toMatch(/^insert into "ai_usage"/);
    expect(queries[0].values).toContain("m1");
  });

  it("sums the cost of a chronicle as a number", async () => {
    const { repo, queries } = fakeDb([["1234"]]);
    await expect(repo.spentHaler("c1")).resolves.toBe(1234);
    expect(queries[0].text).toMatch(
      /sum\("cost_haler"\).*where "ai_usage"\."chronicle_entry_id" = \$1/,
    );
    expect(queries[0].values).toEqual(["c1"]);
  });

  it("has spent nothing on a chronicle without calls", async () => {
    const { repo } = fakeDb([[null]]);
    await expect(repo.spentHaler("c1")).resolves.toBe(0);
  });

  it("reports calls and cost per chronicle, municipality and purpose", async () => {
    const { repo, queries } = fakeDb([
      ["c1", "m1", "write", 3, "900"],
      [null, "m1", "website", 12, "40"],
    ]);
    await expect(repo.report(null)).resolves.toEqual([
      {
        chronicleEntryId: "c1",
        municipalityId: "m1",
        purpose: "write",
        calls: 3,
        costHaler: 900,
      },
      {
        chronicleEntryId: null,
        municipalityId: "m1",
        purpose: "website",
        calls: 12,
        costHaler: 40,
      },
    ]);
    expect(queries[0].text).not.toMatch(/where/);
    expect(queries[0].text).toMatch(
      /group by "ai_usage"\."chronicle_entry_id", "ai_usage"\."municipality_id", "ai_usage"\."purpose"/,
    );
  });

  it("reports only calls since a day", async () => {
    const since = new Date("2026-12-01T00:00:00Z");
    const { repo, queries } = fakeDb();
    await repo.report(since);
    expect(queries[0].text).toMatch(/where "ai_usage"\."created_at" >= \$1/);
    expect(queries[0].values).toEqual([since.toISOString()]);
  });
});
