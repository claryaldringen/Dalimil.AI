import { describe, expect, it, vi } from "vitest";
import {
  fetchPublicSources,
  findMissingPublicSources,
  publicSourceOf,
} from "../chronicle-sources";

describe("findMissingPublicSources", () => {
  it("misses the year's events when only the municipality's article came from Wikipedia", async () => {
    const deps = {
      municipalityRepository: {
        findById: vi.fn(async () => ({ id: "m1", ico: null, cisObce: null })),
      },
      knowledgeItemRepository: {
        findByMunicipality: vi.fn(async () => [
          {
            id: "k1",
            title: "Poloha a charakter obce",
            content: "Obec leží na pravém břehu Berounky v okrese Rakovník.",
            category: "geography",
            tags: ["poloha", "wikipedie"],
            date: null,
          },
        ]),
        delete: vi.fn(),
      },
    };
    expect(await findMissingPublicSources(deps as never, "m1", 2024)).toContain(
      "wikipedia",
    );
  });

  it("misses this year's events when Wikipedia gave only another year's", async () => {
    const deps = {
      municipalityRepository: {
        findById: vi.fn(async () => ({ id: "m1", ico: null, cisObce: null })),
      },
      knowledgeItemRepository: {
        findByMunicipality: vi.fn(async () => [
          {
            id: "k1",
            title: "Povodeň",
            content:
              "Česko zasáhla ničivá povodeň způsobená tlakovou níží Boris.",
            category: "national",
            tags: ["wikipedie", "republika"],
            date: new Date(2024, 8, 13),
          },
        ]),
        delete: vi.fn(),
      },
    };
    expect(await findMissingPublicSources(deps as never, "m1", 2025)).toContain(
      "wikipedia",
    );
    expect(
      await findMissingPublicSources(deps as never, "m1", 2024),
    ).not.toContain("wikipedia");
  });
});

describe("findMissingPublicSources across years", () => {
  const lastYear = [
    {
      id: "w1",
      title: "Počasí v lednu 2024",
      content: "Průměrná teplota 2,1 °C, úhrn srážek 40 mm, sníh 3 dny.",
      category: "pocasi",
      tags: ["pocasi"],
      date: new Date(2024, 0, 1),
      metadata: {},
    },
    {
      id: "p1",
      title: "Počet obyvatel 2024",
      content: "K 31. 12. 2024 měla obec 171 obyvatel, narodili se 2.",
      category: "population",
      tags: [],
      date: new Date(2024, 11, 31),
      metadata: {},
    },
    {
      id: "b1",
      title: "Rozpočet obce 2024 – souhrn",
      content: "Příjmy 6 210 000 Kč, výdaje 6 113 406 Kč.",
      category: "finance",
      tags: ["rozpocet"],
      date: new Date(2024, 11, 31),
      metadata: { totalRevenue: 6210000 },
    },
    {
      id: "e1",
      title: "Volby do Evropského parlamentu 2024 — Račice",
      content: "Volební účast 52 %, nejvíce hlasů získalo hnutí ANO.",
      category: "volby",
      tags: ["volby"],
      date: new Date(2024, 6, 1),
      metadata: {},
    },
  ];
  const deps = (items: object[]) => ({
    municipalityRepository: {
      findById: vi.fn(async () => ({ id: "m1", ico: "123", cisObce: "531" })),
    },
    knowledgeItemRepository: {
      findByMunicipality: vi.fn(async () => items),
      delete: vi.fn(),
    },
  });

  it("misses the next year's weather, population, budget and elections", async () => {
    const missing = await findMissingPublicSources(
      deps(lastYear) as never,
      "m1",
      2025,
    );
    expect(missing).toEqual(
      expect.arrayContaining(["weather", "population", "budget", "elections"]),
    );
  });

  it("has the year's own public data", async () => {
    const missing = await findMissingPublicSources(
      deps(lastYear) as never,
      "m1",
      2024,
    );
    for (const source of ["weather", "population", "budget", "elections"]) {
      expect(missing).not.toContain(source);
    }
  });

  it("does not miss elections in a year without any", async () => {
    expect(
      await findMissingPublicSources(deps([]) as never, "m1", 2015),
    ).not.toContain("elections");
  });
});

describe("publicSourceOf", () => {
  it("knows the year's events from Wikipedia", () => {
    expect(
      publicSourceOf({
        category: "national",
        tags: ["wikipedie", "republika"],
      }),
    ).toBe("wikipedia");
    expect(
      publicSourceOf({ category: "world", tags: ["wikipedie", "svet"] }),
    ).toBe("wikipedia");
  });

  it("does not take the municipality's Wikipedia article for the year's events", () => {
    expect(
      publicSourceOf({ category: "geography", tags: ["poloha", "wikipedie"] }),
    ).toBeNull();
    expect(
      publicSourceOf({ category: "other", tags: ["wikipedie"] }),
    ).toBeNull();
  });
});

describe("fetchPublicSources", () => {
  it("reports a technical failure briefly instead of the raw database error", async () => {
    const raw = `Failed query: insert into "knowledge_items" ${"($1, $2), ".repeat(2000)}`;
    const fail = () => {
      throw new Error(raw);
    };
    // Every repository and service call fails with the long error.
    const deps = new Proxy(
      {},
      { get: () => new Proxy({}, { get: () => fail }) },
    );
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const [result] = await fetchPublicSources(deps as never, {
      municipalityId: "m1",
      year: 2024,
      userId: "u1",
      sources: ["wikipedia"],
    });
    expect(result.ok).toBe(false);
    expect(result.error).not.toContain("insert into");
    expect(result.error!.length).toBeLessThanOrEqual(200);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it("downloads the year's budget though last year's is there", async () => {
    const createMany = vi.fn(async (items: object[]) => items);
    const deps = {
      municipalityRepository: {
        findById: vi.fn(async () => ({ id: "m1", ico: "00248363" })),
        findAll: vi.fn(async () => [{ id: "m1", ico: "00248363" }]),
      },
      budgetService: {
        fetchBudgetsForIcos: vi.fn(
          async () =>
            new Map([
              [
                "00248363",
                {
                  totalRevenue: 7_000_000,
                  totalExpenditure: 6_500_000,
                  balance: 500_000,
                  revenue: [],
                  expenditure: [],
                },
              ],
            ]),
        ),
      },
      knowledgeItemRepository: {
        findByMunicipality: vi.fn(async () => [
          {
            id: "b1",
            title: "Rozpočet obce 2024 – souhrn",
            content: "Celkové příjmy: 6 210 000 Kč",
            category: "finance",
            type: "statistic",
            date: new Date("2024-12-31"),
            metadata: { totalRevenue: 6210000 },
          },
        ]),
        createMany,
      },
      userRepository: { findByMunicipality: vi.fn(async () => []) },
    };
    const [result] = await fetchPublicSources(deps as never, {
      municipalityId: "m1",
      year: 2025,
      userId: "u1",
      sources: ["budget"],
    });
    expect(result).toMatchObject({ ok: true, created: 1 });
    expect(createMany).toHaveBeenCalledWith([
      expect.objectContaining({ title: "Rozpočet obce 2025 – souhrn" }),
    ]);
  });

  it("keeps a short error as it is", async () => {
    const deps = new Proxy(
      {},
      {
        get: () =>
          new Proxy(
            {},
            {
              get: () => () => {
                throw new Error("Obec nemá vyplněné IČO.");
              },
            },
          ),
      },
    );
    const [result] = await fetchPublicSources(deps as never, {
      municipalityId: "m1",
      year: 2024,
      userId: "u1",
      sources: ["wikipedia"],
    });
    expect(result.error).toBe("Obec nemá vyplněné IČO.");
  });

  it("gives each result the public page of its source", async () => {
    const fail = () => {
      throw new Error("Nedostupné.");
    };
    const municipality = {
      id: "m1",
      ico: "00248363",
      munipolisSlug: "kaliste",
    };
    const deps = new Proxy(
      {},
      {
        get: (_t, key) =>
          key === "municipalityRepository"
            ? { findById: async () => municipality, findAll: fail }
            : new Proxy({}, { get: () => fail }),
      },
    );
    const started: string[] = [];
    const results = await fetchPublicSources(
      deps as never,
      {
        municipalityId: "m1",
        year: 2024,
        userId: "u1",
        sources: ["wikipedia", "elections", "budget", "munipolis"],
      },
      { onStart: (r) => started.push(r.href ?? "") },
    );
    const hrefs = Object.fromEntries(results.map((r) => [r.source, r.href]));
    expect(hrefs.wikipedia).toBe("https://cs.wikipedia.org/wiki/2024");
    expect(hrefs.elections).toContain("volby.cz");
    expect(hrefs.budget).toContain("monitor.statnipokladna.gov.cz");
    expect(hrefs.budget).toContain("00248363");
    expect(hrefs.munipolis).toBe("https://kaliste.munipolis.cz");
    expect(started).toEqual(results.map((r) => r.href));
  });
});
