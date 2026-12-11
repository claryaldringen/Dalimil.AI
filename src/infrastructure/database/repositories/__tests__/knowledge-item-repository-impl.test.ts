// @vitest-environment node
import { afterEach, describe, it, expect } from "vitest";
import { drizzle, type NodePgClient } from "drizzle-orm/node-postgres";
import type { Database } from "../../client";
import * as schema from "../../schema";
import { KnowledgeItemRepositoryImpl } from "../knowledge-item-repository-impl";

function fakeDb() {
  const queries: string[] = [];
  const values: unknown[][] = [];
  const client = {
    query: async (config: { text: string }, params?: unknown[]) => {
      queries.push(config.text);
      values.push(params ?? []);
      return { rows: [], rowCount: 0, fields: [] };
    },
  };
  const db = drizzle({
    client: client as unknown as NodePgClient,
    schema,
  }) as unknown as Database;
  return { repo: new KnowledgeItemRepositoryImpl(db), queries, values };
}

const ITEM = {
  municipalityId: "m1",
  title: "Událost",
  content: "Obsah",
  type: "fact",
  category: null,
  sourceType: "api",
  sourceId: null,
  sourceUrl: null,
  contentHash: "abc",
  date: null,
  dateEnd: null,
  confidence: 1,
  verified: false,
  relevance: 1,
  tags: [],
  metadata: null,
  createdBy: "u1",
};

describe("KnowledgeItemRepositoryImpl dates", () => {
  const tz = process.env.TZ;
  afterEach(() => {
    process.env.TZ = tz;
  });

  it("saves the day an event happened, made at local or UTC midnight", async () => {
    // East of UTC, local midnight is the evening before in UTC.
    process.env.TZ = "Europe/Prague";
    const { repo, values } = fakeDb();
    await repo.createMany([
      {
        ...ITEM,
        date: new Date(2024, 0, 19),
        dateEnd: new Date("2024-01-20"),
      },
    ] as never);
    await repo.create({ ...ITEM, date: new Date(2024, 8, 13) } as never);
    await repo.update("k1", { date: new Date(2024, 6, 1) });
    const sent = values.flat().filter((v) => typeof v === "string");
    expect(sent).toContain("2024-01-19T00:00:00.000Z");
    expect(sent).toContain("2024-01-20T00:00:00.000Z");
    expect(sent).toContain("2024-09-13T00:00:00.000Z");
    expect(sent).toContain("2024-07-01T00:00:00.000Z");
  });
});

describe("KnowledgeItemRepositoryImpl.createMany", () => {
  it("skips duplicates through the partial unique index on the content hash", async () => {
    // ki_municipality_content_hash_uniq is partial (content_hash IS NOT NULL):
    // Postgres matches ON CONFLICT to it only when the predicate is repeated.
    const { repo, queries } = fakeDb();
    await repo.createMany([
      {
        municipalityId: "m1",
        title: "Událost",
        content: "Obsah",
        type: "fact",
        category: null,
        sourceType: "api",
        sourceId: null,
        sourceUrl: null,
        contentHash: "abc",
        date: null,
        dateEnd: null,
        confidence: 1,
        verified: false,
        relevance: 1,
        tags: [],
        metadata: null,
        createdBy: "u1",
      },
    ] as never);
    expect(queries[0]).toContain(
      'on conflict ("municipality_id","content_hash") where "knowledge_items"."content_hash" is not null do nothing',
    );
  });
});

describe("KnowledgeItemRepositoryImpl.countByMunicipality", () => {
  it("counts the municipality's items in the database", async () => {
    const { repo, queries } = fakeDb();
    expect(await repo.countByMunicipality("m1")).toBe(0);
    expect(queries[0]).toMatch(/count\(\*\)/i);
    expect(queries[0]).toContain('"knowledge_items"."municipality_id" = $1');
  });

  it("counts only the items of the given origins", async () => {
    const { repo, queries, values } = fakeDb();
    await repo.countByMunicipality("m1", ["upload", "manual"]);
    expect(queries[0]).toContain('"knowledge_items"."municipality_id" = $1');
    expect(queries[0]).toContain('"knowledge_items"."source_type" in ($2, $3)');
    expect(values[0]).toEqual(["m1", "upload", "manual"]);
  });
});

describe("KnowledgeItemRepositoryImpl deleting", () => {
  it("deletes the given items of the municipality only", async () => {
    const { repo, queries } = fakeDb();
    await repo.deleteMany("m1", ["k1", "k2"]);
    expect(queries[0]).toMatch(/^delete from "knowledge_items"/i);
    expect(queries[0]).toContain('"knowledge_items"."municipality_id" = $1');
    expect(queries[0]).toMatch(/"knowledge_items"."id" in \(\$2, \$3\)/);
  });

  it("deletes nothing for no ids", async () => {
    const { repo, queries } = fakeDb();
    await repo.deleteMany("m1", []);
    expect(queries).toEqual([]);
  });

  it("deletes the items that came from one source", async () => {
    const { repo, queries } = fakeDb();
    await repo.deleteBySource("m1", "upload", "up1");
    expect(queries[0]).toMatch(/^delete from "knowledge_items"/i);
    expect(queries[0]).toContain('"knowledge_items"."municipality_id" = $1');
    expect(queries[0]).toContain('"knowledge_items"."source_type" = $2');
    expect(queries[0]).toContain('"knowledge_items"."source_id" = $3');
  });
});
