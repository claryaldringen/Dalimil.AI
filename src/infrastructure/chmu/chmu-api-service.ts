import type {
  ChmuService,
  MeteoStation,
  HydroStation,
  WeatherObservation,
  HydroObservation,
} from "@/domain/services/chmu-service";

const BASE_URL = "https://opendata.chmi.cz";
const TIMEOUT_MS = 15_000;
/** A station's historical weather file is large: up to ~46 MB (Lány). */
const HISTORICAL_TIMEOUT_MS = 120_000;
/**
 * Station-years of historical weather kept in memory, reduced to the
 * readings used (~250 KB each).
 */
const STATION_YEARS_KEPT = 16;
/** Water stations' years kept in memory (~32 KB a file). */
const HYDRO_YEARS_KEPT = 16;

/**
 * The weather the chronicle uses: the daily mean temperature, its maximum
 * and minimum, precipitation, snow cover and the strongest gust.
 */
const USED_ELEMENTS = new Set(["T", "TMA", "TMI", "SRA", "SNO", "Fmax"]);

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
  /** Station files being downloaded, shared by the reads waiting for them. */
  private historicalDownloads = new Map<
    string,
    Promise<Map<number, ByMonth<WeatherObservation>>>
  >();
  /** A water station's year by month: ČHMÚ serves the whole year at once. */
  private hydroYears = new RecentlyUsed<ByMonth<HydroObservation>>(
    HYDRO_YEARS_KEPT,
  );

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
      download = this.fetchJson<ChmuResponse>(url, HISTORICAL_TIMEOUT_MS).then(
        (data) => weatherByYear(usedReadings(data)),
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

  async fetchDailyHydro(
    stationId: string,
    year: number,
    month: number,
  ): Promise<HydroObservation[]> {
    const key = `${stationId} ${year}`;
    let byMonth = this.hydroYears.get(key);
    if (!byMonth) {
      // The station's year in one file: daily level and discharge.
      const url = `${BASE_URL}/hydrology/historical/data/daily/H_${stationId}_DQ_${year}.json`;
      let hydro: ChmuHydroHistorical;
      try {
        hydro = await this.fetchJson<ChmuHydroHistorical>(url);
      } catch (err) {
        throw downloadError(
          err,
          `Hydro data not available for station ${stationId}, ${year}`,
        );
      }
      byMonth = hydroByMonth(hydro);
      this.hydroYears.set(key, byMonth);
    }
    return byMonth.get(`${year}-${String(month).padStart(2, "0")}`) ?? [];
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

function weatherByMonth(
  readings: Iterable<WeatherObservation>,
): ByMonth<WeatherObservation> {
  const byMonth: ByMonth<WeatherObservation> = new Map();
  for (const reading of readings) addToMonth(byMonth, reading.date, reading);
  return byMonth;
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

/** A water station's days by month, with their level and discharge. */
function hydroByMonth(hydro: ChmuHydroHistorical): ByMonth<HydroObservation> {
  const days = new Map<string, HydroObservation>();
  const series = (id: string) =>
    hydro.tsList.find((ts) => ts.tsConID === id)?.tsData.data.values ?? [];
  const day = (dt: string) => {
    const date = dt.slice(0, 10);
    let entry = days.get(date);
    if (!entry) {
      entry = { date, level: null, discharge: null };
      days.set(date, entry);
    }
    return entry;
  };
  for (const [dt, value] of series("HD")) day(dt).level = value;
  for (const [dt, value] of series("QD")) day(dt).discharge = value;

  const byMonth: ByMonth<HydroObservation> = new Map();
  const sorted = [...days.values()].sort((a, b) =>
    a.date.localeCompare(b.date),
  );
  for (const entry of sorted) addToMonth(byMonth, entry.date, entry);
  return byMonth;
}
