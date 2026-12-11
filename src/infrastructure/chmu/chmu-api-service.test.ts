// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { ChmuApiServiceImpl } from "./chmu-api-service";

// Mock global fetch
const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

/** The directory listing of ČHMÚ's meteo metadata, newest file last. */
const METADATA_LISTING = `<html><body>
<a href="../">../</a>
<a href="12/">12/</a>
<a href="meta1-20261205.json">meta1-20261205.json</a>
<a href="meta1-20261206.json">meta1-20261206.json</a>
<a href="meta2-20261207.json">meta2-20261207.json</a>
</body></html>`;

/** A large ČHMÚ file, read as a stream like the real one. */
const jsonFile = (body: unknown) => new Response(JSON.stringify(body));

/**
 * A response whose body sends `parts` one by one, `everyMs` apart, then
 * ends – or, with `end: false`, goes quiet. It fails when the request is
 * aborted, like a real download.
 */
function trickle(
  parts: string[],
  everyMs: number,
  signal: AbortSignal | undefined,
  { end = true } = {},
) {
  const encoder = new TextEncoder();
  let sent = 0;
  let closed = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      signal?.addEventListener("abort", () => {
        if (!closed) controller.error(signal.reason);
        closed = true;
      });
      const next = () => {
        if (closed) return;
        if (sent < parts.length) {
          controller.enqueue(encoder.encode(parts[sent++]));
          setTimeout(next, everyMs);
        } else if (end) {
          closed = true;
          controller.close();
        }
      };
      setTimeout(next, everyMs);
    },
  });
  return new Response(body);
}

/** A JSON body cut into `count` parts. */
function cut(body: unknown, count: number): string[] {
  const text = JSON.stringify(body);
  const size = Math.ceil(text.length / count);
  return Array.from({ length: count }, (_, i) =>
    text.slice(i * size, (i + 1) * size),
  );
}

function mockMetadataListing() {
  mockFetch.mockResolvedValueOnce({
    ok: true,
    text: async () => METADATA_LISTING,
  });
}

describe("ChmuApiServiceImpl", () => {
  let service: ChmuApiServiceImpl;

  beforeEach(() => {
    service = new ChmuApiServiceImpl();
    mockFetch.mockReset();
  });

  describe("parseMeteoStations", () => {
    it("parses CHMU meteo station metadata format", async () => {
      mockMetadataListing();
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: {
            type: "DataCollection",
            data: {
              header: "WSI,GH_ID,FULL_NAME,GEOGR1,GEOGR2,ELEVATION,BEGIN_DATE",
              values: [
                [
                  "0-20000-0-11406",
                  "L3CHEB01",
                  "Cheb",
                  12.391389,
                  50.068333,
                  483.0,
                  "1863-10-01T00:00:00Z",
                ],
              ],
            },
          },
        }),
      });

      const stations = await service.fetchMeteoStations();
      expect(stations).toHaveLength(1);
      expect(stations[0]).toEqual({
        id: "0-20000-0-11406",
        code: "L3CHEB01",
        name: "Cheb",
        lon: 12.391389,
        lat: 50.068333,
        elevation: 483.0,
        beginDate: "1863-10-01T00:00:00Z",
      });
    });
  });

  it("reads the stations from the newest list ČHMÚ has published", async () => {
    mockMetadataListing();
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ data: { data: { header: "", values: [] } } }),
    });

    await service.fetchMeteoStations();

    expect(mockFetch.mock.calls[1][0]).toBe(
      "https://opendata.chmi.cz/meteorology/climate/recent/metadata/meta1-20261206.json",
    );
  });

  describe("parseHydroStations", () => {
    it("parses CHMU hydro station metadata format", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: {
            type: "DataCollection",
            data: {
              header:
                "objID,DBC,STATION_NAME,STREAM_NAME,GEOGR1,GEOGR2,SPA_TYP,SPAH_DS,SPAH_UNIT,DRYH,SPA1H,SPA2H,SPA3H,SPA4H,SPAQ_DS,SPAQ_UNIT,DRYQ,SPA1Q,SPA2Q,SPA3Q,SPA4Q,ISFORECAST",
              values: [
                [
                  "0-203-1-001000",
                  "001000",
                  "Spindleruv Mlyn",
                  "Labe",
                  50.7231692,
                  15.5980379,
                  "H",
                  "vodni stav",
                  "CM",
                  88,
                  165,
                  200,
                  220,
                  297,
                  "prutok",
                  "M3_S",
                  0.419,
                  19.3,
                  39.4,
                  54.5,
                  137,
                  0,
                ],
              ],
            },
          },
        }),
      });

      const stations = await service.fetchHydroStations();
      expect(stations).toHaveLength(1);
      expect(stations[0]).toEqual({
        id: "0-203-1-001000",
        code: "001000",
        name: "Spindleruv Mlyn",
        streamName: "Labe",
        lon: 15.5980379,
        lat: 50.7231692,
        spa1h: 165,
        spa2h: 200,
        spa3h: 220,
      });
    });
  });

  describe("parseDailyWeather", () => {
    it("parses CHMU daily weather observations", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: {
            data: {
              header: "STATION,ELEMENT,VTYPE,DT,VAL,FLAG,QUALITY",
              values: [
                [
                  "0-20000-0-11406",
                  "T",
                  "AVG",
                  "2025-01-01T06:00:00Z",
                  -2.3,
                  "",
                  0.0,
                ],
                [
                  "0-20000-0-11406",
                  "TMA",
                  "MAX",
                  "2025-01-01T00:00:00Z",
                  1.5,
                  "",
                  0.0,
                ],
                [
                  "0-20000-0-11406",
                  "SRA",
                  "SUM",
                  "2025-01-01T06:00:00Z",
                  3.2,
                  "",
                  0.0,
                ],
              ],
            },
          },
        }),
      });

      const obs = await service.fetchDailyWeather("0-20000-0-11406", 2025, 1);
      expect(obs).toHaveLength(3);
      expect(obs[0]).toEqual({
        date: "2025-01-01",
        element: "T",
        value: -2.3,
        quality: 0.0,
      });
    });

    it("keeps the daily mean temperature, not the readings at fixed hours", async () => {
      const row = (vtype: string, value: number) => [
        "0-203-0-11474",
        "T",
        vtype,
        "2026-11-01T00:00:00Z",
        value,
        "",
        0.0,
      ];
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: {
            data: {
              header: "STATION,ELEMENT,VTYPE,DT,VAL,FLAG,QUALITY",
              values: [
                row("AVG", 5.8),
                row("06:00", 2.1),
                row("13:00", 9.4),
                row("20:00", 5.9),
              ],
            },
          },
        }),
      });

      const obs = await service.fetchDailyWeather("0-203-0-11474", 2026, 11);

      expect(obs).toEqual([
        { date: "2026-11-01", element: "T", value: 5.8, quality: 0.0 },
      ]);
    });
  });

  describe("historical weather files", () => {
    /** Recent data is missing, so every month falls back to the station's file. */
    function serveHistoricalFiles() {
      mockFetch.mockImplementation(async (url: string) =>
        url.includes("/recent/")
          ? { ok: false, status: 404 }
          : jsonFile({
              data: {
                data: {
                  header: "STATION,ELEMENT,VTYPE,DT,VAL,FLAG,QUALITY",
                  values: [],
                },
              },
            }),
      );
    }
    const historicalDownloads = (station: string) =>
      mockFetch.mock.calls.filter(
        ([url]) =>
          String(url).includes("/historical/") &&
          String(url).endsWith(`dly-${station}.json`),
      ).length;

    it("keeps only the sixteen most recently used station-years", async () => {
      serveHistoricalFiles();
      const others = "BCDEFGHIJKLMNOP".split("");
      await service.fetchDailyWeather("A", 2010, 1);
      for (const station of others) {
        await service.fetchDailyWeather(station, 2010, 1);
      }
      // A is used again, so B is the least recently used.
      await service.fetchDailyWeather("A", 2010, 2);
      await service.fetchDailyWeather("Q", 2010, 1);
      expect(historicalDownloads("A")).toBe(1);

      await service.fetchDailyWeather("A", 2010, 3);
      await service.fetchDailyWeather("Q", 2010, 2);
      expect(historicalDownloads("A")).toBe(1);
      expect(historicalDownloads("Q")).toBe(1);
      expect(historicalDownloads("C")).toBe(1);

      await service.fetchDailyWeather("B", 2010, 2);
      expect(historicalDownloads("B")).toBe(2);
    });

    it("keeps only the year asked for, not the station's whole file", async () => {
      serveHistoricalFiles();
      await service.fetchDailyWeather("A", 2010, 1);
      await service.fetchDailyWeather("A", 2010, 2);
      expect(historicalDownloads("A")).toBe(1);

      await service.fetchDailyWeather("A", 2011, 1);
      expect(historicalDownloads("A")).toBe(2);
    });

    it("remembers that the station's file has nothing for the year", async () => {
      serveHistoricalFiles();
      expect(await service.fetchDailyWeather("A", 2026, 1)).toEqual([]);
      expect(await service.fetchDailyWeather("A", 2026, 2)).toEqual([]);
      expect(historicalDownloads("A")).toBe(1);
    });

    it("downloads a station's file once for the reads waiting for it", async () => {
      let finish: () => void = () => {};
      const downloaded = new Promise<void>((resolve) => {
        finish = resolve;
      });
      mockFetch.mockImplementation(async (url: string) => {
        if (url.includes("/recent/")) return { ok: false, status: 404 };
        await downloaded;
        return jsonFile({
          data: {
            data: {
              header: "STATION,ELEMENT,VTYPE,DT,VAL,FLAG,QUALITY",
              values: [
                ["A", "SRA", "SUM", "2010-01-04T00:00:00Z", 4, "", 0],
                ["A", "SRA", "SUM", "2011-03-05T00:00:00Z", 6, "", 0],
              ],
            },
          },
        });
      });

      const reads = Promise.all([
        service.fetchDailyWeather("A", 2010, 1),
        service.fetchDailyWeather("A", 2010, 2),
        service.fetchDailyWeather("A", 2011, 3),
      ]);
      // Let every read ask before the file arrives.
      await new Promise((resolve) => setTimeout(resolve, 0));
      finish();
      const [january, february, march] = await reads;

      expect(january.map((o) => o.value)).toEqual([4]);
      expect(february).toEqual([]);
      expect(march.map((o) => o.value)).toEqual([6]);
      expect(historicalDownloads("A")).toBe(1);
      // Each year asked for stays.
      await service.fetchDailyWeather("A", 2011, 4);
      expect(historicalDownloads("A")).toBe(1);
    });

    it("falls back to the station's file only when the month has no recent file (HTTP 404)", async () => {
      mockFetch.mockImplementation(async (url: string) =>
        url.includes("/recent/")
          ? { ok: false, status: 503 }
          : jsonFile({ data: { data: { values: [] } } }),
      );
      const error = await service
        .fetchDailyWeather("A", 2026, 1)
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      expect((error as { status?: number }).status).toBe(503);
      expect(historicalDownloads("A")).toBe(0);
    });

    it("fails when the recent month times out, rather than read the station's file", async () => {
      mockFetch.mockImplementation(async (url: string) => {
        if (url.includes("/recent/")) {
          throw new DOMException("The operation timed out.", "TimeoutError");
        }
        return jsonFile({ data: { data: { values: [] } } });
      });
      const error = await service
        .fetchDailyWeather("A", 2026, 1)
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      expect((error as { status?: number }).status).toBeUndefined();
      expect(historicalDownloads("A")).toBe(0);
    });

    it("keeps only the readings the chronicle uses, by month", async () => {
      const row = (element: string, vtype: string, dt: string, value = 1) => [
        "0-203-0-11433",
        element,
        vtype,
        dt,
        value,
        "",
        0.0,
      ];
      mockFetch.mockImplementation(async (url: string) =>
        url.includes("/recent/")
          ? { ok: false, status: 404 }
          : jsonFile({
              data: {
                data: {
                  header: "STATION,ELEMENT,VTYPE,DT,VAL,FLAG,QUALITY",
                  values: [
                    row("T", "AVG", "2024-01-01T00:00:00Z", 2),
                    row("T", "07:00", "2024-01-01T00:00:00Z", -1),
                    row("TMA", "MAX", "2024-01-01T00:00:00Z", 5),
                    row("TMI", "MIN", "2024-01-01T00:00:00Z", -3),
                    row("SRA", "SUM", "2024-01-01T00:00:00Z", 4),
                    row("SNO", "07:00", "2024-01-01T00:00:00Z", 10),
                    row("Fmax", "MAX", "2024-01-01T00:00:00Z", 20),
                    row("P", "AVG", "2024-01-01T00:00:00Z", 980),
                    row("H", "07:00", "2024-01-01T00:00:00Z", 80),
                    row("SRA", "SUM", "2024-02-03T00:00:00Z", 7),
                    row("SRA", "SUM", "2023-01-05T00:00:00Z", 9),
                  ],
                },
              },
            }),
      );

      const january = await service.fetchDailyWeather("0-203-0-11433", 2024, 1);
      const february = await service.fetchDailyWeather(
        "0-203-0-11433",
        2024,
        2,
      );

      expect(january.map((o) => [o.element, o.value])).toEqual([
        ["T", 2],
        ["TMA", 5],
        ["TMI", -3],
        ["SRA", 4],
        ["SNO", 10],
        ["Fmax", 20],
      ]);
      expect(february).toEqual([
        { date: "2024-02-03", element: "SRA", value: 7, quality: 0.0 },
      ]);
      expect(historicalDownloads("0-203-0-11433")).toBe(1);
    });

    describe("a slow download", () => {
      beforeEach(() => {
        vi.useFakeTimers();
      });
      afterEach(() => {
        vi.useRealTimers();
      });
      const file = {
        data: {
          data: {
            header: "STATION,ELEMENT,VTYPE,DT,VAL,FLAG,QUALITY",
            values: [["A", "SRA", "SUM", "2010-01-04T00:00:00Z", 4, "", 0]],
          },
        },
      };

      it("goes on as long as the station's file keeps coming", async () => {
        // Ten parts 20 s apart: over three minutes, never 30 s without bytes.
        mockFetch.mockImplementation(
          async (url: string, init?: { signal?: AbortSignal }) =>
            url.includes("/recent/")
              ? { ok: false, status: 404 }
              : trickle(cut(file, 10), 20_000, init?.signal),
        );
        const read = service.fetchDailyWeather("A", 2010, 1);
        await vi.advanceTimersByTimeAsync(220_000);
        expect((await read).map((o) => o.value)).toEqual([4]);
      });

      it("gives up a station's file that sends nothing for 30 seconds", async () => {
        mockFetch.mockImplementation(
          async (url: string, init?: { signal?: AbortSignal }) =>
            url.includes("/recent/")
              ? { ok: false, status: 404 }
              : trickle(cut(file, 10).slice(0, 2), 1_000, init?.signal, {
                  end: false,
                }),
        );
        const read = service
          .fetchDailyWeather("A", 2010, 1)
          .catch((e: unknown) => e);
        await vi.advanceTimersByTimeAsync(29_000);
        expect(mockFetch).toHaveBeenCalledTimes(2);
        await vi.advanceTimersByTimeAsync(5_000);
        const error = await read;
        expect(error).toBeInstanceOf(Error);
        // An outage, not missing data.
        expect((error as { status?: number }).status).toBeUndefined();
      });

      it("gives up a station's file that trickles for 15 minutes, and a later read downloads it again", async () => {
        // A few bytes every 29 s: never 30 s without bytes, never done.
        mockFetch.mockImplementation(
          async (url: string, init?: { signal?: AbortSignal }) =>
            url.includes("/recent/")
              ? { ok: false, status: 404 }
              : trickle(cut(file, 60), 29_000, init?.signal, { end: false }),
        );
        const historical = () =>
          mockFetch.mock.calls.filter(([url]) =>
            String(url).includes("/historical/"),
          );
        let settled = false;
        const read = service
          .fetchDailyWeather("A", 2010, 1)
          .catch((e: unknown) => e)
          .finally(() => {
            settled = true;
          });
        await vi.advanceTimersByTimeAsync(14 * 60_000);
        expect(settled).toBe(false);
        await vi.advanceTimersByTimeAsync(60_000 + 1_000);
        const error = await read;
        expect(error).toBeInstanceOf(Error);
        // An outage, not missing data.
        expect((error as { status?: number }).status).toBeUndefined();

        // The given-up download is not shared any more: a new read starts
        // its own.
        const again = service
          .fetchDailyWeather("A", 2010, 1)
          .catch((e: unknown) => e);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(historical()).toHaveLength(2);
        await vi.advanceTimersByTimeAsync(15 * 60_000);
        await again;
      });

      it("lets a read that comes later join the running download", async () => {
        mockFetch.mockImplementation(
          async (url: string, init?: { signal?: AbortSignal }) =>
            url.includes("/recent/")
              ? { ok: false, status: 404 }
              : trickle(cut(file, 10), 20_000, init?.signal),
        );
        const first = service.fetchDailyWeather("A", 2010, 1);
        // A retry of the weather, two minutes into the download.
        await vi.advanceTimersByTimeAsync(120_000);
        const retry = service.fetchDailyWeather("A", 2010, 1);
        await vi.advanceTimersByTimeAsync(100_000);
        expect((await first).map((o) => o.value)).toEqual([4]);
        expect((await retry).map((o) => o.value)).toEqual([4]);
        expect(
          mockFetch.mock.calls.filter(([url]) =>
            String(url).includes("/historical/"),
          ),
        ).toHaveLength(1);
      });
    });

    it("says ČHMÚ has no data for the station (HTTP 404)", async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 404 });
      const error = await service
        .fetchDailyWeather("A", 2010, 1)
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      expect((error as { status?: number }).status).toBe(404);
    });

    it("does not call a failed download missing data", async () => {
      mockFetch.mockImplementation(async (url: string) =>
        url.includes("/recent/")
          ? { ok: false, status: 404 }
          : { ok: false, status: 503 },
      );
      const error = await service
        .fetchDailyWeather("A", 2010, 1)
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      expect((error as { status?: number }).status).not.toBe(404);
    });
  });

  describe("fetchTemperaturePeriods", () => {
    const META2 =
      "https://opendata.chmi.cz/meteorology/climate/historical/metadata/meta2.json";
    const row = (
      obsType: string,
      station: string,
      from: string,
      to: string,
      element: string,
      schedule: string,
    ) => [obsType, station, from, to, element, "Teplota", "°C", 2.0, schedule];
    const metadata = {
      data: {
        type: "DataCollection",
        data: {
          header:
            "OBS_TYPE,WSI,BEGIN_DATE,END_DATE,EG_EL_ABBREVIATION,NAME,UN_DESCRIPTION,HEIGHT,SCHEDULE",
          values: [
            row(
              "DLY",
              "L",
              "2010-04-01T00:00:00Z",
              "2017-12-31T23:59:00Z",
              "T",
              "AVG,06:00,13:00,20:00",
            ),
            row(
              "DLY",
              "L",
              "2018-01-01T00:00:00Z",
              "3999-12-31T23:59:00Z",
              "T",
              "AVG,06:00,13:00,20:00",
            ),
            // Not the daily mean, or not the temperature.
            row(
              "DLY",
              "M",
              "1990-01-01T00:00:00Z",
              "3999-12-31T23:59:00Z",
              "T",
              "06:00,13:00,20:00",
            ),
            row(
              "DLY",
              "M",
              "1990-01-01T00:00:00Z",
              "3999-12-31T23:59:00Z",
              "TMA",
              "20:00",
            ),
            row(
              "10M",
              "N",
              "1990-01-01T00:00:00Z",
              "3999-12-31T23:59:00Z",
              "T",
              "10M",
            ),
          ],
        },
      },
    };

    it("reads when each station measured the daily mean temperature", async () => {
      mockFetch.mockResolvedValue(jsonFile(metadata));

      const periods = await service.fetchTemperaturePeriods();

      expect(mockFetch.mock.calls[0][0]).toBe(META2);
      expect([...periods.entries()]).toEqual([
        [
          "L",
          [
            { from: "2010-04-01T00:00:00Z", to: "2017-12-31T23:59:00Z" },
            // Still measuring.
            { from: "2018-01-01T00:00:00Z", to: null },
          ],
        ],
      ]);
    });

    it("downloads the metadata once a day, shared by the reads waiting for it", async () => {
      vi.useFakeTimers();
      try {
        mockFetch.mockImplementation(async () => jsonFile(metadata));
        await Promise.all([
          service.fetchTemperaturePeriods(),
          service.fetchTemperaturePeriods(),
        ]);
        await service.fetchTemperaturePeriods();
        expect(mockFetch).toHaveBeenCalledTimes(1);

        vi.setSystemTime(Date.now() + 24 * 60 * 60 * 1000);
        await service.fetchTemperaturePeriods();
        expect(mockFetch).toHaveBeenCalledTimes(2);
      } finally {
        vi.useRealTimers();
      }
    });

    it("keeps the status of a failed download, and tries again", async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 503 });
      const error = await service
        .fetchTemperaturePeriods()
        .catch((e: unknown) => e);
      expect((error as { status?: number }).status).toBe(503);

      mockFetch.mockResolvedValue({ ok: false, status: 404 });
      const missing = await service
        .fetchTemperaturePeriods()
        .catch((e: unknown) => e);
      expect((missing as { status?: number }).status).toBe(404);
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });
  });

  describe("fetchHydroYear", () => {
    /** A ČHMÚ hydro file with the given time series. */
    const hydroFile = (series: Record<string, [string, number][]>) => ({
      ok: true,
      json: async () => ({
        objID: "0-203-1-194500",
        tsList: Object.entries(series).map(([tsConID, values]) => ({
          tsConID,
          unit: tsConID.startsWith("H") ? "CM" : "M3_S",
          tsData: {
            type: "DataCollection",
            data: { header: "DT,VAL", values },
          },
        })),
      }),
    });
    const HOURLY =
      "https://opendata.chmi.cz/hydrology/historical/data/hourly/H_0-203-1-194500_HQ_2024.json";
    const DAILY =
      "https://opendata.chmi.cz/hydrology/historical/data/daily/H_0-203-1-194500_DQ_2024.json";
    const requested = () => mockFetch.mock.calls.map(([url]) => url);

    it("takes each day's highest hourly level and discharge, by the day in Czechia", async () => {
      mockFetch.mockResolvedValueOnce(
        hydroFile({
          HH: [
            ["2024-06-03T00:00:00Z", 280],
            ["2024-06-03T10:00:00Z", 300],
            ["2024-06-03T21:00:00Z", 290],
            // Midnight in Prague: the 4th.
            ["2024-06-03T22:00:00Z", 332],
          ],
          QH: [
            ["2024-06-03T10:00:00Z", 180],
            ["2024-06-03T22:00:00Z", 216],
          ],
        }),
      );

      const hydro = await service.fetchHydroYear("0-203-1-194500", 2024);

      expect(hydro).toEqual({
        readings: "hourly",
        days: [
          { date: "2024-06-03", level: 300, discharge: 180 },
          { date: "2024-06-04", level: 332, discharge: 216 },
        ],
      });
      expect(requested()).toEqual([HOURLY]);
    });

    it("takes the daily means when ČHMÚ has no hourly readings of the year (HTTP 404)", async () => {
      mockFetch.mockImplementation(async (url: string) =>
        url === HOURLY
          ? { ok: false, status: 404 }
          : hydroFile({
              HD: [
                ["2024-01-01T00:00:00Z", 114],
                ["2024-01-02T00:00:00Z", 112],
              ],
              QD: [
                ["2024-01-01T00:00:00Z", 1.58],
                ["2024-01-02T00:00:00Z", 1.42],
              ],
            }),
      );

      const hydro = await service.fetchHydroYear("0-203-1-194500", 2024);

      expect(hydro).toEqual({
        readings: "daily",
        days: [
          { date: "2024-01-01", level: 114, discharge: 1.58 },
          { date: "2024-01-02", level: 112, discharge: 1.42 },
        ],
      });
      expect(requested()).toEqual([HOURLY, DAILY]);
    });

    it("downloads a station's year once", async () => {
      mockFetch.mockResolvedValue(
        hydroFile({ HH: [["2024-05-03T10:00:00Z", 320]] }),
      );
      await service.fetchHydroYear("0-203-1-194500", 2024);
      const again = await service.fetchHydroYear("0-203-1-194500", 2024);
      expect(again.days).toEqual([
        { date: "2024-05-03", level: 320, discharge: null },
      ]);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it("gives the hourly readings 25 seconds to download", async () => {
      const timeout = vi.spyOn(AbortSignal, "timeout");
      mockFetch.mockResolvedValue(hydroFile({ HH: [] }));
      await service.fetchHydroYear("0-203-1-194500", 2024);
      expect(timeout.mock.calls).toEqual([[25_000]]);
      timeout.mockRestore();
    });

    it("says ČHMÚ has no data of the station for the year (HTTP 404)", async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 404 });
      const error = await service
        .fetchHydroYear("0-203-1-194500", 2026)
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      expect((error as { status?: number }).status).toBe(404);
    });

    it("does not take the daily means when the hourly readings fail to download", async () => {
      mockFetch.mockImplementation(async (url: string) =>
        url === HOURLY ? { ok: false, status: 503 } : hydroFile({ HD: [] }),
      );
      const error = await service
        .fetchHydroYear("0-203-1-194500", 2024)
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      expect((error as { status?: number }).status).toBe(503);
      expect(requested()).toEqual([HOURLY]);
    });

    it("tries a failed year again", async () => {
      mockFetch.mockResolvedValue({ ok: false, status: 503 });
      await service.fetchHydroYear("0-203-1-194500", 2024).catch(() => {});
      await service.fetchHydroYear("0-203-1-194500", 2024).catch(() => {});
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });
  });

  describe("findMeteoStations", () => {
    it("matches station name by query substring", async () => {
      mockMetadataListing();
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: {
            data: {
              header: "WSI,GH_ID,FULL_NAME,GEOGR1,GEOGR2,ELEVATION,BEGIN_DATE",
              values: [
                [
                  "0-20000-0-11406",
                  "L3CHEB01",
                  "Cheb",
                  12.39,
                  50.07,
                  483,
                  "1863-10-01T00:00:00Z",
                ],
                [
                  "0-20000-0-11414",
                  "L3KVAL01",
                  "Karlovy Vary",
                  12.91,
                  50.2,
                  603,
                  "1950-06-01T00:00:00Z",
                ],
                [
                  "0-20000-0-11520",
                  "P1PRUZ01",
                  "Praha-Ruzyne",
                  14.26,
                  50.1,
                  364,
                  "1920-01-01T00:00:00Z",
                ],
              ],
            },
          },
        }),
      });

      const results = await service.findMeteoStations("Cheb");
      expect(results).toHaveLength(1);
      expect(results[0].name).toBe("Cheb");
    });
  });

  describe("findHydroStations", () => {
    it("matches by water body name", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          data: {
            data: {
              header:
                "objID,DBC,STATION_NAME,STREAM_NAME,GEOGR1,GEOGR2,SPA_TYP,SPAH_DS,SPAH_UNIT,DRYH,SPA1H,SPA2H,SPA3H,SPA4H,SPAQ_DS,SPAQ_UNIT,DRYQ,SPA1Q,SPA2Q,SPA3Q,SPA4Q,ISFORECAST",
              values: [
                [
                  "0-203-1-001000",
                  "001000",
                  "Spindleruv Mlyn",
                  "Labe",
                  50.72,
                  15.6,
                  "H",
                  "vodni stav",
                  "CM",
                  88,
                  165,
                  200,
                  220,
                  297,
                  "prutok",
                  "M3_S",
                  0.419,
                  19.3,
                  39.4,
                  54.5,
                  137,
                  0,
                ],
                [
                  "0-203-1-050000",
                  "050000",
                  "Brandys nad Labem",
                  "Labe",
                  50.19,
                  14.67,
                  "H",
                  "vodni stav",
                  "CM",
                  100,
                  200,
                  300,
                  400,
                  500,
                  "prutok",
                  "M3_S",
                  10,
                  100,
                  200,
                  300,
                  500,
                  0,
                ],
                [
                  "0-203-1-200000",
                  "200000",
                  "Plzen",
                  "Berounka",
                  49.75,
                  13.38,
                  "H",
                  "vodni stav",
                  "CM",
                  100,
                  200,
                  300,
                  400,
                  500,
                  "prutok",
                  "M3_S",
                  10,
                  100,
                  200,
                  300,
                  500,
                  0,
                ],
              ],
            },
          },
        }),
      });

      const results = await service.findHydroStations("", ["Labe"]);
      expect(results).toHaveLength(2);
      expect(results.every((s) => s.streamName === "Labe")).toBe(true);
    });
  });
});
