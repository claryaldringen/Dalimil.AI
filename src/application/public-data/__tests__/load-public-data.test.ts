import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Municipality } from "@/domain/entities";
import type { ActivityItem } from "@/lib/activity";
import { PUBLIC_SOURCES } from "../types";
import { fetchByTitle } from "@/infrastructure/wikipedia/wikipedia-client";
import {
  FAILED_SOURCE_RETRY_MS,
  PUBLIC_DATA_CACHE_MS,
  PUBLIC_SOURCE_TIMEOUT_MS,
  WEATHER_TIMEOUT_MS,
  clearPublicDataCache,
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
  const deps = {
    chmuService: { fetchDailyWeather },
    budgetService: { fetchBudgetsForIcos },
    populationService: { fetchPopulationData },
    munipolisService: { fetchPosts },
    municipalitySourceRepository: {
      findByMunicipalityAndAdapter: vi.fn(async () => ({
        id: "s1",
        config: { stationId: "ST1" },
      })),
      create: vi.fn(),
    },
  };
  return {
    deps: deps as unknown as LoadPublicDataDeps,
    fetchDailyWeather,
    fetchBudgetsForIcos,
    fetchPopulationData,
    fetchPosts,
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
  const statusOf = (m: Partial<Municipality>, year: number, source: string) =>
    publicSourcesFor({ ...municipality, ...m }, year, NOW).find(
      (s) => s.source === source,
    );

  it("lists every source in order with its label", () => {
    const all = publicSourcesFor(municipality, 2024, NOW);
    expect(all.map((s) => s.source)).toEqual([
      "wikipedia",
      "weather",
      "elections",
      "budget",
      "population",
      "munipolis",
    ]);
    expect(all.every((s) => s.applies)).toBe(true);
    expect(all[0].label).toBe("Události v ČR a ve světě (Wikipedie)");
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
    expect(statusOf({}, 2015, "elections")).toMatchObject({
      applies: false,
      reason: "v roce 2015 nebyly volby",
    });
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
    expect(data.notApplicable.map((s) => s.source)).toEqual(["budget"]);
    expect(data.entries.some((e) => e.source === "wikipedia")).toBe(true);
    expect(data.failed).toEqual([]);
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
    expect(first.failed.map((f) => f.source)).toContain("weather");
    missing.mockResolvedValue({
      id: "s1",
      config: { stationId: "ST1" },
    } as never);
    const second = await loadPublicData(deps, { municipality, year: 2024 });
    expect(second.failed.map((f) => f.source)).not.toContain("weather");
    expect(fetchDailyWeather).toHaveBeenCalled();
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
      notApplicable: [
        { source: "munipolis", label: "Hlášení", applies: false, reason: "x" },
      ],
    };
    const text = formatPublicData(data);
    const blocks = text.split(/\n\n(?=## )/);
    expect(blocks.map((b) => b.split("\n")[0])).toEqual([
      "## Události v ČR a ve světě (Wikipedie)",
      "## Počasí (ČHMÚ)",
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
