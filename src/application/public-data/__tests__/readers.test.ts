import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Municipality } from "@/domain/entities";
import { fetchByTitle } from "@/infrastructure/wikipedia/wikipedia-client";
import {
  fetchMunicipalElectionResults,
  fetchDistrictElectionResults,
} from "@/infrastructure/csu-elections/csu-elections-client";
import { readWikipediaEvents } from "../../use-cases/fetch-wikipedia-events";
import { readWeather } from "../../use-cases/fetch-weather";
import { readElectionResults } from "../../use-cases/fetch-election-results";
import { readBudget } from "../read-budget";
import { readPopulation } from "../../use-cases/fetch-population";
import { readMunipolis } from "../../use-cases/fetch-munipolis";

vi.mock("@/infrastructure/wikipedia/wikipedia-client", () => ({
  fetchByTitle: vi.fn(),
}));
vi.mock("@/infrastructure/csu-elections/csu-elections-client", () => ({
  fetchMunicipalElectionResults: vi.fn(),
  fetchDistrictElectionResults: vi.fn(),
}));

const municipality = {
  id: "m1",
  name: "Kaliště",
  ico: "00240001",
  cisObce: "123456",
  nutsOkres: "CZ0201",
  munipolisSlug: "kaliste",
  context: { lat: 50, lon: 14 },
} as unknown as Municipality;

/** A repository that fails the test when anything is saved or looked up. */
const untouchedRepository = () => ({
  create: vi.fn(),
  createMany: vi.fn(),
  findByContentHash: vi.fn(),
});

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("readWikipediaEvents", () => {
  it("returns the events of the year, national and world, without saving", async () => {
    vi.mocked(fetchByTitle).mockResolvedValue({
      url: "https://cs.wikipedia.org/wiki/2024",
      extract: `== Události ==
=== Česko ===
13. července – Tenistka Barbora Krejčíková vyhrála Wimbledon.
=== Svět ===
5. listopadu – Ve Spojených státech se konaly prezidentské volby.
== Narození ==`,
    } as Awaited<ReturnType<typeof fetchByTitle>>);

    const entries = await readWikipediaEvents(2024);

    const national = entries.find((e) => e.category === "national");
    const world = entries.find((e) => e.category === "world");
    expect(national).toMatchObject({
      source: "wikipedia",
      type: "fact",
      content: "Tenistka Barbora Krejčíková vyhrála Wimbledon.",
      sourceUrl: "https://cs.wikipedia.org/wiki/2024",
      tags: ["wikipedie", "republika"],
    });
    expect(national?.date).toEqual(new Date(2024, 6, 13));
    expect(world?.tags.slice(0, 2)).toEqual(["wikipedie", "svet"]);
  });

  it("returns nothing when the page is missing", async () => {
    vi.mocked(fetchByTitle).mockResolvedValue(null);
    expect(await readWikipediaEvents(2024)).toEqual([]);
  });
});

describe("readWeather", () => {
  it("returns one entry per month with data, without saving", async () => {
    const findByMunicipalityAndAdapter = vi.fn(async () => ({
      id: "s1",
      config: { stationId: "ST1", stationName: "Křivoklát" },
    }));
    const create = vi.fn();
    const chmuService = {
      fetchDailyWeather: vi.fn(async (_id: string, _y: number, m: number) =>
        m <= 2
          ? [
              { date: `2024-0${m}-01`, element: "T", value: 2, quality: 1 },
              { date: `2024-0${m}-02`, element: "TMI", value: -5, quality: 1 },
              { date: `2024-0${m}-03`, element: "SRA", value: 3, quality: 1 },
            ]
          : [],
      ),
    };

    const entries = await readWeather(
      {
        chmuService: chmuService as never,
        municipalitySourceRepository: {
          findByMunicipalityAndAdapter,
          create,
        } as never,
      },
      municipality,
      2024,
    );

    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      source: "weather",
      title: "Počasí leden 2024 — Kaliště",
      type: "weather",
      category: "pocasi",
      tags: ["pocasi", "leden", "2024"],
      sourceUrl: "https://opendata.chmi.cz/meteorology/climate/",
    });
    expect(entries[0].content).toContain("Průměrná teplota 2°C");
    expect(entries[0].content).toContain("Celkové srážky 3 mm.");
    expect(create).not.toHaveBeenCalled();
  });

  it("throws when every month failed to download", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const chmuService = {
      fetchDailyWeather: vi.fn(async () => {
        throw new Error("503");
      }),
    };
    await expect(
      readWeather(
        {
          chmuService: chmuService as never,
          municipalitySourceRepository: {
            findByMunicipalityAndAdapter: vi.fn(async () => ({
              id: "s1",
              config: { stationId: "ST1" },
            })),
            create: vi.fn(),
          } as never,
        },
        municipality,
        2024,
      ),
    ).rejects.toThrow("ČHMÚ teď nevrací data");
  });

  it("keeps the months that downloaded when one fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const chmuService = {
      fetchDailyWeather: vi.fn(async (_id: string, _y: number, m: number) => {
        if (m === 1) throw new Error("503");
        return m === 2
          ? [{ date: "2024-02-01", element: "SRA", value: 3, quality: 1 }]
          : [];
      }),
    };
    const entries = await readWeather(
      {
        chmuService: chmuService as never,
        municipalitySourceRepository: {
          findByMunicipalityAndAdapter: vi.fn(async () => ({
            id: "s1",
            config: { stationId: "ST1" },
          })),
          create: vi.fn(),
        } as never,
      },
      municipality,
      2024,
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].title).toContain("únor");
  });

  it("returns nothing, not an error, when the station has no data", async () => {
    const chmuService = { fetchDailyWeather: vi.fn(async () => []) };
    await expect(
      readWeather(
        {
          chmuService: chmuService as never,
          municipalitySourceRepository: {
            findByMunicipalityAndAdapter: vi.fn(async () => ({
              id: "s1",
              config: { stationId: "ST1" },
            })),
            create: vi.fn(),
          } as never,
        },
        municipality,
        2024,
      ),
    ).resolves.toEqual([]);
  });

  it("chooses the nearest weather station itself when none is chosen", async () => {
    const create = vi.fn(async (data: object) => ({ id: "s1", ...data }));
    const chmuService = {
      findNearestMeteoStation: vi.fn(async () => ({
        id: "0-20000-0-11464",
        name: "Křivoklát",
      })),
      fetchDailyWeather: vi.fn(async () => []),
    };

    await readWeather(
      {
        chmuService: chmuService as never,
        municipalitySourceRepository: {
          findByMunicipalityAndAdapter: vi.fn(async () => null),
          create,
        } as never,
      },
      municipality,
      2024,
    );

    expect(chmuService.findNearestMeteoStation).toHaveBeenCalledWith(50, 14);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        municipalityId: "m1",
        adapterId: "chmu_weather",
        enabled: true,
        config: { stationId: "0-20000-0-11464", stationName: "Křivoklát" },
      }),
    );
    expect(chmuService.fetchDailyWeather).toHaveBeenCalledWith(
      "0-20000-0-11464",
      2024,
      1,
    );
  });

  it("says the weather is missing without sending the user elsewhere", async () => {
    await expect(
      readWeather(
        {
          chmuService: { findNearestMeteoStation: vi.fn() } as never,
          municipalitySourceRepository: {
            findByMunicipalityAndAdapter: vi.fn(async () => null),
            create: vi.fn(),
          } as never,
        },
        { ...municipality, context: null },
        2024,
      ),
    ).rejects.toThrow(
      "K obci se nepodařilo najít meteorologickou stanici ČHMÚ, počasí proto chybí.",
    );
  });
});

describe("readElectionResults", () => {
  it("returns the results of the elections held in the year, without saving", async () => {
    vi.mocked(fetchMunicipalElectionResults).mockResolvedValue({
      municipalityCode: "123456",
      municipalityName: "Kaliště",
      registeredVoters: 100,
      envelopesIssued: 60,
      turnoutPercent: 60,
      validVotes: 58,
      parties: [
        { partyCode: 1, partyName: "Sdružení", votes: 58, percentage: 100 },
      ],
      candidates: [],
    });
    const repository = untouchedRepository();

    const entries = await readElectionResults(
      { municipalitySourceRepository: repository as never },
      municipality,
      2022,
      ["municipal"],
    );

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      source: "elections",
      title: "Volby do zastupitelstev obcí 2022 — Kaliště",
      type: "statistic",
      category: "volby",
      tags: ["volby", "komunal"],
    });
    expect(entries[0].content).toContain("Účast: 60,0 %");
    expect(repository.createMany).not.toHaveBeenCalled();
    expect(repository.findByContentHash).not.toHaveBeenCalled();
  });

  it("throws when every election download failed", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.mocked(fetchMunicipalElectionResults).mockRejectedValue(
      new Error("503"),
    );
    await expect(
      readElectionResults(
        { municipalitySourceRepository: untouchedRepository() as never },
        municipality,
        2022,
        ["municipal"],
      ),
    ).rejects.toThrow("ČSÚ teď nevrací výsledky voleb");
  });

  it("keeps the elections that answered when another fails", async () => {
    vi.mocked(fetchMunicipalElectionResults).mockResolvedValue({
      municipalityCode: "123456",
      municipalityName: "Kaliště",
      registeredVoters: 100,
      envelopesIssued: 60,
      turnoutPercent: 60,
      validVotes: 58,
      parties: [],
      candidates: [],
    });
    vi.mocked(fetchDistrictElectionResults).mockRejectedValue(new Error("503"));
    const entries = await readElectionResults(
      { municipalitySourceRepository: untouchedRepository() as never },
      municipality,
      2022,
      ["municipal", "regional"],
    );
    expect(fetchDistrictElectionResults).toHaveBeenCalled();
    expect(entries).toHaveLength(1);
    expect(entries[0].title).toContain("Volby do zastupitelstev obcí");
  });

  it("treats an unpublished election (HTTP 404) as nothing, not a failure", async () => {
    vi.mocked(fetchMunicipalElectionResults).mockRejectedValue(
      Object.assign(new Error("HTTP 404"), { status: 404 }),
    );
    await expect(
      readElectionResults(
        { municipalitySourceRepository: untouchedRepository() as never },
        municipality,
        2022,
        ["municipal"],
      ),
    ).resolves.toEqual([]);
  });

  it("returns nothing, not an error, when the elections have no results", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.mocked(fetchMunicipalElectionResults).mockResolvedValue(null);
    await expect(
      readElectionResults(
        { municipalitySourceRepository: untouchedRepository() as never },
        municipality,
        2022,
        ["municipal"],
      ),
    ).resolves.toEqual([]);
  });
});

describe("readBudget", () => {
  const budget = {
    ico: "00240001",
    year: 2024,
    revenue: [
      {
        polozka: "1111",
        nazev: "Daň",
        schvaleny: 0,
        upraveny: 0,
        skutecnost: 6000000,
      },
    ],
    expenditure: [
      {
        polozka: "5021",
        nazev: "Platy",
        schvaleny: 0,
        upraveny: 0,
        skutecnost: 5000000,
      },
    ],
    totalRevenue: 6000000,
    totalExpenditure: 5000000,
    balance: 1000000,
  };

  it("returns one summary asking only for the municipality's IČO", async () => {
    const fetchBudgetsForIcos = vi.fn(
      async () => new Map([["00240001", budget]]),
    );

    const entries = await readBudget(
      { budgetService: { fetchBudgetsForIcos } as never },
      municipality,
      2024,
    );

    expect(fetchBudgetsForIcos).toHaveBeenCalledWith(["00240001"], 2024);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      source: "budget",
      title: "Rozpočet obce 2024 – souhrn",
      type: "statistic",
      category: "finance",
      tags: ["rozpocet", "monitor-sp"],
    });
    expect(entries[0].content).toContain("Daň:");
  });

  it("returns nothing for a budget without figures", async () => {
    const empty = { ...budget, totalRevenue: 0, totalExpenditure: 0 };
    const entries = await readBudget(
      {
        budgetService: {
          fetchBudgetsForIcos: async () => new Map([["00240001", empty]]),
        } as never,
      },
      municipality,
      2024,
    );
    expect(entries).toEqual([]);
  });
});

describe("readPopulation", () => {
  it("returns the population movement of the single municipality", async () => {
    const fetchPopulationData = vi.fn(async () => ({
      cisObce: "123456",
      year: 2024,
      populationStart: 1000,
      populationEnd: 1010,
      births: 10,
      deaths: 5,
      immigrated: 20,
      emigrated: 15,
      naturalIncrease: 5,
      totalIncrease: 10,
      marriages: 4,
      divorces: 1,
    }));

    const entries = await readPopulation(
      { populationService: { fetchPopulationData } as never },
      municipality,
      2024,
    );

    expect(fetchPopulationData).toHaveBeenCalledWith("123456", 2024);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      source: "population",
      title: "Pohyb obyvatelstva 2024",
      type: "statistic",
      category: "population",
      tags: ["obyvatelstvo", "csu"],
    });
    expect(entries[0].content).toContain("Počet obyvatel k 1. 1. 2024: 1000");
  });
});

describe("readMunipolis", () => {
  it("keeps only the posts dated in the year", async () => {
    const fetchPosts = vi.fn(async () => [
      {
        title: "Uzavírka silnice",
        content: "Silnice bude uzavřena.",
        date: new Date(2024, 4, 3),
        url: "https://munipolis.example/1",
        guid: "g1",
      },
      {
        title: "Loňské hlášení",
        content: "Starší zpráva.",
        date: new Date(2023, 4, 3),
        url: "https://munipolis.example/2",
        guid: "g2",
      },
    ]);

    const entries = await readMunipolis(
      { munipolisService: { fetchPosts } as never },
      municipality,
      2024,
    );

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      source: "munipolis",
      title: "Uzavírka silnice",
      type: "event",
      category: "infrastruktura",
      tags: ["munipolis"],
      sourceUrl: "https://munipolis.example/1",
    });
  });
});
