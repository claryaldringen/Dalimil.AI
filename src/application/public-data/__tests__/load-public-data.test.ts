import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Municipality } from "@/domain/entities";
import type { ActivityItem } from "@/lib/activity";
import { PUBLIC_SOURCES } from "../types";
import { fetchByTitle } from "@/infrastructure/wikipedia/wikipedia-client";
import {
  BUDGET_TIMEOUT_MS,
  FAILED_SOURCE_RETRY_MS,
  PUBLIC_DATA_CACHE_MS,
  PUBLIC_SOURCE_TIMEOUT_MS,
  WEATHER_TIMEOUT_MS,
  clearPublicDataCache,
  forgetPublicData,
  formatPublicData,
  loadPublicData,
  publicDataAsItems,
  publicSourcesFor,
  type LoadPublicDataDeps,
  type PublicData,
} from "../load-public-data";

vi.mock("@/infrastructure/wikipedia/wikipedia-client", () => ({
  fetchByTitle: vi.fn(),
}));
vi.mock("@/infrastructure/csu-elections/senate-results", () => ({
  fetchSenateResults: vi.fn().mockResolvedValue(null),
}));
vi.mock("@/infrastructure/csu-elections/csu-elections-client", () => ({
  fetchMunicipalElectionResults: vi.fn(),
  fetchDistrictElectionResults: vi.fn(),
  fetchPresidentialResults: vi.fn(async () => []),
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

const NOW = new Date("2025-06-01T12:00:00Z");

const wikipediaPage = {
  url: "https://cs.wikipedia.org/wiki/2025",
  extract: `== Události ==
=== Česko ===
13. července – Tenistka vyhrála Wimbledon.
== Narození ==`,
} as Awaited<ReturnType<typeof fetchByTitle>>;

function makeDeps() {
  const fetchDailyWeather = vi.fn(async () => []);
  const fetchBudgetsForIcos = vi.fn(async () => new Map());
  const fetchPopulationData = vi.fn(async () => ({
    // shape does not matter, the reader formats what it gets
  }));
  const fetchPosts = vi.fn(async () => []);
  const fetchHydroYear = vi.fn(
    async (
      _id: string,
      _y: number,
    ): Promise<{
      readings: "hourly" | "daily";
      days: { date: string; level: number | null; discharge: number | null }[];
    }> => ({ readings: "hourly", days: [] }),
  );
  const fetchHydroStations = vi.fn(async () => []);
  /** The municipality's water stations (source chmu_hydro): none at first. */
  let hydroSource: object | null = null;
  const deps = {
    chmuService: { fetchDailyWeather, fetchHydroYear, fetchHydroStations },
    budgetService: { fetchBudgetsForIcos },
    populationService: { fetchPopulationData },
    munipolisService: { fetchPosts },
    municipalitySourceRepository: {
      findByMunicipalityAndAdapter: vi.fn(
        async (_municipalityId: string, adapterId: string) =>
          adapterId === "chmu_hydro"
            ? hydroSource
            : { id: "s1", config: { stationId: "ST1" } },
      ),
      create: vi.fn(),
    },
  };
  return {
    deps: deps as unknown as LoadPublicDataDeps,
    fetchDailyWeather,
    fetchBudgetsForIcos,
    fetchPopulationData,
    fetchPosts,
    fetchHydroYear,
    chooseWaterStations: (...ids: string[]) => {
      hydroSource = {
        id: "s2",
        config: {
          stations: ids.map((stationId) => ({
            stationId,
            stationName: `Stanice ${stationId}`,
            streamName: "Berounka",
          })),
        },
      };
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.clearAllMocks();
  clearPublicDataCache();
  vi.mocked(fetchByTitle).mockResolvedValue(wikipediaPage);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("publicSourcesFor", () => {
  const withWaterStation = {
    ...municipality,
    hydroStations: [{ stationId: "H1" }],
  };
  const statusOf = (
    m: Partial<Municipality> & { hydroStations?: { stationId: string }[] },
    year: number,
    source: string,
  ) =>
    publicSourcesFor({ ...withWaterStation, ...m }, year, NOW).find(
      (s) => s.source === source,
    );

  it("lists every source in order with its label", () => {
    const all = publicSourcesFor(withWaterStation, 2024, NOW);
    expect(all.map((s) => s.source)).toEqual([
      "wikipedia",
      "weather",
      "hydro",
      "elections",
      "budget",
      "population",
      "munipolis",
    ]);
    expect(all.every((s) => s.applies)).toBe(true);
    expect(all[0].label).toBe("Události v ČR a ve světě (Wikipedie)");
    expect(all[2].label).toBe("Vodní stavy (ČHMÚ)");
  });

  it("applies the water levels only with a chosen water station", () => {
    const none = {
      applies: false,
      reason: "obec nemá vybranou vodoměrnou stanici",
    };
    expect(statusOf({ hydroStations: [] }, 2024, "hydro")).toMatchObject(none);
    expect(
      publicSourcesFor(municipality, 2024, NOW).find(
        (s) => s.source === "hydro",
      ),
    ).toMatchObject(none);
    expect(statusOf({}, 2024, "hydro")?.applies).toBe(true);
  });

  it("gives the reason a source does not apply", () => {
    expect(statusOf({ ico: null }, 2024, "budget")).toMatchObject({
      applies: false,
      reason: "chybí IČO obce",
    });
    expect(statusOf({ cisObce: null }, 2024, "population")).toMatchObject({
      applies: false,
      reason: "chybí kód obce ČSÚ",
    });
    // Before the first council election the office publishes.
    expect(statusOf({}, 2001, "elections")).toMatchObject({
      applies: false,
      reason: "v roce 2001 nebyly volby",
    });
    // A year without elections still has the council elected before it.
    expect(statusOf({}, 2015, "elections")?.applies).toBe(true);
    expect(statusOf({}, 2024, "elections")?.applies).toBe(true);
    expect(statusOf({ cisObce: null }, 2024, "elections")).toMatchObject({
      applies: false,
      reason: "chybí kód obce ČSÚ",
    });
    expect(statusOf({ nutsOkres: null }, 2024, "elections")).toMatchObject({
      applies: false,
      reason: "chybí kód obce ČSÚ",
    });
    expect(statusOf({ munipolisSlug: null }, 2024, "munipolis")).toMatchObject({
      applies: false,
      reason: "obec nemá profil na Munipolis",
    });
  });

  it("applies Munipolis only within two years of now", () => {
    expect(statusOf({}, 2022, "munipolis")).toMatchObject({
      applies: false,
      reason: "Munipolis dává jen nejnovější hlášení",
    });
    expect(statusOf({}, 2023, "munipolis")?.applies).toBe(true);
    expect(statusOf({}, 2027, "munipolis")?.applies).toBe(true);
    expect(statusOf({}, 2028, "munipolis")?.applies).toBe(false);
  });

  it("applies the elections by the district's name when the stored code is missing", () => {
    expect(
      statusOf({ nutsOkres: "", district: "Svitavy" }, 2023, "elections"),
    ).toMatchObject({ applies: true });
    expect(
      statusOf({ nutsOkres: "", district: null }, 2023, "elections"),
    ).toMatchObject({ applies: false, reason: "chybí kód obce ČSÚ" });
  });

  it("always applies Wikipedia and weather", () => {
    const bare = { ico: null, cisObce: null, munipolisSlug: null };
    expect(statusOf(bare, 2000, "wikipedia")?.applies).toBe(true);
    expect(statusOf(bare, 2000, "weather")?.applies).toBe(true);
  });
});

describe("loadPublicData", () => {
  it("runs only the applicable readers", async () => {
    const { deps, fetchBudgetsForIcos, fetchPosts } = makeDeps();
    const data = await loadPublicData(deps, {
      municipality: { ...municipality, ico: null } as Municipality,
      year: 2023,
    });
    expect(fetchBudgetsForIcos).not.toHaveBeenCalled();
    expect(fetchPosts).toHaveBeenCalledTimes(1);
    expect(data.notApplicable.map((s) => s.source)).toEqual([
      "hydro",
      "budget",
    ]);
    expect(data.entries.some((e) => e.source === "wikipedia")).toBe(true);
    expect(data.failed).toEqual([]);
  });

  it("reads the water levels of the municipality's water stations", async () => {
    const { deps, fetchHydroYear, chooseWaterStations } = makeDeps();
    chooseWaterStations("H1");
    fetchHydroYear.mockImplementation(async () => ({
      readings: "hourly",
      days: [{ date: "2025-05-03", level: 330, discharge: 212 }],
    }));
    const data = await loadPublicData(deps, { municipality, year: 2025 });
    expect(data.notApplicable.map((s) => s.source)).not.toContain("hydro");
    expect(data.entries.filter((e) => e.source === "hydro")).toMatchObject([
      { title: "Vodní stav – Berounka, Stanice H1 – květen 2025" },
    ]);
    expect(data.failed).toEqual([]);
  });

  it("reads the water levels again when the water stations change", async () => {
    const { deps, fetchHydroYear, chooseWaterStations } = makeDeps();
    chooseWaterStations("H1");
    await loadPublicData(deps, { municipality, year: 2025 });
    chooseWaterStations("H2");
    await loadPublicData(deps, { municipality, year: 2025 });
    expect(fetchHydroYear.mock.calls.map(([id]) => id)).toContain("H2");
  });

  it("reports the water levels as failed when the water stations cannot be looked up", async () => {
    const { deps } = makeDeps();
    vi.mocked(
      deps.municipalitySourceRepository.findByMunicipalityAndAdapter,
    ).mockImplementation(async (_m, adapterId) => {
      if (adapterId === "chmu_hydro") throw new Error("databáze neodpověděla");
      return { id: "s1", config: { stationId: "ST1" } } as never;
    });
    const reported: ActivityItem[] = [];
    const data = await loadPublicData(deps, {
      municipality,
      year: 2025,
      report: (item) => reported.push(item),
    });
    expect(data.failed).toEqual([
      {
        source: "hydro",
        label: "Vodní stavy (ČHMÚ)",
        error: "databáze neodpověděla",
      },
    ]);
    expect(data.entries.some((e) => e.source === "wikipedia")).toBe(true);
    expect(reported).toContainEqual(
      expect.objectContaining({
        label: "Vodní stavy (ČHMÚ)",
        state: "failed",
      }),
    );
  });

  it("retries a failing reader once and reports it as failed", async () => {
    const { deps, fetchPosts } = makeDeps();
    fetchPosts.mockRejectedValue(new Error("Munipolis je nedostupný"));
    const data = await loadPublicData(deps, { municipality, year: 2024 });
    expect(fetchPosts).toHaveBeenCalledTimes(2);
    expect(data.failed).toEqual([
      {
        source: "munipolis",
        label: "Hlášení obce (Munipolis)",
        error: "Munipolis je nedostupný",
      },
    ]);
    expect(data.entries.some((e) => e.source === "wikipedia")).toBe(true);
  });

  it("recovers when the retry succeeds", async () => {
    const { deps, fetchPosts } = makeDeps();
    fetchPosts.mockRejectedValueOnce(new Error("blip"));
    const data = await loadPublicData(deps, { municipality, year: 2024 });
    expect(fetchPosts).toHaveBeenCalledTimes(2);
    expect(data.failed).toEqual([]);
  });

  it("shortens a long error", async () => {
    const { deps, fetchPosts } = makeDeps();
    fetchPosts.mockRejectedValue(new Error("SELECT ".repeat(100)));
    const data = await loadPublicData(deps, { municipality, year: 2024 });
    expect(data.failed[0].error.length).toBeLessThan(200);
    expect(data.failed[0].error).not.toContain("SELECT");
  });

  it("gives up on a reader that never answers", async () => {
    const { deps, fetchPosts } = makeDeps();
    fetchPosts.mockImplementation(() => new Promise(() => {}));
    const pending = loadPublicData(deps, { municipality, year: 2024 });
    await vi.advanceTimersByTimeAsync(2 * PUBLIC_SOURCE_TIMEOUT_MS);
    const data = await pending;
    expect(fetchPosts).toHaveBeenCalledTimes(2);
    expect(data.failed.map((f) => f.source)).toEqual(["munipolis"]);
    expect(data.entries.some((e) => e.source === "wikipedia")).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("lets weather take longer than the other sources", async () => {
    const { deps, fetchDailyWeather } = makeDeps();
    let first = true;
    fetchDailyWeather.mockImplementation(
      () =>
        (first
          ? ((first = false),
            new Promise((resolve) =>
              setTimeout(
                () =>
                  resolve([
                    { date: "2025-01-01", element: "T", value: 2, quality: 1 },
                  ]),
                60_000,
              ),
            ))
          : Promise.resolve([])) as never,
    );
    const pending = loadPublicData(deps, { municipality, year: 2025 });
    await vi.advanceTimersByTimeAsync(60_000);
    const data = await pending;
    expect(PUBLIC_SOURCE_TIMEOUT_MS).toBeLessThan(60_000);
    expect(data.failed).toEqual([]);
    expect(data.entries.filter((e) => e.source === "weather")).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("lets weather download two of ČHMÚ's large station files", async () => {
    const { deps, fetchDailyWeather } = makeDeps();
    let first = true;
    // The station's file and the file of the station near that measures
    // the temperature, two minutes each at worst.
    fetchDailyWeather.mockImplementation(
      () =>
        (first
          ? ((first = false),
            new Promise((resolve) =>
              setTimeout(
                () =>
                  resolve([
                    { date: "2025-01-01", element: "T", value: 2, quality: 1 },
                  ]),
                2 * 120_000,
              ),
            ))
          : Promise.resolve([])) as never,
    );
    const pending = loadPublicData(deps, { municipality, year: 2025 });
    await vi.advanceTimersByTimeAsync(2 * 120_000);
    const data = await pending;
    expect(data.failed).toEqual([]);
    expect(data.entries.filter((e) => e.source === "weather")).toHaveLength(1);
  });

  it("gives up on weather after twice the weather timeout", async () => {
    const { deps, fetchDailyWeather } = makeDeps();
    fetchDailyWeather.mockImplementation(() => new Promise(() => {}));
    const pending = loadPublicData(deps, { municipality, year: 2025 });
    await vi.advanceTimersByTimeAsync(2 * WEATHER_TIMEOUT_MS);
    const data = await pending;
    expect(fetchDailyWeather).toHaveBeenCalledTimes(2);
    expect(data.failed.map((f) => f.source)).toEqual(["weather"]);
    expect(data.entries.some((e) => e.source === "wikipedia")).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("serves a second load from the cache for 24 hours", async () => {
    const { deps, fetchDailyWeather, fetchPosts } = makeDeps();
    await loadPublicData(deps, { municipality, year: 2024 });
    const weatherCalls = fetchDailyWeather.mock.calls.length;
    const wikipediaCalls = vi.mocked(fetchByTitle).mock.calls.length;
    expect(fetchPosts).toHaveBeenCalledTimes(1);

    await loadPublicData(deps, { municipality, year: 2024 });
    expect(fetchDailyWeather).toHaveBeenCalledTimes(weatherCalls);
    expect(fetchByTitle).toHaveBeenCalledTimes(wikipediaCalls);
    expect(fetchPosts).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(PUBLIC_DATA_CACHE_MS + 1);
    await loadPublicData(deps, { municipality, year: 2024 });
    expect(fetchPosts).toHaveBeenCalledTimes(2);
    expect(fetchByTitle).toHaveBeenCalledTimes(wikipediaCalls * 2);
  });

  it("remembers a failure for 5 minutes without trying again", async () => {
    const { deps, fetchPosts } = makeDeps();
    fetchPosts.mockRejectedValue(new Error("down"));
    const first = await loadPublicData(deps, { municipality, year: 2024 });
    expect(fetchPosts).toHaveBeenCalledTimes(2);
    vi.setSystemTime(NOW.getTime() + FAILED_SOURCE_RETRY_MS - 1);
    const reports: ActivityItem[] = [];
    const second = await loadPublicData(deps, {
      municipality,
      year: 2024,
      report: (i) => reports.push(i),
    });
    expect(fetchPosts).toHaveBeenCalledTimes(2);
    expect(second.failed).toEqual(first.failed);
    expect(reports.filter((r) => r.label.includes("Munipolis"))).toEqual([
      expect.objectContaining({ state: "failed", note: "down" }),
    ]);
  });

  it("tries a failed source again after 5 minutes, and a success clears it", async () => {
    const { deps, fetchPosts } = makeDeps();
    fetchPosts.mockRejectedValueOnce(new Error("a"));
    fetchPosts.mockRejectedValueOnce(new Error("b"));
    await loadPublicData(deps, { municipality, year: 2024 });
    fetchPosts.mockResolvedValue([]);
    vi.setSystemTime(NOW.getTime() + FAILED_SOURCE_RETRY_MS);
    const data = await loadPublicData(deps, { municipality, year: 2024 });
    expect(fetchPosts).toHaveBeenCalledTimes(3);
    expect(data.failed).toEqual([]);
    clearPublicDataCache();
    const again = await loadPublicData(deps, { municipality, year: 2024 });
    expect(again.failed).toEqual([]);
  });

  it("reads weather again once the station data is filled in", async () => {
    const { deps, fetchDailyWeather } = makeDeps();
    const bare = { ...municipality, context: {} } as unknown as Municipality;
    const missing = vi.mocked(
      deps.municipalitySourceRepository.findByMunicipalityAndAdapter,
    );
    missing.mockResolvedValue(null);
    const first = await loadPublicData(deps, {
      municipality: bare,
      year: 2024,
    });
    expect(first.unavailable.map((f) => f.source)).toContain("weather");
    missing.mockResolvedValue({
      id: "s1",
      config: { stationId: "ST1" },
    } as never);
    const second = await loadPublicData(deps, { municipality, year: 2024 });
    expect(second.unavailable.map((f) => f.source)).not.toContain("weather");
    expect(fetchDailyWeather).toHaveBeenCalled();
  });

  it("treats a budget Monitor has not published as nothing for the year", async () => {
    const { deps, fetchBudgetsForIcos } = makeDeps();
    fetchBudgetsForIcos.mockRejectedValue(
      Object.assign(new Error("HTTP 404"), { status: 404 }),
    );
    const data = await loadPublicData(deps, { municipality, year: 2025 });
    expect(fetchBudgetsForIcos).toHaveBeenCalledTimes(1);
    expect(data.failed).toEqual([]);
    expect(formatPublicData(data)).toContain(
      "## Rozpočet obce (Monitor státní pokladny): pro rok 2025 nic",
    );
    // Cached like any other result.
    await loadPublicData(deps, { municipality, year: 2025 });
    expect(fetchBudgetsForIcos).toHaveBeenCalledTimes(1);
  });

  it("treats a population ČSÚ has not published as nothing for the year", async () => {
    const { deps, fetchPopulationData } = makeDeps();
    fetchPopulationData.mockRejectedValue(
      Object.assign(new Error("ČSÚ zatím nezveřejnil"), { status: 404 }),
    );
    const data = await loadPublicData(deps, { municipality, year: 2025 });
    expect(fetchPopulationData).toHaveBeenCalledTimes(1);
    expect(data.failed).toEqual([]);
    expect(formatPublicData(data)).toContain(
      "## Počet obyvatel (ČSÚ): pro rok 2025 nic",
    );
    await loadPublicData(deps, { municipality, year: 2025 });
    expect(fetchPopulationData).toHaveBeenCalledTimes(1);
  });

  it("says the municipality has no weather station, without a failure or a retry", async () => {
    const { deps, fetchDailyWeather } = makeDeps();
    const lookup = vi.mocked(
      deps.municipalitySourceRepository.findByMunicipalityAndAdapter,
    );
    lookup.mockResolvedValue(null);
    const stationLookups = () =>
      lookup.mock.calls.filter(([, adapter]) => adapter === "chmu_weather")
        .length;
    const bare = { ...municipality, context: {} } as unknown as Municipality;
    const reported: ActivityItem[] = [];
    const data = await loadPublicData(deps, {
      municipality: bare,
      year: 2024,
      report: (item) => reported.push(item),
    });
    expect(stationLookups()).toBe(1);
    expect(fetchDailyWeather).not.toHaveBeenCalled();
    expect(data.failed).toEqual([]);
    expect(data.unavailable).toEqual([
      {
        source: "weather",
        label: "Počasí (ČHMÚ)",
        reason: "obec nemá stanici ČHMÚ",
      },
    ]);
    const text = formatPublicData(data);
    expect(text).toContain("## Počasí (ČHMÚ): obec nemá stanici ČHMÚ");
    expect(text).not.toContain("nepodařilo");
    expect(reported.filter((i) => i.label === "Počasí (ČHMÚ)").at(-1)).toEqual(
      expect.objectContaining({
        state: "done",
        note: "obec nemá stanici ČHMÚ",
      }),
    );

    // Cached, with the same block for the writer.
    const again = await loadPublicData(deps, {
      municipality: bare,
      year: 2024,
    });
    expect(stationLookups()).toBe(1);
    expect(formatPublicData(again)).toBe(text);
  });

  it("lets the budget take longer than the other sources", async () => {
    const { deps, fetchBudgetsForIcos } = makeDeps();
    fetchBudgetsForIcos.mockImplementation(
      () =>
        new Promise((resolve) => setTimeout(() => resolve(new Map()), 100_000)),
    );
    const pending = loadPublicData(deps, { municipality, year: 2024 });
    await vi.advanceTimersByTimeAsync(100_000);
    const data = await pending;
    expect(BUDGET_TIMEOUT_MS).toBe(120_000);
    expect(PUBLIC_SOURCE_TIMEOUT_MS).toBeLessThan(100_000);
    expect(fetchBudgetsForIcos).toHaveBeenCalledTimes(1);
    expect(data.failed).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("gives up on the budget after twice the budget timeout", async () => {
    const { deps, fetchBudgetsForIcos } = makeDeps();
    fetchBudgetsForIcos.mockImplementation(() => new Promise(() => {}));
    const pending = loadPublicData(deps, { municipality, year: 2024 });
    await vi.advanceTimersByTimeAsync(2 * BUDGET_TIMEOUT_MS);
    const data = await pending;
    expect(fetchBudgetsForIcos).toHaveBeenCalledTimes(2);
    expect(data.failed.map((f) => f.source)).toEqual(["budget"]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("reads a source once for two loads at the same time", async () => {
    const { deps, fetchBudgetsForIcos } = makeDeps();
    fetchBudgetsForIcos.mockImplementation(
      () =>
        new Promise((resolve) => setTimeout(() => resolve(new Map()), 1000)),
    );
    const first = loadPublicData(deps, { municipality, year: 2024 });
    const second = loadPublicData(deps, { municipality, year: 2024 });
    await vi.advanceTimersByTimeAsync(1000);
    const [a, b] = await Promise.all([first, second]);
    expect(fetchBudgetsForIcos).toHaveBeenCalledTimes(1);
    expect(vi.mocked(fetchByTitle)).toHaveBeenCalledTimes(1);
    expect(a.failed).toEqual([]);
    expect(b.entries).toEqual(a.entries);
  });

  it("goes on reading for the other load when one load is aborted", async () => {
    const { deps, fetchBudgetsForIcos } = makeDeps();
    fetchBudgetsForIcos.mockImplementation(
      () =>
        new Promise((resolve) => setTimeout(() => resolve(new Map()), 1000)),
    );
    const controller = new AbortController();
    const aborted = loadPublicData(deps, {
      municipality,
      year: 2024,
      abortSignal: controller.signal,
    });
    const assertion = expect(aborted).rejects.toThrow("zrušeno");
    const other = loadPublicData(deps, { municipality, year: 2024 });
    await vi.advanceTimersByTimeAsync(10);
    controller.abort(new Error("zrušeno"));
    await assertion;
    await vi.advanceTimersByTimeAsync(1000);
    const data = await other;
    expect(fetchBudgetsForIcos).toHaveBeenCalledTimes(1);
    expect(data.failed).toEqual([]);
    // The read went on and was cached.
    await loadPublicData(deps, { municipality, year: 2024 });
    expect(fetchBudgetsForIcos).toHaveBeenCalledTimes(1);
  });

  it("does not serve a cached budget after the IČO changes", async () => {
    const { deps, fetchBudgetsForIcos } = makeDeps();
    await loadPublicData(deps, { municipality, year: 2024 });
    const calls = fetchBudgetsForIcos.mock.calls.length;
    await loadPublicData(deps, { municipality, year: 2024 });
    expect(fetchBudgetsForIcos).toHaveBeenCalledTimes(calls);
    await loadPublicData(deps, {
      municipality: { ...municipality, ico: "99999999" } as Municipality,
      year: 2024,
    });
    expect(fetchBudgetsForIcos.mock.calls.length).toBeGreaterThan(calls);
  });

  it("keeps Wikipedia cached across a change of codes", async () => {
    const { deps } = makeDeps();
    await loadPublicData(deps, { municipality, year: 2024 });
    const calls = vi.mocked(fetchByTitle).mock.calls.length;
    await loadPublicData(deps, {
      municipality: {
        ...municipality,
        ico: "1",
        cisObce: "2",
        nutsOkres: "CZ0999",
      } as Municipality,
      year: 2024,
    });
    expect(fetchByTitle).toHaveBeenCalledTimes(calls);
  });

  it("does not remember an aborted load as a failure", async () => {
    const { deps, fetchPosts } = makeDeps();
    fetchPosts.mockImplementation(() => new Promise(() => {}));
    const controller = new AbortController();
    const pending = loadPublicData(deps, {
      municipality,
      year: 2024,
      abortSignal: controller.signal,
    });
    const assertion = expect(pending).rejects.toThrow("zrušeno");
    await vi.advanceTimersByTimeAsync(10);
    controller.abort(new Error("zrušeno"));
    await assertion;
    fetchPosts.mockReset();
    fetchPosts.mockResolvedValue([]);
    const data = await loadPublicData(deps, { municipality, year: 2024 });
    expect(fetchPosts).toHaveBeenCalledTimes(1);
    expect(data.failed).toEqual([]);
  });

  it("reports each source as it is read, with its page", async () => {
    const { deps, fetchPosts } = makeDeps();
    fetchPosts.mockRejectedValue(new Error("Munipolis je nedostupný"));
    const reported: ActivityItem[] = [];
    await loadPublicData(deps, {
      municipality: { ...municipality, ico: null } as Municipality,
      year: 2024,
      report: (item) => reported.push(item),
    });
    const of = (label: string) => reported.filter((i) => i.label === label);
    expect(of("Události v ČR a ve světě (Wikipedie)")).toEqual([
      {
        label: "Události v ČR a ve světě (Wikipedie)",
        href: "https://cs.wikipedia.org/wiki/2024",
        state: "running",
      },
      {
        label: "Události v ČR a ve světě (Wikipedie)",
        href: "https://cs.wikipedia.org/wiki/2024",
        state: "done",
        note: "1 položka",
      },
    ]);
    expect(of("Hlášení obce (Munipolis)")).toEqual([
      {
        label: "Hlášení obce (Munipolis)",
        href: "https://kaliste.munipolis.cz",
        state: "running",
      },
      {
        label: "Hlášení obce (Munipolis)",
        href: "https://kaliste.munipolis.cz",
        state: "failed",
        note: "Munipolis je nedostupný",
      },
    ]);
    // A source that does not apply is not read, so not shown.
    expect(of("Rozpočet obce (Monitor státní pokladny)")).toEqual([]);
  });

  it("reports a source from the cache as done straight away", async () => {
    const { deps } = makeDeps();
    await loadPublicData(deps, { municipality, year: 2024 });
    const reported: ActivityItem[] = [];
    await loadPublicData(deps, {
      municipality,
      year: 2024,
      report: (item) => reported.push(item),
    });
    expect(
      reported.filter(
        (i) => i.label === "Události v ČR a ve světě (Wikipedie)",
      ),
    ).toEqual([
      {
        label: "Události v ČR a ve světě (Wikipedie)",
        href: "https://cs.wikipedia.org/wiki/2024",
        state: "done",
        note: "1 položka",
      },
    ]);
    expect(reported.some((i) => i.state === "running")).toBe(false);
  });

  it("rejects with the abort reason", async () => {
    const { deps, fetchPosts } = makeDeps();
    const controller = new AbortController();
    controller.abort(new Error("zrušeno"));
    await expect(
      loadPublicData(deps, {
        municipality,
        year: 2024,
        abortSignal: controller.signal,
      }),
    ).rejects.toThrow("zrušeno");
    expect(fetchPosts).not.toHaveBeenCalled();
  });

  it("rejects with the abort reason when aborted mid-flight, without retrying", async () => {
    const { deps, fetchPosts } = makeDeps();
    fetchPosts.mockImplementation(() => new Promise(() => {}));
    const controller = new AbortController();
    const pending = loadPublicData(deps, {
      municipality,
      year: 2024,
      abortSignal: controller.signal,
    });
    const assertion = expect(pending).rejects.toThrow("zrušeno");
    await vi.advanceTimersByTimeAsync(10);
    controller.abort(new Error("zrušeno"));
    await assertion;
    expect(fetchPosts).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("leaves no source shown as being read when aborted", async () => {
    const { deps, fetchPosts, fetchDailyWeather } = makeDeps();
    fetchPosts.mockImplementation(() => new Promise(() => {}));
    fetchDailyWeather.mockImplementation(() => new Promise(() => {}));
    const controller = new AbortController();
    const reported: ActivityItem[] = [];
    const pending = loadPublicData(deps, {
      municipality,
      year: 2024,
      abortSignal: controller.signal,
      report: (item) => reported.push(item),
    });
    const assertion = expect(pending).rejects.toThrow("zrušeno");
    await vi.advanceTimersByTimeAsync(10);
    controller.abort(new Error("zrušeno"));
    await assertion;

    const last = new Map(reported.map((i) => [i.label, i]));
    expect(last.get("Hlášení obce (Munipolis)")).toEqual({
      label: "Hlášení obce (Munipolis)",
      href: "https://kaliste.munipolis.cz",
      state: "failed",
      note: "přerušeno",
    });
    expect(last.get("Počasí (ČHMÚ)")).toMatchObject({
      state: "failed",
      note: "přerušeno",
    });
    expect([...last.values()].some((i) => i.state === "running")).toBe(false);
  });

  it("reads only the sources asked for", async () => {
    const {
      deps,
      fetchDailyWeather,
      fetchBudgetsForIcos,
      fetchPopulationData,
      fetchPosts,
    } = makeDeps();
    const reported: ActivityItem[] = [];
    const data = await loadPublicData(deps, {
      municipality,
      year: 2024,
      sources: ["wikipedia"],
      report: (item) => reported.push(item),
    });
    expect(fetchByTitle).toHaveBeenCalledTimes(1);
    expect(fetchDailyWeather).not.toHaveBeenCalled();
    expect(fetchBudgetsForIcos).not.toHaveBeenCalled();
    expect(fetchPopulationData).not.toHaveBeenCalled();
    expect(fetchPosts).not.toHaveBeenCalled();
    expect(
      deps.municipalitySourceRepository.findByMunicipalityAndAdapter,
    ).not.toHaveBeenCalledWith("m1", "chmu_hydro");
    expect(new Set(data.entries.map((e) => e.source))).toEqual(
      new Set(["wikipedia"]),
    );
    expect(new Set(reported.map((i) => i.label))).toEqual(
      new Set(["Události v ČR a ve světě (Wikipedie)"]),
    );

    // The cache is per source: a full load reads only the others.
    await loadPublicData(deps, { municipality, year: 2024 });
    expect(fetchByTitle).toHaveBeenCalledTimes(1);
    expect(fetchPosts).toHaveBeenCalledTimes(1);
  });
});

describe("forgetPublicData", () => {
  it("forgets what was read for the municipality, or only for one source", async () => {
    const { deps, fetchDailyWeather, fetchBudgetsForIcos } = makeDeps();
    await loadPublicData(deps, { municipality, year: 2024 });
    const weatherCalls = fetchDailyWeather.mock.calls.length;

    forgetPublicData("m1", "weather");
    await loadPublicData(deps, { municipality, year: 2024 });
    expect(fetchDailyWeather.mock.calls.length).toBe(2 * weatherCalls);
    expect(fetchBudgetsForIcos).toHaveBeenCalledTimes(1);

    forgetPublicData("other");
    await loadPublicData(deps, { municipality, year: 2024 });
    expect(fetchBudgetsForIcos).toHaveBeenCalledTimes(1);

    forgetPublicData("m1");
    await loadPublicData(deps, { municipality, year: 2024 });
    expect(fetchBudgetsForIcos).toHaveBeenCalledTimes(2);
  });

  it("forgets a failure, so the source is tried again at once", async () => {
    const { deps, fetchPosts } = makeDeps();
    fetchPosts.mockRejectedValue(new Error("down"));
    await loadPublicData(deps, { municipality, year: 2024 });
    expect(fetchPosts).toHaveBeenCalledTimes(2);
    forgetPublicData("m1", "munipolis");
    fetchPosts.mockResolvedValue([]);
    const data = await loadPublicData(deps, { municipality, year: 2024 });
    expect(fetchPosts).toHaveBeenCalledTimes(3);
    expect(data.failed).toEqual([]);
  });

  it("does not let a read in flight before forgetting fill the cache", async () => {
    const { deps, fetchBudgetsForIcos } = makeDeps();
    fetchBudgetsForIcos.mockImplementation(
      () =>
        new Promise((resolve) => setTimeout(() => resolve(new Map()), 1000)),
    );
    const before = loadPublicData(deps, { municipality, year: 2024 });
    await vi.advanceTimersByTimeAsync(10);
    forgetPublicData("m1", "budget");
    const after = loadPublicData(deps, { municipality, year: 2024 });
    await vi.advanceTimersByTimeAsync(1000);
    await Promise.all([before, after]);
    // The load after forgetting read anew, not the read in flight.
    expect(fetchBudgetsForIcos).toHaveBeenCalledTimes(2);
  });
});

describe("formatPublicData", () => {
  const entry = (source: "wikipedia" | "weather" | "elections") => ({
    source,
    title: `Titul ${source}`,
    content: `Obsah ${source}`,
    type: "fact" as const,
    category: "national",
    date: new Date(2024, 6, 13),
    dateEnd: null,
    sourceUrl: null,
    tags: [],
  });
  it("writes a block per applicable source in order", () => {
    const data: PublicData = {
      year: 2024,
      entries: [entry("weather"), entry("wikipedia")],
      failed: [{ source: "budget", label: "Rozpočet", error: "výpadek" }],
      unavailable: [],
      notApplicable: [
        { source: "munipolis", label: "Hlášení", applies: false, reason: "x" },
      ],
    };
    const text = formatPublicData(data);
    const blocks = text.split(/\n\n(?=## )/);
    expect(blocks.map((b) => b.split("\n")[0])).toEqual([
      "## Události v ČR a ve světě (Wikipedie)",
      "## Počasí (ČHMÚ)",
      "## Vodní stavy (ČHMÚ): pro rok 2024 nic",
      "## Výsledky voleb (ČSÚ): pro rok 2024 nic",
      "## Rozpočet obce (Monitor státní pokladny): teď se nepodařilo stáhnout (výpadek)",
      "## Počet obyvatel (ČSÚ): pro rok 2024 nic",
    ]);
    expect(blocks[0]).toContain("Titul wikipedia");
    expect(blocks[0]).toContain("[public:wikipedia:0]");
    expect(text).not.toContain("Hlášení obce");
  });

  it("says so when no source applies", () => {
    expect(
      formatPublicData({
        year: 2024,
        entries: [],
        failed: [],
        unavailable: [],
        notApplicable: PUBLIC_SOURCES.map((source) => ({
          source,
          label: source,
          applies: false,
          reason: "x",
        })),
      }),
    ).toBe("(žádná veřejná data)");
  });
});

describe("publicDataAsItems", () => {
  it("makes neutral synthetic api items carrying the year", () => {
    const items = publicDataAsItems({
      year: 2024,
      entries: [
        {
          source: "weather",
          title: "T",
          content: "C",
          type: "weather",
          category: "pocasi",
          date: null,
          dateEnd: null,
          sourceUrl: null,
          tags: ["a"],
        },
        {
          source: "weather",
          title: "T2",
          content: "C2",
          type: "weather",
          category: "pocasi",
          date: null,
          dateEnd: null,
          sourceUrl: null,
          tags: [],
        },
      ],
      failed: [],
      unavailable: [],
      notApplicable: [],
    });
    expect(items.map((i) => i.id)).toEqual([
      "public:weather:0",
      "public:weather:1",
    ]);
    expect(items[0]).toMatchObject({
      sourceType: "api",
      metadata: { year: 2024 },
      title: "T",
      tags: ["a"],
    });
  });
});
