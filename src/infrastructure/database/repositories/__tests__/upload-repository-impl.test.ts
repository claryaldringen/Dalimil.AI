// @vitest-environment node
import { describe, it, expect } from "vitest";
import { drizzle, type NodePgClient } from "drizzle-orm/node-postgres";
import type { Database } from "../../client";
import * as schema from "../../schema";
import { UploadRepositoryImpl } from "../upload-repository-impl";

describe("UploadRepositoryImpl.delete", () => {
  it("deletes the upload row", async () => {
    const queries: string[] = [];
    const client = {
      query: async (config: { text: string }) => {
        queries.push(config.text);
        return { rows: [], rowCount: 0, fields: [] };
      },
    };
    const db = drizzle({
      client: client as unknown as NodePgClient,
      schema,
    }) as unknown as Database;
    await new UploadRepositoryImpl(db).delete("up1");
    expect(queries[0]).toMatch(
      /^delete from "uploads" where "uploads"."id" = \$1/i,
    );
  });
});
