// @vitest-environment node
import { describe, it, expect } from "vitest";
import { drizzle, type NodePgClient } from "drizzle-orm/node-postgres";
import type { Database } from "../../client";
import * as schema from "../../schema";
import { MunicipalityMemberRepositoryImpl } from "../municipality-member-repository-impl";
import { UserRepositoryImpl } from "../user-repository-impl";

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
  return { db, queries };
}

describe("MunicipalityMemberRepositoryImpl", () => {
  it("adds a member without failing on a second add", async () => {
    const { db, queries } = fakeDb();
    await new MunicipalityMemberRepositoryImpl(db).add("u1", "m1");
    expect(queries[0]).toMatch(/insert into "municipality_members"/i);
    expect(queries[0]).toMatch(/on conflict do nothing/i);
  });
});

describe("UserRepositoryImpl.findByMunicipality", () => {
  it("finds the members of a municipality through the membership table", async () => {
    const { db, queries } = fakeDb();
    await new UserRepositoryImpl(db).findByMunicipality("m1");
    expect(queries[0]).toMatch(/municipality_members/);
  });
});
