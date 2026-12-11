// @vitest-environment node
import { describe, it, expect } from "vitest";
import { NotFoundError } from "@/domain/errors";
import { drizzle, type NodePgClient } from "drizzle-orm/node-postgres";
import type { Database } from "../../client";
import * as schema from "../../schema";
import { MunicipalityRepositoryImpl } from "../municipality-repository-impl";

/** A database whose municipality m1 has the given members. */
function fakeDb(members: string[] = ["u1"]) {
  const queries: string[] = [];
  const rows = (r: unknown[][]) => ({
    rows: r,
    rowCount: r.length,
    fields: [],
  });
  const client = {
    query: async (config: { text: string } | string) => {
      const text = (typeof config === "string" ? config : config.text).trim();
      queries.push(text);
      if (/^select .* from "municipalities" .* for update/i.test(text)) {
        return rows([["m1"]]);
      }
      if (/^select .* from "municipality_members"/i.test(text)) {
        return rows(members.map((u) => [u]));
      }
      return rows([]);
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

const deletes = (queries: string[]) =>
  queries.filter((q) => /^delete from/i.test(q));

describe("MunicipalityRepositoryImpl.leave", () => {
  it("removes only the membership while others stay members", async () => {
    const { db, queries } = fakeDb(["u1", "u2"]);
    expect(
      await new MunicipalityRepositoryImpl(db).leave("u1", "m1", {
        deleteIfLast: true,
      }),
    ).toBe("left");
    expect(queries[0]).toMatch(/^begin/i);
    expect(queries.at(-1)).toMatch(/^commit/i);
    expect(deletes(queries)).toEqual([
      expect.stringMatching(/^delete from "municipality_members"/i),
    ]);
  });

  it("locks the municipality before counting its members", async () => {
    const { db, queries } = fakeDb(["u1", "u2"]);
    await new MunicipalityRepositoryImpl(db).leave("u1", "m1", {
      deleteIfLast: false,
    });
    const lock = queries.findIndex((q) => /for update/i.test(q));
    const count = queries.findIndex((q) =>
      /^select .* from "municipality_members"/i.test(q),
    );
    expect(lock).toBeGreaterThan(0);
    expect(lock).toBeLessThan(count);
  });

  it("changes nothing when the last member has not agreed to delete the municipality", async () => {
    const { db, queries } = fakeDb(["u1"]);
    expect(
      await new MunicipalityRepositoryImpl(db).leave("u1", "m1", {
        deleteIfLast: false,
      }),
    ).toBe("last-member");
    expect(deletes(queries)).toEqual([]);
  });

  it("refuses a user who is no longer a member", async () => {
    const { db, queries } = fakeDb(["u2"]);
    await expect(
      new MunicipalityRepositoryImpl(db).leave("u1", "m1", {
        deleteIfLast: true,
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(deletes(queries)).toEqual([]);
  });

  it("deletes everything under the municipality, children first, in one transaction when the last member agreed", async () => {
    const { db, queries } = fakeDb(["u1"]);
    expect(
      await new MunicipalityRepositoryImpl(db).leave("u1", "m1", {
        deleteIfLast: true,
      }),
    ).toBe("deleted");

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

describe("MunicipalityRepositoryImpl.update", () => {
  it("stamps updated_at on every update (a stale discovery step is told by it)", async () => {
    const { db, queries } = fakeDb();
    await new MunicipalityRepositoryImpl(db).update("m1", {
      contextDiscoveryStep: "analyzing",
    });
    expect(queries[0]).toMatch(/^update "municipalities" set /i);
    expect(queries[0]).toContain('"context_discovery_step" = $1');
    expect(queries[0]).toMatch(/"updated_at" = \$\d/);
  });
});
