import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Municipality } from "@/domain/entities";
import type { MunicipalityBudget } from "@/domain/services";
import { MATERIAL_ITEM_MAX_CHARS } from "../../chronicle/materials";
import { fetchByTitle } from "@/infrastructure/wikipedia/wikipedia-client";
import {
  fetchMunicipalElectionResults,
  fetchDistrictElectionResults,
  fetchPresidentialResults,
} from "@/infrastructure/csu-elections/csu-elections-client";
import { fetchSenateResults } from "@/infrastructure/csu-elections/senate-results";
import { readWikipediaEvents } from "../../use-cases/fetch-wikipedia-events";
import { readWeather } from "../../use-cases/fetch-weather";
import { readHydro } from "../../use-cases/fetch-hydro";
import { readElectionResults } from "../../use-cases/fetch-election-results";
import { readBudget } from "../read-budget";
import { readPopulation } from "../../use-cases/fetch-population";
import { readMunipolis } from "../../use-cases/fetch-munipolis";
import { SourceUnavailableError } from "../types";

vi.mock("@/infrastructure/wikipedia/wikipedia-client", () => ({
  fetchByTitle: vi.fn(),
}));
vi.mock("@/infrastructure/csu-elections/csu-elections-client", () => ({
  fetchMunicipalElectionResults: vi.fn(),
  fetchDistrictElectionResults: vi.fn(),
  fetchPresidentialResults: vi.fn(),
}));
vi.mock("@/infrastructure/csu-elections/senate-results", () => ({
  fetchSenateResults: vi.fn(),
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

  it("cuts a long event's title at a word, so the writer sees it once", async () => {
    const long = `${"Vláda schválila ".repeat(15)}zákon.`;
    vi.mocked(fetchByTitle).mockResolvedValue({
      url: "https://cs.wikipedia.org/wiki/2024",
      extract: `== Události ==
=== Česko ===
13. července – ${long}
== Narození ==`,
    } as Awaited<ReturnType<typeof fetchByTitle>>);

    const [event] = await readWikipediaEvents(2024);

    expect(event.content).toBe(long);
    expect(event.title.length).toBeLessThanOrEqual(200);
    expect(long.startsWith(event.title)).toBe(true);
    expect(long[event.title.length]).toBe(" ");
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
      title: "Počasí leden 2024 – Kaliště",
      type: "weather",
      category: "pocasi",
      tags: ["pocasi", "leden", "2024"],
      sourceUrl: "https://opendata.chmi.cz/meteorology/climate/",
    });
    expect(entries[0].content).toContain("Průměrná teplota 2 °C");
    expect(entries[0].content).toContain(
      "Celkové srážky 3 mm (nejvíc 3 mm dne 3.1.).",
    );
    expect(create).not.toHaveBeenCalled();
  });

  it("writes the numbers the Czech way, one period after the last date", async () => {
    const chmuService = {
      fetchDailyWeather: vi.fn(async (_id: string, _y: number, m: number) =>
        m === 1
          ? [
              { date: "2024-01-09", element: "T", value: -0.5, quality: 1 },
              { date: "2024-01-24", element: "T", value: 0.9, quality: 1 },
              { date: "2024-01-09", element: "TMI", value: -12.4, quality: 1 },
              { date: "2024-01-24", element: "TMA", value: 11.5, quality: 1 },
              { date: "2024-01-05", element: "SRA", value: 24.6, quality: 1 },
            ]
          : [],
      ),
    };

    const [january] = await readWeather(
      {
        chmuService: chmuService as never,
        municipalitySourceRepository: {
          findByMunicipalityAndAdapter: vi.fn(async () => ({
            id: "s1",
            config: { stationId: "ST1", stationName: "Křivoklát" },
          })),
          create: vi.fn(),
        } as never,
      },
      municipality,
      2024,
    );

    expect(january.content).toContain(
      "Průměrná teplota 0,2 °C (min -12,4 °C dne 9.1.), max 11,5 °C dne 24.1. Mrzlo 1 den (9.1.). Celkové srážky 24,6 mm (nejvíc 24,6 mm dne 5.1.).",
    );
  });

  /** Station ST1 (Křivoklát) and ST2 (Lány) near the municipality at 50, 14. */
  const stations = [
    { id: "ST1", name: "Křivoklát", lat: 50.03, lon: 14 },
    { id: "ST2", name: "Lány", lat: 50.1, lon: 14 },
  ];
  const chosenStation = () =>
    ({
      findByMunicipalityAndAdapter: vi.fn(async () => ({
        id: "s1",
        config: { stationId: "ST1", stationName: "Křivoklát" },
      })),
      create: vi.fn(),
      mergeConfigIf: vi.fn(async () => true),
    }) as never;

  describe("a station that has measured for too few years", () => {
    const monthly = (from: number, to: number, t: number, sra: number) => {
      const history = [];
      for (let year = from; year <= to; year += 1) {
        for (let month = 1; month <= 12; month += 1) {
          history.push({ element: "T", year, month, value: t });
          history.push({ element: "SRA", year, month, value: sra });
        }
      }
      return history;
    };
    const chmu = (histories: Record<string, unknown[]>) => ({
      fetchMeteoStations: vi.fn(async () => stations),
      fetchDailyWeather: vi.fn(async (_id: string, _y: number, m: number) =>
        m === 1
          ? [
              { date: "2024-01-01", element: "T", value: 2, quality: 1 },
              { date: "2024-01-03", element: "SRA", value: 30, quality: 1 },
            ]
          : [],
      ),
      fetchTemperaturePeriods: vi.fn(
        async () =>
          new Map([["ST2", [{ from: "1990-01-01T00:00:00Z", to: null }]]]),
      ),
      fetchMonthlyClimate: vi.fn(async (id: string) => {
        if (!(id in histories)) throw new Error("CHMU API error: 503");
        return histories[id];
      }),
    });
    const january = async (service: ReturnType<typeof chmu>) => {
      const [entry] = await readWeather(
        {
          chmuService: service as never,
          municipalitySourceRepository: chosenStation(),
        },
        municipality,
        2024,
      );
      return entry.content;
    };

    it("tells how the month stood at the nearest station with a longer history", async () => {
      const content = await january(
        chmu({
          // Five years: too few for a usual value of its own.
          ST1: monthly(2019, 2024, 0, 40),
          // Lány: usually 1 °C and 50 mm, this January 3 °C and 25 mm.
          ST2: [...monthly(2000, 2023, 1, 50), ...monthly(2024, 2024, 3, 25)],
        }),
      );
      expect(content).toContain(
        "Stanice obce měří příliš krátce na srovnání s dřívějšími lety. Nejbližší stanice s delší řadou, ČHMÚ Lány, 11,1 km od obce, měla proti svému průměru téhož měsíce z dřívějších let: teplota o 2 °C vyšší (proti letům 2000–2023), srážky 50 % (proti letům 2000–2023). Do kroniky z toho patří jen, o kolik byl měsíc teplejší nebo chladnější a sušší nebo deštivější než obvykle – tuto stanici ani výpočet nejmenuj.",
      );
      // The other station's own values are not the municipality's.
      expect(content).not.toContain("průměr let");
    });

    it("keeps the station's own comparison when it has one", async () => {
      const service = chmu({
        ST1: monthly(2000, 2023, 1, 60),
        ST2: monthly(2000, 2024, 1, 50),
      });
      const content = await january(service);
      expect(content).toContain(
        "Proti průměru téhož měsíce z dřívějších let na téže stanici: teplota o 1 °C vyšší (průměr let 2000–2023 1 °C), srážky 50 % (průměr let 2000–2023 60 mm).",
      );
      expect(content).not.toContain("Stanice obce měří příliš krátce");
      expect(service.fetchTemperaturePeriods).not.toHaveBeenCalled();
    });

    it("leaves the comparison out when no station near has a long history", async () => {
      const content = await january(
        chmu({
          ST1: monthly(2019, 2024, 0, 40),
          ST2: monthly(2020, 2024, 1, 50),
        }),
      );
      expect(content).not.toContain("Proti průměru");
      expect(content).not.toContain("Stanice obce měří");
    });

    it("leaves the comparison out when the station's history cannot be downloaded", async () => {
      const service = chmu({ ST2: monthly(2000, 2024, 1, 50) });
      const content = await january(service);
      expect(content).not.toContain("Stanice obce měří");
      expect(service.fetchTemperaturePeriods).not.toHaveBeenCalled();
    });
  });

  describe("the temperature from a station near", () => {
    /** ST1 measures only the precipitation; ST2 and ST3 are further away. */
    const near = [
      ...stations,
      { id: "ST3", name: "Rakovník", lat: 50.2, lon: 14 },
    ];
    const day = (m: number, element: string) => [
      {
        date: `2024-${String(m).padStart(2, "0")}-01`,
        element,
        value: element === "T" ? 2 : 3,
        quality: 1,
      },
    ];
    const notFound = () =>
      Object.assign(new Error("CHMU API error: 404"), { status: 404 });
    type Period = { from: string; to: string | null };
    /** Measured the daily mean temperature since 1990, and still does. */
    const always: Period[] = [{ from: "1990-01-01T00:00:00Z", to: null }];
    type Answer = (month: number) => Promise<unknown[]>;
    /**
     * ČHMÚ answering each station's months, and its metadata saying when
     * the stations measured the temperature (by default ST2 and ST3 always).
     */
    const chmu = (
      answers: Record<string, Answer>,
      periods: Record<string, Period[]> | Error = { ST2: always, ST3: always },
    ) => ({
      fetchMeteoStations: vi.fn(async () => near),
      fetchDailyWeather: vi.fn(async (id: string, _y: number, m: number) =>
        answers[id] ? answers[id](m) : [],
      ),
      fetchTemperaturePeriods: vi.fn(async () => {
        if (periods instanceof Error) throw periods;
        return new Map(Object.entries(periods));
      }),
    });
    const precipitationOnly: Answer = async (m) => day(m, "SRA");
    const temperature: Answer = async (m) => day(m, "T");
    const sources = (config: object = {}) => ({
      findByMunicipalityAndAdapter: vi.fn(async () => ({
        id: "s1",
        config: { stationId: "ST1", stationName: "Křivoklát", ...config },
      })),
      create: vi.fn(),
      update: vi.fn(async () => ({})),
      mergeConfigIf: vi.fn(async () => true),
    });
    const read = (
      chmuService: ReturnType<typeof chmu>,
      repository = sources(),
    ) =>
      readWeather(
        {
          chmuService: chmuService as never,
          municipalitySourceRepository: repository as never,
        },
        municipality,
        2024,
      );
    const asked = (service: ReturnType<typeof chmu>) =>
      service.fetchDailyWeather.mock.calls.map(([id]) => id);
    const remembering = (id: string, name: string) => [
      "m1",
      "chmu_weather",
      { key: "stationId", value: "ST1" },
      { temperatureStationId: id, temperatureStationName: name },
    ];

    it("takes it from the nearest station that measured it all year, by ČHMÚ's metadata, without asking others", async () => {
      const repository = sources();
      const service = chmu(
        { ST1: precipitationOnly, ST2: temperature, ST3: temperature },
        {
          ST2: [{ from: "1990-01-01T00:00:00Z", to: "2020-12-31T23:59:00Z" }],
          ST3: always,
        },
      );
      const [january] = await read(service, repository);
      expect(january.content).toContain(
        "Teplota ze stanice ČHMÚ Rakovník, 22,2 km od obce.",
      );
      expect(asked(service)).not.toContain("ST2");
      expect(repository.mergeConfigIf).toHaveBeenCalledWith(
        ...remembering("ST3", "Rakovník"),
      );
    });

    it("prefers a station that measured it all year to a nearer one that measured part of it", async () => {
      const service = chmu(
        { ST1: precipitationOnly, ST2: temperature, ST3: temperature },
        { ST2: [{ from: "2024-07-01T00:00:00Z", to: null }], ST3: always },
      );
      const [january] = await read(service);
      expect(january.content).toContain("Teplota ze stanice ČHMÚ Rakovník");
    });

    it("takes a station that measured part of the year when none measured all of it, without remembering it", async () => {
      const repository = sources();
      const service = chmu(
        {
          ST1: precipitationOnly,
          ST2: async (m) => day(m, m >= 7 ? "T" : "SRA"),
        },
        { ST2: [{ from: "2024-07-01T00:00:00Z", to: null }] },
      );
      const entries = await read(service, repository);
      expect(entries[0].content).not.toContain("teplota");
      expect(entries[6].content).toContain("Teplota ze stanice ČHMÚ Lány");
      expect(repository.mergeConfigIf).not.toHaveBeenCalled();
    });

    it("fails, to be tried again, when ČHMÚ's metadata cannot be downloaded", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const service = chmu(
        { ST1: precipitationOnly, ST2: temperature },
        Object.assign(new Error("CHMU API error: 503"), { status: 503 }),
      );
      const error = await read(service).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(SourceUnavailableError);
      expect(asked(service)).not.toContain("ST2");
    });

    it("fails when a month's temperature cannot be downloaded", async () => {
      const service = chmu({
        ST1: precipitationOnly,
        ST2: async (m) => {
          if (m === 2) throw new Error("CHMU API error: 503");
          return day(m, "T");
        },
      });
      await expect(read(service)).rejects.toThrow();
    });

    it("looks for it in the first month the station answered", async () => {
      const service = chmu({
        ST1: async (m) => {
          if (m === 1) throw new Error("CHMU API error: 503");
          return day(m, "SRA");
        },
        ST2: temperature,
      });
      const entries = await read(service);
      expect(entries[0].title).toContain("únor");
      expect(entries[0].content).toContain("Průměrná teplota 2 °C");
    });

    it("remembers the station that measures the temperature, while the setting has the station it was found for", async () => {
      const repository = sources();
      await read(
        chmu({ ST1: precipitationOnly, ST2: temperature }),
        repository,
      );
      expect(repository.mergeConfigIf).toHaveBeenCalledTimes(1);
      // One statement that leaves a station chosen meanwhile as it is.
      expect(repository.mergeConfigIf).toHaveBeenCalledWith(
        ...remembering("ST2", "Lány"),
      );
      expect(repository.update).not.toHaveBeenCalled();
    });

    it("does not remember a station the metadata chose when its data gave no temperature", async () => {
      const repository = sources();
      // The metadata says Lány measured the temperature all year, but its
      // files hold only the precipitation.
      const service = chmu({ ST1: precipitationOnly, ST2: precipitationOnly });
      const [january] = await read(service, repository);
      expect(asked(service)).toContain("ST2");
      expect(january.content).not.toContain("Teplota ze stanice");
      expect(repository.mergeConfigIf).not.toHaveBeenCalled();
    });

    it("reads the weather when the station cannot be remembered", async () => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const repository = sources();
      repository.mergeConfigIf.mockRejectedValue(new Error("databáze"));
      const [january] = await read(
        chmu({ ST1: precipitationOnly, ST2: temperature }),
        repository,
      );
      expect(january.content).toContain("Průměrná teplota 2 °C");
    });

    describe("without ČHMÚ's metadata for the year", () => {
      it("asks the stations near when ČHMÚ has no metadata (HTTP 404)", async () => {
        const repository = sources();
        const service = chmu(
          { ST1: precipitationOnly, ST2: temperature },
          notFound(),
        );
        const [january] = await read(service, repository);
        expect(january.content).toContain("Teplota ze stanice ČHMÚ Lány");
        expect(repository.mergeConfigIf).toHaveBeenCalledWith(
          ...remembering("ST2", "Lány"),
        );
      });

      it("asks the stations near when the metadata knows no station for the year", async () => {
        const service = chmu({ ST1: precipitationOnly, ST2: temperature }, {});
        const [january] = await read(service);
        expect(january.content).toContain("Teplota ze stanice ČHMÚ Lány");
      });

      it("fails, to be tried again, when a station near could not be asked", async () => {
        const service = chmu(
          {
            ST1: precipitationOnly,
            ST2: async () => {
              throw new Error("The operation was aborted due to timeout");
            },
            ST3: precipitationOnly,
          },
          notFound(),
        );
        const error = await read(service).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(Error);
        expect(error).not.toBeInstanceOf(SourceUnavailableError);
      });

      it("has no temperature, without failing, when every station near answered without it", async () => {
        const repository = sources();
        const service = chmu(
          {
            ST1: precipitationOnly,
            ST2: async () => {
              throw notFound();
            },
            ST3: precipitationOnly,
          },
          notFound(),
        );
        const entries = await read(service, repository);
        // Twelve months and the year at a glance.
        expect(entries).toHaveLength(13);
        expect(entries[0].content).not.toContain("teplota");
        expect(repository.mergeConfigIf).not.toHaveBeenCalled();
      });

      it("does not remember a station further away when a closer one could not be asked", async () => {
        const repository = sources();
        const service = chmu(
          {
            ST1: precipitationOnly,
            ST2: async () => {
              throw new Error("CHMU API error: 503");
            },
            ST3: temperature,
          },
          notFound(),
        );
        const [january] = await read(service, repository);
        // The read takes it; a later read looks again.
        expect(january.content).toContain(
          "Teplota ze stanice ČHMÚ Rakovník, 22,2 km od obce.",
        );
        expect(repository.mergeConfigIf).not.toHaveBeenCalled();
      });
    });

    describe("the remembered station", () => {
      const rakovnik = {
        temperatureStationId: "ST3",
        temperatureStationName: "Rakovník",
      };

      it("gives the temperature without looking for one", async () => {
        const repository = sources(rakovnik);
        const service = chmu({
          ST1: precipitationOnly,
          ST2: temperature,
          ST3: temperature,
        });
        const [january] = await read(service, repository);
        expect(asked(service)).not.toContain("ST2");
        expect(service.fetchTemperaturePeriods).not.toHaveBeenCalled();
        expect(january.content).toContain(
          "Teplota ze stanice ČHMÚ Rakovník, 22,2 km od obce.",
        );
        expect(repository.mergeConfigIf).not.toHaveBeenCalled();
      });

      it("stays for a month it has no temperature of, which a station found for the read fills", async () => {
        const repository = sources(rakovnik);
        const service = chmu({
          ST1: precipitationOnly,
          ST2: temperature,
          // June without the temperature.
          ST3: async (m) => day(m, m === 6 ? "SRA" : "T"),
        });
        const entries = await read(service, repository);
        expect(entries[0].content).toContain(
          "Teplota ze stanice ČHMÚ Rakovník",
        );
        expect(entries[5].content).toContain("Teplota ze stanice ČHMÚ Lány");
        expect(entries[6].content).toContain(
          "Teplota ze stanice ČHMÚ Rakovník",
        );
        expect(repository.mergeConfigIf).not.toHaveBeenCalled();
      });

      it("is replaced when it gave no temperature all year", async () => {
        const repository = sources(rakovnik);
        const service = chmu({
          ST1: precipitationOnly,
          ST2: temperature,
          ST3: precipitationOnly,
        });
        const entries = await read(service, repository);
        expect(entries[0].content).toContain("Teplota ze stanice ČHMÚ Lány");
        expect(entries[11].content).toContain("Průměrná teplota 2 °C");
        expect(repository.mergeConfigIf).toHaveBeenCalledTimes(1);
        expect(repository.mergeConfigIf).toHaveBeenCalledWith(
          ...remembering("ST2", "Lány"),
        );
      });
    });
  });

  it("names the station and how far it is from the municipality", async () => {
    const chmuService = {
      fetchMeteoStations: vi.fn(async () => stations),
      fetchDailyWeather: vi.fn(async (_id: string, _y: number, m: number) =>
        m === 1
          ? [{ date: "2024-01-01", element: "T", value: 2, quality: 1 }]
          : [],
      ),
    };

    const [january] = await readWeather(
      {
        chmuService: chmuService as never,
        municipalitySourceRepository: chosenStation(),
      },
      municipality,
      2024,
    );

    expect(january.content).toMatch(
      /^Měřeno na stanici ČHMÚ Křivoklát, 3,3 km od obce\. Průměrná teplota 2 °C/,
    );
  });

  it("names the station the temperature came from when the municipality's does not measure it", async () => {
    const chmuService = {
      fetchMeteoStations: vi.fn(async () => stations),
      fetchDailyWeather: vi.fn(async (id: string, _y: number, m: number) =>
        id === "ST1"
          ? [{ date: `2024-0${m}-01`, element: "SRA", value: 3, quality: 1 }]
          : [{ date: `2024-0${m}-01`, element: "T", value: 2, quality: 1 }],
      ),
      fetchTemperaturePeriods: vi.fn(
        async () =>
          new Map([["ST2", [{ from: "1990-01-01T00:00:00Z", to: null }]]]),
      ),
    };

    const [january] = await readWeather(
      {
        chmuService: chmuService as never,
        municipalitySourceRepository: chosenStation(),
      },
      municipality,
      2024,
    );

    expect(january.content).toContain(
      "Měřeno na stanici ČHMÚ Křivoklát, 3,3 km od obce. Teplota ze stanice ČHMÚ Lány, 11,1 km od obce.",
    );
    expect(january.content).toContain("Průměrná teplota 2 °C");
  });

  it("names the station from its setting when the station list cannot be downloaded", async () => {
    const chmuService = {
      fetchMeteoStations: vi.fn(async () => {
        throw new Error("CHMU API error: 503");
      }),
      fetchDailyWeather: vi.fn(async (_id: string, _y: number, m: number) =>
        m === 1
          ? [{ date: "2024-01-01", element: "T", value: 2, quality: 1 }]
          : [],
      ),
    };

    const [january] = await readWeather(
      {
        chmuService: chmuService as never,
        municipalitySourceRepository: chosenStation(),
      },
      municipality,
      2024,
    );

    expect(january.content).toMatch(
      /^Měřeno na stanici ČHMÚ Křivoklát\. Průměrná teplota 2 °C/,
    );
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
      fetchMeteoStations: vi.fn(async () => []),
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

  it("says the municipality has no station, which is not an outage", async () => {
    const noStation = (
      found: object | null,
      context: object | null = municipality.context as object,
    ) =>
      readWeather(
        {
          chmuService: {
            findNearestMeteoStation: vi.fn(async () => null),
          } as never,
          municipalitySourceRepository: {
            findByMunicipalityAndAdapter: vi.fn(async () => found),
            create: vi.fn(),
          } as never,
        },
        { ...municipality, context } as Municipality,
        2024,
      );
    // No location to look for one, none near, or none chosen on purpose.
    for (const reading of [
      noStation(null, null),
      noStation(null),
      noStation({ id: "s1", config: {} }),
    ]) {
      const error = await reading.catch((e: unknown) => e);
      expect(error).toBeInstanceOf(SourceUnavailableError);
      expect((error as Error).message).toBe("obec nemá stanici ČHMÚ");
    }
  });

  it("fails, and is tried again, when the station list cannot be downloaded", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const error = await readWeather(
      {
        chmuService: {
          findNearestMeteoStation: vi.fn(async () => {
            throw new Error("CHMU API error: 503");
          }),
        } as never,
        municipalitySourceRepository: {
          findByMunicipalityAndAdapter: vi.fn(async () => null),
          create: vi.fn(),
        } as never,
      },
      municipality,
      2024,
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(SourceUnavailableError);
  });
});

describe("readHydro", () => {
  const zbecno = {
    stationId: "H1",
    stationName: "Zbečno",
    streamName: "Berounka",
  };
  /** Zbečno is listed 3,3 km from the municipality at 50, 14. */
  const listed = {
    id: "H1",
    code: "194500",
    name: "Zbečno",
    streamName: "Berounka",
    lat: 50.03,
    lon: 14,
    spa1h: 240,
    spa2h: 320,
    spa3h: 400,
  };
  const day = (
    date: string,
    level: number | null,
    discharge: number | null,
  ) => ({
    date,
    level,
    discharge,
  });
  /** May has a flood: two days at the 1st level, one at the 2nd. */
  const may = [
    day("2024-05-02", 250, 95.7),
    day("2024-05-03", 330, 212),
    day("2024-05-04", 200, 60.5),
  ];
  type Days = ReturnType<typeof day>[];
  const chmu = (
    days: (id: string) => Promise<Days>,
    stations: unknown[] = [listed],
    readings: "hourly" | "daily" = "hourly",
  ) => ({
    fetchHydroStations: vi.fn(async () => stations),
    fetchHydroYear: vi.fn(async (id: string, _year: number) => ({
      readings,
      days: await days(id),
    })),
  });
  const read = (
    chmuService: ReturnType<typeof chmu>,
    stations: (typeof zbecno)[] = [zbecno],
  ) =>
    readHydro(
      { chmuService: chmuService as never },
      municipality,
      stations,
      2024,
    );
  const notFound = () =>
    Object.assign(new Error("CHMU API error: 404"), { status: 404 });

  it("returns one entry per station and month with data, from the hourly readings", async () => {
    const entries = await read(chmu(async () => may));

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      source: "hydro",
      title: "Vodní stav – Berounka, Zbečno – květen 2024",
      type: "weather",
      category: "voda",
      tags: ["voda", "květen", "2024"],
      date: new Date("2024-05-01"),
      dateEnd: new Date("2024-05-31"),
      sourceUrl: "https://opendata.chmi.cz/hydrology/historical/data/hourly/",
    });
    expect(entries[0].content).toBe(
      "Z hodinových měření vodoměrné stanice ČHMÚ Zbečno na toku Berounka, 3,3 km od obce. " +
        "Nejvyšší průtok 212 m³/s dne 3.5. Nejvyšší vodní stav 330 cm dne 3.5. " +
        "Dny, kdy vodní stav dosáhl stupně povodňové aktivity: " +
        "1. stupeň (240 cm) 2 dny, 2. stupeň (320 cm) 1 den, 3. stupeň (400 cm) 0 dní.",
    );
  });

  it("calls the daily means daily means when ČHMÚ has only them for the year", async () => {
    const [may5] = await read(chmu(async () => may, [listed], "daily"));

    expect(may5.sourceUrl).toBe(
      "https://opendata.chmi.cz/hydrology/historical/data/daily/",
    );
    expect(may5.content).toBe(
      "Z průměrných denních hodnot vodoměrné stanice ČHMÚ Zbečno na toku Berounka, 3,3 km od obce " +
        "(hodinová měření roku ČHMÚ nezveřejnil). " +
        "Nejvyšší průměrný denní průtok 212 m³/s dne 3.5. " +
        "Nejvyšší průměrný denní vodní stav 330 cm dne 3.5. " +
        "Dny, kdy průměrný denní vodní stav dosáhl stupně povodňové aktivity: " +
        "1. stupeň (240 cm) 2 dny, 2. stupeň (320 cm) 1 den, 3. stupeň (400 cm) 0 dní.",
    );
  });

  it("writes the values as ČHMÚ gives them, with a decimal comma", async () => {
    const [january] = await read(
      chmu(async () => [day("2024-01-09", 175.5, 65.7)]),
    );
    expect(january.content).toContain(
      "Nejvyšší průtok 65,7 m³/s dne 9.1. Nejvyšší vodní stav 175,5 cm dne 9.1.",
    );
  });

  it("says when the water stayed below the flood-warning levels", async () => {
    const [january] = await read(
      chmu(async () => [day("2024-01-09", 175, 65.7)]),
    );
    expect(january.content).toContain(
      "Vodní stav nedosáhl 1. stupně povodňové aktivity (240 cm).",
    );
  });

  it("says only that the daily mean stayed below them when ČHMÚ has only the daily means", async () => {
    const [january] = await read(
      chmu(async () => [day("2024-01-09", 175, 65.7)], [listed], "daily"),
    );
    expect(january.content).toContain(
      "Průměrný denní vodní stav nedosáhl 1. stupně povodňové aktivity (240 cm).",
    );
  });

  it("says nothing of the flood-warning levels when ČHMÚ gives no water level", async () => {
    // Older years of some stations have only the discharge.
    const [january] = await read(
      chmu(async () => [day("2024-01-09", null, 14.4)], [listed], "daily"),
    );
    expect(january.content).toContain("Nejvyšší průměrný denní průtok 14,4");
    expect(january.content).not.toContain("povodňové");
  });

  it("leaves out flood-warning levels the station does not have", async () => {
    const [january] = await read(
      chmu(
        async () => [day("2024-01-09", 175, 65.7)],
        [{ ...listed, spa1h: null, spa2h: null, spa3h: null }],
      ),
    );
    expect(january.content).not.toContain("povodňové");
  });

  it("names the station from its setting when ČHMÚ's list does not have it", async () => {
    const [may5] = await read(chmu(async () => may, []));
    expect(may5.content).toMatch(
      /^Z hodinových měření vodoměrné stanice ČHMÚ Zbečno na toku Berounka\. Nejvyšší průtok/,
    );
    expect(may5.content).not.toContain("povodňové");
  });

  it("reads every chosen station, each year in one download", async () => {
    const service = chmu(async (id) =>
      id === "H2" ? [...may, day("2024-06-01", 80, 2)] : may,
    );
    const entries = await read(service, [
      zbecno,
      {
        stationId: "H2",
        stationName: "Roztoky",
        streamName: "Rakovnický potok",
      },
    ]);
    expect(entries.map((e) => e.title)).toEqual([
      "Vodní stav – Berounka, Zbečno – květen 2024",
      "Vodní stav – Rakovnický potok, Roztoky – květen 2024",
      "Vodní stav – Rakovnický potok, Roztoky – červen 2024",
    ]);
    expect(service.fetchHydroYear.mock.calls).toEqual([
      ["H1", 2024],
      ["H2", 2024],
    ]);
  });

  it("returns nothing for a station without data for the year (HTTP 404)", async () => {
    const service = chmu(async () => {
      throw notFound();
    });
    await expect(read(service)).resolves.toEqual([]);
  });

  it("fails when a station's year fails to download", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = await read(
      chmu(async (id) => {
        if (id === "H2") throw new Error("CHMU API error: 503");
        return may;
      }),
      [zbecno, { stationId: "H2", stationName: "Roztoky", streamName: "" }],
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(SourceUnavailableError);
    expect((error as Error).message).toBe(
      "ČHMÚ teď nevrací vodní stavy stanice Roztoky",
    );
  });

  it("fails when ČHMÚ's list of stations cannot be downloaded", async () => {
    const service = chmu(async () => may);
    service.fetchHydroStations.mockRejectedValue(
      new Error("CHMU API error: 503"),
    );
    await expect(read(service)).rejects.toThrow();
  });
});

describe("readElectionResults", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    // The municipality's Senate district is not up for election.
    vi.mocked(fetchSenateResults).mockResolvedValue(null);
  });

  it("sets the municipality's Senate vote against its whole district", async () => {
    vi.mocked(fetchDistrictElectionResults).mockResolvedValue(null);
    vi.mocked(fetchSenateResults).mockResolvedValue({
      districtNumber: 65,
      districtName: "Šumperk",
      elected: "Stanislav Balík",
      rounds: [
        {
          round: 1,
          registeredVoters: 1555,
          envelopesIssued: 481,
          turnoutPercent: 30.93,
          validVotes: 456,
          candidates: [
            { name: "Stanislav Balík", votes: 298, percentage: 65.35 },
            { name: "Miroslav Adámek", votes: 135, percentage: 29.61 },
          ],
          district: {
            name: "Šumperk",
            turnoutPercent: 27.4,
            percentages: { "Stanislav Balík": 44.38, "Miroslav Adámek": 48.24 },
          },
        },
      ],
    });
    const entries = await readElectionResults(
      { municipalitySourceRepository: untouchedRepository() as never },
      municipality,
      // Senate, regional and European elections.
      2024,
    );
    expect(fetchSenateResults).toHaveBeenCalledWith(
      expect.objectContaining({
        results: expect.stringContaining("senat/20240920"),
      }),
      "123456",
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].title).toBe("Volby do Senátu 2024 – Kaliště");
    expect(entries[0].content).toContain("senátní obvod č. 65 Šumperk");
    expect(entries[0].content).toContain(
      "Senátorem za obvod byl zvolen: Stanislav Balík.",
    );
    expect(entries[0].content).toContain(
      "1. kolo v obci – účast 30,9 % (481 ze 1555 zapsaných voličů, 456 platných hlasů; v celém obvodu byla účast 27,4 %):",
    );
    expect(entries[0].content).toContain(
      "1. Stanislav Balík – 298 hlasů (65,35 %; v celém obvodu 44,38 %)",
    );
  });

  it("counts a failed Senate download as a failure", async () => {
    vi.mocked(fetchDistrictElectionResults).mockRejectedValue(new Error("503"));
    vi.mocked(fetchSenateResults).mockRejectedValue(new Error("503"));
    await expect(
      readElectionResults(
        { municipalitySourceRepository: untouchedRepository() as never },
        municipality,
        2024,
      ),
    ).rejects.toThrow("ČSÚ teď nevrací výsledky voleb");
  });

  it("returns the results of the elections held in the year, without saving", async () => {
    vi.mocked(fetchMunicipalElectionResults).mockResolvedValue({
      seats: 7,
      registeredVoters: 100,
      envelopesIssued: 60,
      turnoutPercent: 60,
      parties: [
        {
          name: "Sdružení",
          votes: 380,
          percentage: 100,
          candidates: 7,
          seats: 7,
          elected: [{ name: "Jana Nová", votes: 58 }],
        },
      ],
    });
    const repository = untouchedRepository();

    const entries = await readElectionResults(
      { municipalitySourceRepository: repository as never },
      municipality,
      2022,
    );

    // The year's election, and the council that sat when the year began.
    expect(entries).toHaveLength(2);
    expect(fetchMunicipalElectionResults).toHaveBeenCalledWith(
      expect.stringContaining("kv2018"),
    );
    expect(entries[1]).toMatchObject({
      title: "Zastupitelstvo zvolené v roce 2018 – Kaliště",
      tags: ["volby", "zastupitelstvo"],
    });
    expect(entries[1].content).toContain(
      "Na začátku roku 2022 úřadovalo zastupitelstvo o 7 členech zvolené v roce 2018.",
    );
    expect(entries[1].content).toContain("- Sdružení (7): Jana Nová");
    expect(entries[0]).toMatchObject({
      source: "elections",
      title: "Volby do zastupitelstev obcí 2022 – Kaliště",
      type: "statistic",
      category: "volby",
      tags: ["volby", "komunal"],
    });
    expect(entries[0].content).toContain(
      "Volilo se 7 členů zastupitelstva. Účast: 60,0 % (60 ze 100 zapsaných voličů).",
    );
    expect(entries[0].content).toContain(
      "1. Sdružení – 380 hlasů (100,00 %), kandidátů 7, mandátů 7. Zvoleni: Jana Nová (58 hlasů)",
    );
    expect(repository.createMany).not.toHaveBeenCalled();
    expect(repository.findByContentHash).not.toHaveBeenCalled();
  });

  it("throws when every election download failed", async () => {
    vi.mocked(fetchMunicipalElectionResults).mockRejectedValue(
      new Error("503"),
    );
    await expect(
      readElectionResults(
        { municipalitySourceRepository: untouchedRepository() as never },
        municipality,
        2022,
      ),
    ).rejects.toThrow("ČSÚ teď nevrací výsledky voleb");
  });

  it("keeps the elections that answered when another fails", async () => {
    vi.mocked(fetchMunicipalElectionResults).mockResolvedValue({
      seats: 7,
      registeredVoters: 100,
      envelopesIssued: 60,
      turnoutPercent: 60,
      parties: [],
    });
    vi.mocked(fetchDistrictElectionResults).mockRejectedValue(new Error("503"));
    const entries = await readElectionResults(
      { municipalitySourceRepository: untouchedRepository() as never },
      municipality,
      // Municipal and parliamentary elections (and a senate one elsewhere).
      2010,
    );
    expect(fetchDistrictElectionResults).toHaveBeenCalled();
    expect(entries).toHaveLength(1);
    expect(entries[0].title).toContain("Volby do zastupitelstev obcí");
  });

  it("treats this year's unpublished election (HTTP 404) as nothing, not a failure", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2022-09-01"));
    vi.mocked(fetchMunicipalElectionResults).mockRejectedValue(
      Object.assign(new Error("HTTP 404"), { status: 404 }),
    );
    try {
      await expect(
        readElectionResults(
          { municipalitySourceRepository: untouchedRepository() as never },
          municipality,
          2022,
        ),
      ).resolves.toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("treats a past election the office does not find (HTTP 404) as a failure", async () => {
    vi.mocked(fetchMunicipalElectionResults).mockRejectedValue(
      Object.assign(new Error("HTTP 404"), { status: 404 }),
    );
    await expect(
      readElectionResults(
        { municipalitySourceRepository: untouchedRepository() as never },
        municipality,
        2022,
      ),
    ).rejects.toThrow("ČSÚ teď nevrací výsledky voleb");
  });

  it("asks for the district by its name, not by a code stored wrongly", async () => {
    vi.mocked(fetchDistrictElectionResults).mockResolvedValue(null);
    await readElectionResults(
      { municipalitySourceRepository: untouchedRepository() as never },
      // Stored before the lookup went by name: Písek's code for Pelhřimov.
      { ...municipality, district: "Pelhřimov", nutsOkres: "CZ0314" },
      2021,
    );
    expect(fetchDistrictElectionResults).toHaveBeenCalledWith(
      expect.stringContaining("vysledky_okres_CZ0633.xml"),
      municipality.cisObce,
    );
  });

  it("gives both rounds of the presidential election in the municipality", async () => {
    vi.mocked(fetchPresidentialResults).mockResolvedValue([
      {
        round: 1,
        registeredVoters: 130,
        envelopesIssued: 91,
        turnoutPercent: 70,
        validVotes: 90,
        candidates: [
          { name: "Petr Pavel", votes: 40, percentage: 44.44 },
          { name: "Andrej Babiš", votes: 30, percentage: 33.33 },
        ],
      },
      {
        round: 2,
        registeredVoters: 130,
        envelopesIssued: 95,
        turnoutPercent: 73.08,
        validVotes: 91,
        candidates: [
          { name: "Petr Pavel", votes: 56, percentage: 61.54 },
          { name: "Andrej Babiš", votes: 35, percentage: 38.46 },
        ],
      },
    ]);
    const entries = await readElectionResults(
      { municipalitySourceRepository: untouchedRepository() as never },
      municipality,
      2023,
    );
    expect(fetchPresidentialResults).toHaveBeenCalledWith(
      expect.objectContaining({
        round2: expect.stringContaining("vysledky_kraj?kolo=2&nuts="),
      }),
      municipality.cisObce,
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].title).toBe("Volba prezidenta republiky 2023 – Kaliště");
    expect(entries[0].content).toContain(
      "2. kolo – účast 73,1 % (95 ze 130 zapsaných voličů, 91 platných hlasů):",
    );
    expect(entries[0].content).toContain("1. Petr Pavel – 56 hlasů (61,54 %)");
  });

  it("returns nothing, not an error, when the elections have no results", async () => {
    vi.mocked(fetchMunicipalElectionResults).mockResolvedValue(null);
    await expect(
      readElectionResults(
        { municipalitySourceRepository: untouchedRepository() as never },
        municipality,
        2022,
      ),
    ).resolves.toEqual([]);
  });
});

describe("readBudget", () => {
  /** A piece of Račice's 2024 budget, as the budget service names it. */
  const budget: MunicipalityBudget = {
    ico: "00240001",
    year: 2024,
    revenue: [
      {
        code: "0000",
        name: "Daně, dotace a další příjmy bez odvětví",
        amount: 2543126.56,
        items: [
          {
            code: "1211",
            name: "Příjem z daně z přidané hodnoty",
            amount: 1883773.45,
          },
          {
            code: "1341",
            name: "Příjem z poplatku ze psů",
            amount: 2400,
          },
          {
            code: "4116",
            name: "Ostatní neinvestiční přijaté transfery ze státního rozpočtu",
            amount: 396353.21,
          },
          {
            code: "4122",
            name: "Neinvestiční přijaté transfery od krajů",
            amount: 260599.9,
          },
        ],
      },
      { code: "2142", name: "Ubytování a stravování", amount: 66250 },
      {
        code: "6330",
        name: "Převody vlastním fondům v rozpočtech územní úrovně",
        amount: 301303.03,
      },
    ],
    expenditure: [
      { code: "2141", name: "Vnitřní obchod", amount: 1158961.87 },
      {
        code: "6117",
        name: "Volby do Evropského parlamentu",
        amount: 23636.56,
      },
      { code: "6171", name: "Činnost místní správy", amount: 1550084.68 },
    ],
    approved: {
      revenue: 6170485.09,
      expenditure: 6170485.09,
      beforeConsolidation: { revenue: 6170485.09, expenditure: 6170485.09 },
    },
    adjusted: {
      revenue: 8371632.77,
      expenditure: 8100000,
      beforeConsolidation: { revenue: 8371632.77, expenditure: 8100000 },
    },
    totalRevenue: 2910679.59,
    totalExpenditure: 2732683.11,
    consolidated: {
      revenue: 683240,
      expenditure: 683240,
      cityDistricts: false,
    },
    ownIncomeTax: null,
    balance: 177996.48,
  };

  const contentOf = async (b: MunicipalityBudget) => {
    const entries = await readBudget(
      {
        budgetService: {
          fetchBudgetsForIcos: async () => new Map([["00240001", b]]),
        },
      },
      municipality,
      2024,
    );
    return entries[0].content;
  };

  /** A budget with `count` odvětví on each side, named at `nameLength`. */
  const bigBudget = (count: number, nameLength = 20): MunicipalityBudget => {
    const sectors = Array.from({ length: count }, (_, i) => ({
      code: String(1000 + i),
      name: `Odvětví ${1000 + i} `.padEnd(nameLength, "x"),
      amount: (i + 1) * 1000,
    }));
    return {
      ...budget,
      revenue: [
        {
          ...budget.revenue[0],
          items: Array.from({ length: count }, (_, i) => ({
            code: String(1100 + i),
            name: `Položka ${1100 + i} `.padEnd(nameLength, "y"),
            amount: (i + 1) * 100,
          })),
        },
        ...sectors,
      ],
      expenditure: sectors,
    };
  };

  it("names the year's revenue and expenditure by odvětví, amounts as Czech writes them", async () => {
    const content = await contentOf(budget);

    expect(content).toContain(
      [
        "Skutečnost za celý rok 2024:",
        "Celkové příjmy: 2 910 679,59 Kč",
        "Celkové výdaje: 2 732 683,11 Kč",
        "Saldo: 177 996,48 Kč",
      ].join("\n"),
    );
    expect(content).toContain(
      [
        "Příjmy podle odvětví (skutečnost):",
        "  Daně, dotace a další příjmy bez odvětví: 2 543 126,56 Kč, z toho:",
        "    Příjem z daně z přidané hodnoty: 1 883 773,45 Kč",
        "    Příjem z poplatku ze psů: 2 400,00 Kč",
        "    Ostatní neinvestiční přijaté transfery ze státního rozpočtu: 396 353,21 Kč",
        "    Neinvestiční přijaté transfery od krajů: 260 599,90 Kč",
        "  Ubytování a stravování: 66 250,00 Kč",
        "  Převody vlastním fondům v rozpočtech územní úrovně: 301 303,03 Kč",
        "",
        "Výdaje podle odvětví (skutečnost):",
        "  Vnitřní obchod: 1 158 961,87 Kč",
        "  Volby do Evropského parlamentu: 23 636,56 Kč",
        "  Činnost místní správy: 1 550 084,68 Kč",
      ].join("\n"),
    );
    // No bare budget codes.
    expect(content).not.toMatch(/\b(1211|2141|6171)\b/);
  });

  it("gives the approved budget and the budget after changes first, and whether they are balanced", async () => {
    const content = await contentOf(budget);

    expect(content.split("\n").slice(0, 4)).toEqual([
      "Rozpočet obce na rok 2024 podle Monitoru státní pokladny (výkaz FIN 2-12 M k 31. 12. 2024).",
      "Schválený rozpočet: příjmy 6 170 485,09 Kč, výdaje 6 170 485,09 Kč (vyrovnaný)",
      "Rozpočet po změnách: příjmy 8 371 632,77 Kč, výdaje 8 100 000,00 Kč (přebytkový)",
      "Skutečnost za celý rok 2024:",
    ]);
    expect(content).not.toMatch(/před konsolidací/);
    expect(content).not.toMatch(/kryje obec financováním/);
    const deficit = await contentOf({
      ...budget,
      approved: {
        revenue: 5000000,
        expenditure: 6000000,
        beforeConsolidation: { revenue: 5000000, expenditure: 6000000 },
      },
    });
    expect(deficit).toContain(
      "Schválený rozpočet: příjmy 5 000 000,00 Kč, výdaje 6 000 000,00 Kč (schodkový)",
    );
    // The council calls a deficit covered from savings a balanced budget.
    expect(deficit.split("\n")[3]).toMatch(
      /^Schodek rozpočtu kryje obec financováním .* sama často nazývá vyrovnaným/,
    );
  });

  it("gives the budget as the council approved it when it budgeted transfers within the municipality", async () => {
    const content = await contentOf({
      ...budget,
      approved: {
        revenue: 6170485.09,
        expenditure: 6170485.09,
        beforeConsolidation: { revenue: 6670485.09, expenditure: 6670485.09 },
      },
    });

    expect(content).toContain(
      "Schválený rozpočet: příjmy 6 170 485,09 Kč, výdaje 6 170 485,09 Kč (vyrovnaný), před konsolidací příjmy 6 670 485,09 Kč, výdaje 6 670 485,09 Kč",
    );
    expect(content).toContain(
      "Rozpočet po změnách: příjmy 8 371 632,77 Kč, výdaje 8 100 000,00 Kč (přebytkový)\n",
    );
  });

  it("leaves out a budget Monitor has no figures of", async () => {
    const none = {
      revenue: 0,
      expenditure: 0,
      beforeConsolidation: { revenue: 0, expenditure: 0 },
    };
    const content = await contentOf({
      ...budget,
      approved: none,
      adjusted: none,
    });

    expect(content).not.toMatch(/Schválený rozpočet|Rozpočet po změnách/);
    expect(content).toContain("Celkové příjmy: 2 910 679,59 Kč");

    const noColumns = await contentOf({
      ...budget,
      approved: null,
      adjusted: null,
    });
    expect(noColumns).not.toMatch(/Schválený rozpočet|Rozpočet po změnách/);
    expect(noColumns).toContain("Skutečnost za celý rok 2024:");
  });

  it("says the amounts are after consolidation, as Monitor shows them", async () => {
    const village = await contentOf(budget);
    expect(village).toContain(
      "Všechny částky jsou po konsolidaci, jak je uvádí Monitor: bez převodů uvnitř obce mezi jejími účty a fondy – ve skutečnosti 683 240,00 Kč v příjmech i ve výdajích.",
    );
    expect(village).not.toMatch(/obvod/);
    expect(
      await contentOf({
        ...budget,
        consolidated: {
          revenue: 683240,
          expenditure: 600000,
          cityDistricts: true,
        },
      }),
    ).toContain(
      "bez převodů uvnitř obce mezi jejími účty a fondy a mezi městem a jeho městskými obvody – ve skutečnosti 683 240,00 Kč v příjmech, 600 000,00 Kč ve výdajích.",
    );
    expect(
      await contentOf({
        ...budget,
        consolidated: { revenue: 0, expenditure: 0, cityDistricts: false },
      }),
    ).not.toMatch(/konsolidac/);
  });

  it("says that the income tax the municipality pays to itself is no money earned or spent", async () => {
    const content = await contentOf({
      ...budget,
      ownIncomeTax: {
        amount: 657020,
        expenditureSector: "Ostatní finanční operace",
      },
    });
    expect(content).toContain(
      "Daň z příjmů právnických osob, kterou obec platí sama sobě: 657 020,00 Kč. Je v příjmech (mezi daněmi) i ve výdajích (v odvětví „Ostatní finanční operace“)",
    );
    expect(content).toContain("mezi největší položky ji nepočítej");
    expect(await contentOf(budget)).not.toMatch(/sama sobě/);
  });

  it("writes a negative balance with a minus", async () => {
    expect(await contentOf({ ...budget, balance: -2544.63 })).toContain(
      "Saldo: -2 544,63 Kč",
    );
  });

  it("gives a village every odvětví, and a city its largest ones and the rest summed", async () => {
    // 30 odvětví of revenue with the one without an odvětví.
    const village = await contentOf(bigBudget(29));
    expect(village).toContain("  Odvětví 1000 xxxxxxx: 1 000,00 Kč");
    expect(village).not.toMatch(/Ostatní/);

    const city = await contentOf(bigBudget(60));
    // The 29 largest (1031–1059) in code order, then the 31 smallest.
    const expenditure = city.slice(
      city.indexOf("Výdaje podle odvětví (skutečnost):"),
    );
    const lines = expenditure.split("\n").slice(1);
    expect(lines).toHaveLength(30);
    expect(lines[0]).toBe("  Odvětví 1031 xxxxxxx: 32 000,00 Kč");
    expect(lines[28]).toBe("  Odvětví 1059 xxxxxxx: 60 000,00 Kč");
    expect(lines[29]).toBe("  Ostatní odvětví (31): 496 000,00 Kč");
    expect(city).toContain("    Ostatní položky (31): 49 600,00 Kč");
  });

  it("stays within what the writer gets of one entry", async () => {
    const content = await contentOf(bigBudget(400, 120));

    expect(content.length).toBeLessThanOrEqual(MATERIAL_ITEM_MAX_CHARS);
    expect(content).toContain("Výdaje podle odvětví (skutečnost):");
    expect(content).toMatch(/\n {2}Ostatní odvětví \(\d+\): [\d ]+,\d\d Kč$/);
  });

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
    expect(entries[0].content).toContain("Vnitřní obchod:");
  });

  it("returns nothing when Monitor has no file for the year (HTTP 404)", async () => {
    const notPublished = Object.assign(new Error("HTTP 404"), { status: 404 });
    await expect(
      readBudget(
        {
          budgetService: {
            fetchBudgetsForIcos: async () => {
              throw notPublished;
            },
          } as never,
        },
        municipality,
        2026,
      ),
    ).resolves.toEqual([]);
    const outage = Object.assign(new Error("HTTP 503"), { status: 503 });
    await expect(
      readBudget(
        {
          budgetService: {
            fetchBudgetsForIcos: async () => {
              throw outage;
            },
          } as never,
        },
        municipality,
        2026,
      ),
    ).rejects.toBe(outage);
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

  it("returns nothing when ČSÚ has not published the year", async () => {
    const notPublished = Object.assign(new Error("nezveřejnil"), {
      status: 404,
    });
    await expect(
      readPopulation(
        {
          populationService: {
            fetchPopulationData: async () => {
              throw notPublished;
            },
          } as never,
        },
        municipality,
        2026,
      ),
    ).resolves.toEqual([]);
    const outage = new Error("Failed to load ČSÚ product page: 503");
    await expect(
      readPopulation(
        {
          populationService: {
            fetchPopulationData: async () => {
              throw outage;
            },
          } as never,
        },
        municipality,
        2026,
      ),
    ).rejects.toBe(outage);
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
