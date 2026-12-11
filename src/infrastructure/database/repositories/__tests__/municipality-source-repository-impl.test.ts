// @vitest-environment node
import { describe, it, expect } from "vitest";
import { drizzle, type NodePgClient } from "drizzle-orm/node-postgres";
import type { Database } from "../../client";
import * as schema from "../../schema";
import { MunicipalitySourceRepositoryImpl } from "../municipality-source-repository-impl";

/** A database that records the statements and answers with `rows`. */
function fakeDb(rows: unknown[][] = []) {
  const queries: string[] = [];
  const values: unknown[][] = [];
  const client = {
    query: async (config: { text: string }, params?: unknown[]) => {
      queries.push(config.text);
      values.push(params ?? []);
      return { rows, rowCount: rows.length, fields: [] };
    },
  };
  const db = drizzle({
    client: client as unknown as NodePgClient,
    schema,
  }) as unknown as Database;
  return { repo: new MunicipalitySourceRepositoryImpl(db), queries, values };
}

describe("MunicipalitySourceRepositoryImpl.mergeConfigIf", () => {
  const merge = (repo: MunicipalitySourceRepositoryImpl) =>
    repo.mergeConfigIf(
      "m1",
      "chmu_weather",
      { key: "stationId", value: "ST1" },
      { temperatureStationId: "ST2", temperatureStationName: "Lány" },
    );

  it("merges into the config in one statement, only while it has the value", async () => {
    const { repo, queries, values } = fakeDb([["s1"]]);

    expect(await merge(repo)).toBe(true);

    expect(queries).toHaveLength(1);
    const [statement] = queries;
    expect(statement).toMatch(/^update "municipality_sources" set "config" = /);
    // The patch goes over the config as it is in the database.
    expect(statement).toMatch(/"config" \|\| \$\d+::jsonb/);
    expect(statement).toMatch(/"config" ->> \$\d+ = \$\d+/);
    expect(values[0]).toEqual(
      expect.arrayContaining([
        JSON.stringify({
          temperatureStationId: "ST2",
          temperatureStationName: "Lány",
        }),
        "m1",
        "chmu_weather",
        "stationId",
        "ST1",
      ]),
    );
  });

  it("says nothing was merged when the config has another value", async () => {
    const { repo } = fakeDb([]);
    expect(await merge(repo)).toBe(false);
  });
});
