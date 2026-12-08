// @vitest-environment node
import { describe, it, expect } from "vitest";
import { drizzle, type NodePgClient } from "drizzle-orm/node-postgres";
import type { Database } from "../../client";
import * as schema from "../../schema";
import { ChronicleMessageRepositoryImpl } from "../chronicle-message-repository-impl";

/**
 * The repository against a fake Postgres client that records the SQL it is
 * given and answers every SELECT with `rows` (in drizzle's array row mode).
 */
function fakeDb(rows: unknown[][] = []) {
  const queries: string[] = [];
  const client = {
    query: async (config: { text: string }) => {
      queries.push(config.text);
      return /^\s*select/i.test(config.text)
        ? { rows, fields: [] }
        : { rows: [], rowCount: 0, fields: [] };
    },
  };
  const db = drizzle({
    client: client as unknown as NodePgClient,
    schema,
  }) as unknown as Database;
  return { repo: new ChronicleMessageRepositoryImpl(db), queries };
}

const message = (id: string, text: string) => ({
  id,
  role: "user" as const,
  parts: [{ type: "text", text }],
});

describe("ChronicleMessageRepositoryImpl", () => {
  it("orders messages by position, then creation time, then id", async () => {
    // Two writers appending at once can store the same position.
    const { repo, queries } = fakeDb();
    await repo.findByEntry("e1");
    expect(queries[0]).toMatch(
      /order by "chronicle_messages"\."position" asc, "chronicle_messages"\."created_at" asc, "chronicle_messages"\."id" asc$/,
    );
  });
});
