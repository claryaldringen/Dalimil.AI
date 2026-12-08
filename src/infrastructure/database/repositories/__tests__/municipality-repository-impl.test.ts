// @vitest-environment node
import { describe, it, expect } from "vitest";
import { drizzle, type NodePgClient } from "drizzle-orm/node-postgres";
import type { Database } from "../../client";
import * as schema from "../../schema";
import { MunicipalityRepositoryImpl } from "../municipality-repository-impl";

function fakeDb() {
  const queries: string[] = [];
  const client = {
    query: async (config: { text: string } | string) => {
      queries.push(typeof config === "string" ? config : config.text);
      return { rows: [], rowCount: 0, fields: [] };
    },
  };
  const db = drizzle({
    client: client as unknown as NodePgClient,
    schema,
  }) as unknown as Database;
  return { db, queries };
}

const deletedFrom = (queries: string[], table: string) =>
  queries.findIndex((q) =>
    new RegExp(`^delete from "${table}"`, "i").test(q.trim()),
  );

describe("MunicipalityRepositoryImpl.delete", () => {
  it("deletes everything under the municipality, children first, in one transaction", async () => {
    const { db, queries } = fakeDb();
    await new MunicipalityRepositoryImpl(db).delete("m1");

    expect(queries[0]).toMatch(/^begin/i);
    expect(queries.at(-1)).toMatch(/^commit/i);
    const municipality = deletedFrom(queries, "municipalities");
    expect(municipality).toBeGreaterThan(0);
    for (const table of [
      "chronicle_messages",
      "chronicle_entry_knowledge_items",
      "chronicle_entry_source_events",
      "external_links",
      "ai_generations",
      "chronicle_entries",
      "knowledge_items",
      "source_events",
      "uploads",
      "crawled_pages",
      "crawl_jobs",
      "municipality_sources",
      "invites",
      "municipality_members",
    ]) {
      const at = deletedFrom(queries, table);
      expect(at, table).toBeGreaterThan(0);
      expect(at, table).toBeLessThan(municipality);
    }
    // Children before their parents.
    expect(deletedFrom(queries, "chronicle_messages")).toBeLessThan(
      deletedFrom(queries, "chronicle_entries"),
    );
    expect(deletedFrom(queries, "crawled_pages")).toBeLessThan(
      deletedFrom(queries, "crawl_jobs"),
    );
  });
});
