import { describe, it, expect } from "vitest";
import type { ChronicleEntry, Municipality } from "@/domain/entities";
import { listChronicles } from "../list-chronicles";

const entry = (
  id: string,
  municipalityId: string,
  year: number,
  updatedAt: string,
) =>
  ({
    id,
    municipalityId,
    title: `Kronika ${year}`,
    year,
    period: null,
    status: "draft",
    generatingStatus: null,
    grandfathered: false,
    updatedAt: new Date(updatedAt),
  }) as unknown as ChronicleEntry;

const byMunicipality: Record<string, ChronicleEntry[]> = {
  m1: [
    entry("a", "m1", 2024, "2026-12-01"),
    entry("b", "m1", 2023, "2026-12-07"),
  ],
  m2: [entry("c", "m2", 2025, "2026-12-05")],
  m3: [entry("x", "m3", 2025, "2026-12-08")],
};

const deps = {
  chronicleEntryRepository: {
    findByMunicipality: async (id: string) => byMunicipality[id] ?? [],
  },
  municipalityRepository: {
    findByIds: async (ids: string[]) =>
      ids.map(
        (id) =>
          ({
            id,
            name: id === "m1" ? "Testovací obec" : "Kaliště",
          }) as Municipality,
      ),
  },
  municipalityMemberRepository: {
    findMunicipalityIds: async () => ["m1", "m2"],
  },
};

describe("listChronicles", () => {
  it("lists chronicles of every municipality the user belongs to, newest change first", async () => {
    const list = await listChronicles(deps, "u1");
    expect(list.map((c) => c.id)).toEqual(["b", "c", "a"]);
    expect(list[0]).toMatchObject({
      municipalityId: "m1",
      municipalityName: "Testovací obec",
    });
    expect(list[1]).toMatchObject({
      municipalityId: "m2",
      municipalityName: "Kaliště",
    });
  });

  it("lists nothing for a user without municipalities", async () => {
    const list = await listChronicles(
      {
        ...deps,
        municipalityMemberRepository: { findMunicipalityIds: async () => [] },
      },
      "u1",
    );
    expect(list).toEqual([]);
  });
});
