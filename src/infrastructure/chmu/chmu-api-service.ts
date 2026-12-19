import type {
  ChmuService,
  MeteoStation,
  HydroStation,
  WeatherObservation,
  HydroObservation,
  HydroYear,
  MeasuredPeriod,
  MonthlyClimate,
} from "@/domain/services/chmu-service";

const BASE_URL = "https://opendata.chmi.cz";
const TIMEOUT_MS = 15_000;
/**
 * A large file – a station's historical weather (up to ~46 MB, Lány) or
 * the station metadata (~10 MB) – is given up when no bytes came for this
 * long: at ČHMÚ's ~0.5 MB/s a slow but progressing download finishes (up to
 * LARGE_DOWNLOAD_CAP_MS), and the reads waiting for it share it.
 */
const STALL_TIMEOUT_MS = 30_000;
/**
 * A large file still not done after this long is given up all the same: a
 * download that trickles (a few bytes before each stall) would otherwise
 * never end, and every read waiting for it would fail with it. Lány's
 * ~46 MB takes about a minute; this is room for ČHMÚ at a tenth of its pace.
 */
const LARGE_DOWNLOAD_CAP_MS = 15 * 60 * 1000;
/** The station metadata is kept this long. */
const METADATA_KEPT_MS = 24 * 60 * 60 * 1000;
/**
 * Station-years of historical weather kept in memory, reduced to the
 * readings used (~250 KB each).
 */
const STATION_YEARS_KEPT = 16;
/** Water stations' years kept in memory, as their days (366 at most). */
const HYDRO_YEARS_KEPT = 16;
/**
 * A water station's hourly readings of a year are ~0.5 MB: with the station
 * list (TIMEOUT_MS) they fit in the source's 45 s.
 */
const HOURLY_HYDRO_TIMEOUT_MS = 25_000;
const HOUR_MS = 60 * 60 * 1000;

/**
 * The weather the chronicle uses: the daily mean temperature, its maximum
 * and minimum, precipitation, the snow cover, new snow and the strongest gust.
 */
const USED_ELEMENTS = new Set([
  "T",
  "TMA",
  "TMI",
  "SRA",
  // The depth of the snow cover; SNO is only the snow that fell that day.
  "SCE",
  "SNO",
  "Fmax",
]);

/**
 * A failed download from ČHMÚ, carrying the response status: 404 when ČHMÚ
 * has no such file (no data of the station, or not for that year).
 */
export class ChmuHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** The error of a download as `message`, keeping its HTTP status. */
function downloadError(err: unknown, message: string): Error {
  const full = `${message}: ${err instanceof Error ? err.message : String(err)}`;
  return err instanceof ChmuHttpError
    ? new ChmuHttpError(err.status, full)
    : new Error(full);
}

/** A map that keeps only its `size` most recently used entries. */
class RecentlyUsed<V> {
  private readonly entries = new Map<string, V>();

  constructor(private readonly size: number) {}

  get(key: string): V | undefined {
    const value = this.entries.get(key);
    if (value !== undefined) {
      // Most recently used last.
      this.entries.delete(key);
      this.entries.set(key, value);
    }
    return value;
  }

  set(key: string, value: V): void {
    this.entries.delete(key);
    this.entries.set(key, value);
    while (this.entries.size > this.size) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }
}

/** Readings by month ("2024-05"). */
type ByMonth<T> = Map<string, T[]>;

function addToMonth<T>(byMonth: ByMonth<T>, date: string, item: T): void {
  const month = date.slice(0, 7);
  const list = byMonth.get(month);
  if (list) list.push(item);
  else byMonth.set(month, [item]);
}

/** Approximate distance in km between two WGS-84 points. */
function haversineKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// CHMU JSON wrapper structure
interface ChmuResponse {
  data: {
    type?: string;
    data: {
      header: string;
      values: unknown[][];
    };
  };
}

// Historical hydro format
interface ChmuHydroHistorical {
  objID: string;
  tsList: {
    tsConID: string;
    unit: string;
    tsData: {
      type: string;
      data: {
        header: string;
        values: [string, number][];
      };
    };
  }[];
}

export class ChmuApiServiceImpl implements ChmuService {
  private meteoStationsCache: MeteoStation[] | null = null;
  private hydroStationsCache: HydroStation[] | null = null;
  /**
   * Historical weather by station and year ("<station> <year>"), kept only
   * as the readings the chronicle uses, by month, and only the
   * STATION_YEARS_KEPT most recently used: a year's weather reads one
   * station (two with a nearby climate station) month by month, and several
   * municipalities may be written at the same time. A station's file holds
   * all its years (up to ~46 MB to download): only the years asked for stay.
   */
  private historicalWeather = new RecentlyUsed<ByMonth<WeatherObservation>>(
    STATION_YEARS_KEPT,
  );
  /**
   * Station files being downloaded, shared by the reads waiting for them –
   * also a retry of the weather, or a later load, that comes while one runs.
   * Nothing a reader does stops them; only a stall does.
   */
  private monthlyClimate = new RecentlyUsed<{
    at: number;
    months: MonthlyClimate[];
  }>(20);
  private monthlyClimateDownloads = new Map<
    string,
    Promise<MonthlyClimate[]>
  >();
  private historicalDownloads = new Map<
    string,
    Promise<Map<number, ByMonth<WeatherObservation>>>
  >();
  /** When each station measured the daily mean temperature, for a day. */
  private temperaturePeriods: {
    at: number;
    periods: ReadonlyMap<string, MeasuredPeriod[]>;
  } | null = null;
  private temperaturePeriodsDownload: Promise<
    ReadonlyMap<string, MeasuredPeriod[]>
  > | null = null;
  /** Water stations' years: ČHMÚ serves a station's whole year at once. */
  private hydroYears = new RecentlyUsed<HydroYear>(HYDRO_YEARS_KEPT);

  private async fetchOk(url: string, timeoutMs = TIMEOUT_MS) {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { "User-Agent": "DalimilAI/1.0 (obecni-kronika)" },
    });
    if (!res.ok) {
      throw new ChmuHttpError(
        res.status,
        `CHMU API error: ${res.status} for ${url}`,
      );
    }
    return res;
  }

  private async fetchJson<T>(url: string, timeoutMs?: number): Promise<T> {
    const res = await this.fetchOk(url, timeoutMs);
    return res.json() as Promise<T>;
  }

  /**
   * A large JSON file, given up when it stalls (STALL_TIMEOUT_MS without
   * bytes, the response included) or is not done in LARGE_DOWNLOAD_CAP_MS.
   */
  private async fetchLargeJson<T>(url: string): Promise<T> {
    const controller = new AbortController();
    const cap = setTimeout(
      () =>
        controller.abort(
          new Error(
            `CHMU API: ${url} not downloaded in ${LARGE_DOWNLOAD_CAP_MS / 60_000} min`,
          ),
        ),
      LARGE_DOWNLOAD_CAP_MS,
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stallAfter = () => {
      clearTimeout(timer);
      timer = setTimeout(
        () =>
          controller.abort(
            new Error(
              `CHMU API: nothing for ${STALL_TIMEOUT_MS / 1000} s from ${url}`,
            ),
          ),
        STALL_TIMEOUT_MS,
      );
    };
    stallAfter();
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { "User-Agent": "DalimilAI/1.0 (obecni-kronika)" },
      });
      if (!res.ok) {
        throw new ChmuHttpError(
          res.status,
          `CHMU API error: ${res.status} for ${url}`,
        );
      }
      if (!res.body) throw new Error(`CHMU API: no body for ${url}`);
      const chunks: Uint8Array[] = [];
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        stallAfter();
      }
      clearTimeout(timer);
      clearTimeout(cap);
      // The parts are let go as they are joined, and the joined bytes once
      // they are text: the parse holds one copy of the file, not three.
      const text = Buffer.concat(chunks.splice(0)).toString("utf8");
      return JSON.parse(text) as T;
    } finally {
      clearTimeout(timer);
      clearTimeout(cap);
    }
  }

  private async fetchText(url: string): Promise<string> {
    const res = await this.fetchOk(url);
    return res.text();
  }

  async fetchMeteoStations(): Promise<MeteoStation[]> {
    if (this.meteoStationsCache) return this.meteoStationsCache;

    // ČHMÚ publishes the station list a few days late: take the newest
    // file its directory lists.
    const dir = `${BASE_URL}/meteorology/climate/recent/metadata/`;
    const listing = await this.fetchText(dir);
    const newest = [...listing.matchAll(/meta1-(\d{8})\.json/g)]
      .map((m) => m[0])
      .sort()
      .at(-1);
    if (!newest) throw new Error(`CHMU API: no station list in ${dir}`);

    const data = await this.fetchJson<ChmuResponse>(dir + newest);
    // header: WSI,GH_ID,FULL_NAME,GEOGR1,GEOGR2,ELEVATION,BEGIN_DATE
    const stations: MeteoStation[] = data.data.data.values.map((row) => ({
      id: row[0] as string,
      code: row[1] as string,
      name: row[2] as string,
      lon: row[3] as number,
      lat: row[4] as number,
      elevation: row[5] as number,
      beginDate: row[6] as string,
    }));

    this.meteoStationsCache = stations;
    return stations;
  }

  async fetchHydroStations(): Promise<HydroStation[]> {
    if (this.hydroStationsCache) return this.hydroStationsCache;

    const url = `${BASE_URL}/hydrology/now/metadata/meta1.json`;
    const data = await this.fetchJson<ChmuResponse>(url);
    // header: objID,DBC,STATION_NAME,STREAM_NAME,GEOGR1,GEOGR2,...,SPA1H,SPA2H,SPA3H,...
    const stations: HydroStation[] = data.data.data.values.map((row) => ({
      id: row[0] as string,
      code: row[1] as string,
      name: row[2] as string,
      streamName: row[3] as string,
      lat: row[4] as number,
      lon: row[5] as number,
      spa1h: (row[10] as number) || null,
      spa2h: (row[11] as number) || null,
      spa3h: (row[12] as number) || null,
    }));

    this.hydroStationsCache = stations;
    return stations;
  }

  async findMeteoStations(query: string): Promise<MeteoStation[]> {
    const stations = await this.fetchMeteoStations();
    const q = query.toLowerCase();
    return stations.filter((s) => s.name.toLowerCase().includes(q));
  }

  async findHydroStations(
    query: string,
    waterBodies?: string[],
  ): Promise<HydroStation[]> {
    const stations = await this.fetchHydroStations();
    const q = query.toLowerCase();
    return stations.filter((s) => {
      if (q && s.name.toLowerCase().includes(q)) return true;
      if (waterBodies?.length) {
        return waterBodies.some(
          (wb) => s.streamName.toLowerCase() === wb.toLowerCase(),
        );
      }
      return false;
    });
  }

  async findNearestMeteoStation(
    lat: number,
    lon: number,
  ): Promise<MeteoStation | null> {
    const stations = await this.fetchMeteoStations();
    if (stations.length === 0) return null;

    let best: MeteoStation | null = null;
    let bestDist = Infinity;
    for (const s of stations) {
      const d = haversineKm(lat, lon, s.lat, s.lon);
      if (d < bestDist) {
        bestDist = d;
        best = s;
      }
    }
    return best;
  }

  async findNearestHydroStations(
    lat: number,
    lon: number,
    waterBodies: string[],
  ): Promise<HydroStation[]> {
    const stations = await this.fetchHydroStations();
    if (waterBodies.length === 0) return [];

    const wbLower = waterBodies.map((wb) => wb.toLowerCase());

    // Filter to stations on matching streams
    const matching = stations.filter((s) =>
      wbLower.some((wb) => s.streamName.toLowerCase() === wb),
    );

    if (matching.length === 0) return [];

    // For each unique stream, pick the nearest station
    const byStream = new Map<string, HydroStation>();
    const byStreamDist = new Map<string, number>();
    for (const s of matching) {
      const key = s.streamName.toLowerCase();
      const d = haversineKm(lat, lon, s.lat, s.lon);
      if (!byStream.has(key) || d < byStreamDist.get(key)!) {
        byStream.set(key, s);
        byStreamDist.set(key, d);
      }
    }

    return Array.from(byStream.values());
  }

  async fetchDailyWeather(
    stationId: string,
    year: number,
    month: number,
  ): Promise<WeatherObservation[]> {
    const mm = String(month).padStart(2, "0");
    const ym = `${year}${mm}`;
    const prefix = `${year}-${mm}`;

    // Try recent data first (fast, small files)
    const recentUrl = `${BASE_URL}/meteorology/climate/recent/data/daily/${mm}/dly-${stationId}-${ym}.json`;

    const failure = `Weather data not available for station ${stationId}, ${year}-${mm}`;
    try {
      const data = await this.fetchJson<ChmuResponse>(recentUrl);
      return weatherByMonth(usedReadings(data)).get(prefix) ?? [];
    } catch (err) {
      // Only a month without a recent file (404) is in the station's file;
      // a failed download is no answer (the month would lose its data).
      if (!(err instanceof ChmuHttpError && err.status === 404)) {
        throw downloadError(err, failure);
      }
    }

    // Fallback: historical endpoint (single large file per station, all years)
    try {
      const historical = await this.historicalYear(stationId, year);
      return historical.get(prefix) ?? [];
    } catch (err) {
      throw downloadError(err, failure);
    }
  }

  /**
   * The station's year from its historical file, nothing when the file has
   * none. The file is downloaded once for the reads waiting for it, and only
   * the years they ask for are kept.
   */
  private async historicalYear(
    stationId: string,
    year: number,
  ): Promise<ByMonth<WeatherObservation>> {
    const key = `${stationId} ${year}`;
    const kept = this.historicalWeather.get(key);
    if (kept) return kept;

    let download = this.historicalDownloads.get(stationId);
    if (!download) {
      const url = `${BASE_URL}/meteorology/climate/historical/data/daily/dly-${stationId}.json`;
      download = this.fetchLargeJson<ChmuResponse>(url).then((data) =>
        weatherByYear(usedReadings(data)),
      );
      this.historicalDownloads.set(stationId, download);
      // Shared only while it runs: its file is not kept whole.
      download
        .finally(() => this.historicalDownloads.delete(stationId))
        .catch(() => {});
    }
    const byYear = await download;
    const months = byYear.get(year) ?? new Map();
    this.historicalWeather.set(key, months);
    return months;
  }

  /**
   * The station's months of all its years (a file of a few MB), kept for a
   * day; reads waiting for it share one download.
   */
  async fetchMonthlyClimate(stationId: string): Promise<MonthlyClimate[]> {
    const kept = this.monthlyClimate.get(stationId);
    if (kept && Date.now() - kept.at < METADATA_KEPT_MS) return kept.months;

    let download = this.monthlyClimateDownloads.get(stationId);
    if (!download) {
      const url = `${BASE_URL}/meteorology/climate/historical/data/monthly/mly-${stationId}.json`;
      download = this.fetchLargeJson<ChmuResponse>(url)
        .then(monthlyClimate)
        .catch((err) => {
          if (err instanceof ChmuHttpError && err.status === 404) return [];
          throw downloadError(err, `Monthly climate of ${stationId}`);
        })
        .then((months) => {
          this.monthlyClimate.set(stationId, { at: Date.now(), months });
          return months;
        });
      this.monthlyClimateDownloads.set(stationId, download);
      const started = download;
      download
        .finally(() => {
          if (this.monthlyClimateDownloads.get(stationId) === started) {
            this.monthlyClimateDownloads.delete(stationId);
          }
        })
        .catch(() => {});
    }
    return download;
  }

  /**
   * When each station measured the daily mean temperature, from ČHMÚ's
   * station metadata (~10 MB): downloaded once a day, shared by the reads
   * waiting for it.
   */
  async fetchTemperaturePeriods(): Promise<
    ReadonlyMap<string, MeasuredPeriod[]>
  > {
    const kept = this.temperaturePeriods;
    if (kept && Date.now() - kept.at < METADATA_KEPT_MS) return kept.periods;

    if (!this.temperaturePeriodsDownload) {
      const url = `${BASE_URL}/meteorology/climate/historical/metadata/meta2.json`;
      const download = this.fetchLargeJson<ChmuResponse>(url).then((data) => {
        const periods = temperaturePeriods(data);
        this.temperaturePeriods = { at: Date.now(), periods };
        return periods;
      });
      this.temperaturePeriodsDownload = download;
      download
        .finally(() => {
          if (this.temperaturePeriodsDownload === download) {
            this.temperaturePeriodsDownload = null;
          }
        })
        .catch(() => {});
    }
    try {
      return await this.temperaturePeriodsDownload;
    } catch (err) {
      throw downloadError(err, "Station metadata not available");
    }
  }

  /**
   * A water station's year: from its hourly readings, which give the day's
   * highest level and discharge, or – for a year ČHMÚ has no hourly
   * readings of (404) – from its daily means. A failed download of the
   * hourly readings fails (the daily means would understate a flood).
   */
  async fetchHydroYear(stationId: string, year: number): Promise<HydroYear> {
    const key = `${stationId} ${year}`;
    const kept = this.hydroYears.get(key);
    if (kept) return kept;

    const dir = `${BASE_URL}/hydrology/historical/data`;
    const failure = `Hydro data not available for station ${stationId}, ${year}`;
    let hydro: HydroYear;
    const hourly = await this.hydroFile(
      `${dir}/hourly/H_${stationId}_HQ_${year}.json`,
      failure,
      HOURLY_HYDRO_TIMEOUT_MS,
    );
    if (hourly) {
      hydro = {
        readings: "hourly",
        days: hydroDays(hourly, { level: "HH", discharge: "QH" }, pragueDate),
      };
    } else {
      const daily = await this.hydroFile(
        `${dir}/daily/H_${stationId}_DQ_${year}.json`,
        failure,
      );
      if (!daily) {
        throw new ChmuHttpError(
          404,
          `${failure}: ČHMÚ has no file of the year`,
        );
      }
      hydro = {
        readings: "daily",
        days: hydroDays(daily, { level: "HD", discharge: "QD" }, (dt) =>
          dt.slice(0, 10),
        ),
      };
    }
    this.hydroYears.set(key, hydro);
    return hydro;
  }

  /** A ČHMÚ hydro file; null when ČHMÚ has none (404). */
  private async hydroFile(
    url: string,
    failure: string,
    timeoutMs?: number,
  ): Promise<ChmuHydroHistorical | null> {
    try {
      return await this.fetchJson<ChmuHydroHistorical>(url, timeoutMs);
    } catch (err) {
      if (err instanceof ChmuHttpError && err.status === 404) return null;
      throw downloadError(err, failure);
    }
  }
}

/** The readings of a ČHMÚ weather file the chronicle uses. */
function* usedReadings(data: ChmuResponse): Generator<WeatherObservation> {
  // header: STATION,ELEMENT,VTYPE,DT,VAL,FLAG,QUALITY
  for (const row of data.data.data.values) {
    const element = row[1] as string;
    if (!USED_ELEMENTS.has(element)) continue;
    // The temperature comes as the daily mean ("AVG") and as readings at
    // fixed hours; a day's temperature is its mean.
    if (element === "T" && row[2] !== "AVG") continue;
    yield {
      date: (row[3] as string).slice(0, 10), // "2025-01-15"
      element,
      value: row[4] as number,
      quality: row[6] as number,
    };
  }
}

/** A station's monthly mean temperature and precipitation, all its years. */
function monthlyClimate(data: ChmuResponse): MonthlyClimate[] {
  // header: STATION,ELEMENT,YEAR,MONTH,TIMEFUNCTION,MDFUNCTION,VALUE,
  //         FLAG_REPEAT,FLAG_INTERRUPTED
  const months: MonthlyClimate[] = [];
  for (const row of data.data.data.values) {
    const element = row[1];
    const wanted =
      (element === "T" && row[4] === "AVG" && row[5] === "AVG") ||
      (element === "SRA" && row[5] === "SUM");
    const value = row[6];
    if (!wanted || typeof value !== "number") continue;
    // A month ČHMÚ marks as interrupted is not a whole month.
    if (row[8]) continue;
    months.push({
      element: element as "T" | "SRA",
      year: Number(row[2]),
      month: Number(row[3]),
      value,
    });
  }
  return months;
}

function weatherByMonth(
  readings: Iterable<WeatherObservation>,
): ByMonth<WeatherObservation> {
  const byMonth: ByMonth<WeatherObservation> = new Map();
  for (const reading of readings) addToMonth(byMonth, reading.date, reading);
  return byMonth;
}

/**
 * The periods each station measured the daily mean temperature in, from
 * ČHMÚ's station metadata (meta2.json).
 */
function temperaturePeriods(data: ChmuResponse): Map<string, MeasuredPeriod[]> {
  // header: OBS_TYPE,WSI,BEGIN_DATE,END_DATE,EG_EL_ABBREVIATION,NAME,
  //         UN_DESCRIPTION,HEIGHT,SCHEDULE
  const periods = new Map<string, MeasuredPeriod[]>();
  for (const row of data.data.data.values) {
    if (row[0] !== "DLY" || row[4] !== "T") continue;
    // The chronicle takes the daily mean, not readings at fixed hours.
    if (!String(row[8]).split(",").includes("AVG")) continue;
    const station = row[1] as string;
    const to = row[3] as string;
    const period = {
      from: row[2] as string,
      // "3999-12-31…": still measuring.
      to: to.startsWith("3999") ? null : to,
    };
    const list = periods.get(station);
    if (list) list.push(period);
    else periods.set(station, [period]);
  }
  return periods;
}

/** Readings by year, and in it by month. */
function weatherByYear(
  readings: Iterable<WeatherObservation>,
): Map<number, ByMonth<WeatherObservation>> {
  const byYear = new Map<number, ByMonth<WeatherObservation>>();
  for (const reading of readings) {
    const year = Number(reading.date.slice(0, 4));
    let byMonth = byYear.get(year);
    if (!byMonth) {
      byMonth = new Map();
      byYear.set(year, byMonth);
    }
    addToMonth(byMonth, reading.date, reading);
  }
  return byYear;
}

/**
 * When the clocks go forward (March) or back (October) in the year, at
 * 01:00 UTC on the month's last Sunday – the EU's rule since 1996.
 */
function clockChange(year: number, month: 2 | 9): number {
  const lastDay = new Date(Date.UTC(year, month + 1, 0));
  const lastSunday = lastDay.getUTCDate() - lastDay.getUTCDay();
  return Date.UTC(year, month, lastSunday, 1);
}

const summerTime = new Map<number, [number, number]>();

/**
 * "2024-06-04" – the day in Czechia of a ČHMÚ time in UTC
 * ("2024-06-03T22:00:00Z"), so a flood peak at midnight is on its day.
 */
function pragueDate(dt: string): string {
  const t = Date.parse(dt);
  const year = Number(dt.slice(0, 4));
  let summer = summerTime.get(year);
  if (!summer) {
    summer = [clockChange(year, 2), clockChange(year, 9)];
    summerTime.set(year, summer);
  }
  const offset = t >= summer[0] && t < summer[1] ? 2 : 1;
  // Only the last hours of a day in UTC are the next day in Czechia.
  return new Date(t).getUTCHours() + offset < 24
    ? dt.slice(0, 10)
    : new Date(t + offset * HOUR_MS).toISOString().slice(0, 10);
}

/**
 * A water station's days with their highest level and discharge – of the
 * hourly readings, or the one daily mean – sorted by date.
 */
function hydroDays(
  hydro: ChmuHydroHistorical,
  series: { level: string; discharge: string },
  dateOf: (dt: string) => string,
): HydroObservation[] {
  const days = new Map<string, HydroObservation>();
  const values = (id: string) =>
    hydro.tsList.find((ts) => ts.tsConID === id)?.tsData.data.values ?? [];
  const day = (dt: string) => {
    const date = dateOf(dt);
    let entry = days.get(date);
    if (!entry) {
      entry = { date, level: null, discharge: null };
      days.set(date, entry);
    }
    return entry;
  };
  const higher = (current: number | null, value: unknown) =>
    typeof value === "number" && (current === null || value > current)
      ? value
      : current;
  for (const [dt, value] of values(series.level)) {
    const entry = day(dt);
    entry.level = higher(entry.level, value);
  }
  for (const [dt, value] of values(series.discharge)) {
    const entry = day(dt);
    entry.discharge = higher(entry.discharge, value);
  }
  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
}
