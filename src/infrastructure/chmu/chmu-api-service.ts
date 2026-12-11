import type {
  ChmuService,
  MeteoStation,
  HydroStation,
  WeatherObservation,
  HydroObservation,
} from "@/domain/services/chmu-service";

const BASE_URL = "https://opendata.chmi.cz";
const TIMEOUT_MS = 15_000;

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

/** Historical weather files kept in memory. */
const HISTORICAL_FILES_KEPT = 2;

export class ChmuApiServiceImpl implements ChmuService {
  private meteoStationsCache: MeteoStation[] | null = null;
  private hydroStationsCache: HydroStation[] | null = null;
  /**
   * Historical weather files per station (~10–15 MB each), only the
   * HISTORICAL_FILES_KEPT most recently used: a year's weather reads one
   * station (two with a nearby climate station) month by month.
   */
  private historicalWeatherCache = new Map<string, ChmuResponse>();

  private cachedHistoricalWeather(stationId: string): ChmuResponse | undefined {
    const data = this.historicalWeatherCache.get(stationId);
    if (data) {
      // Most recently used last.
      this.historicalWeatherCache.delete(stationId);
      this.historicalWeatherCache.set(stationId, data);
    }
    return data;
  }

  private cacheHistoricalWeather(stationId: string, data: ChmuResponse): void {
    this.historicalWeatherCache.delete(stationId);
    this.historicalWeatherCache.set(stationId, data);
    while (this.historicalWeatherCache.size > HISTORICAL_FILES_KEPT) {
      const oldest = this.historicalWeatherCache.keys().next().value;
      if (oldest === undefined) break;
      this.historicalWeatherCache.delete(oldest);
    }
  }

  private async fetchJson<T>(url: string): Promise<T> {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "User-Agent": "DalimilAI/1.0 (obecni-kronika)" },
    });
    if (!res.ok) {
      throw new Error(`CHMU API error: ${res.status} for ${url}`);
    }
    return res.json() as Promise<T>;
  }

  private async fetchText(url: string): Promise<string> {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "User-Agent": "DalimilAI/1.0 (obecni-kronika)" },
    });
    if (!res.ok) {
      throw new Error(`CHMU API error: ${res.status} for ${url}`);
    }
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

  private parseWeatherRows(
    data: ChmuResponse,
    yearMonthPrefix: string,
  ): WeatherObservation[] {
    // header: STATION,ELEMENT,VTYPE,DT,VAL,FLAG,QUALITY
    const observations: WeatherObservation[] = [];
    for (const row of data.data.data.values) {
      const dt = row[3] as string;
      const dateStr = dt.slice(0, 10); // "2025-01-15"
      if (!dateStr.startsWith(yearMonthPrefix)) continue;
      // The temperature comes as the daily mean ("AVG") and as readings at
      // fixed hours; a day's temperature is its mean.
      if (row[1] === "T" && row[2] !== "AVG") continue;
      observations.push({
        date: dateStr,
        element: row[1] as string,
        value: row[4] as number,
        quality: row[6] as number,
      });
    }
    return observations;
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

    try {
      const data = await this.fetchJson<ChmuResponse>(recentUrl);
      return this.parseWeatherRows(data, prefix);
    } catch {
      // Recent not available — fall through to historical
    }

    // Fallback: historical endpoint (single large file per station, all years)
    const historicalUrl = `${BASE_URL}/meteorology/climate/historical/data/daily/dly-${stationId}.json`;

    let historicalData = this.cachedHistoricalWeather(stationId);
    if (!historicalData) {
      try {
        // Large file (~10-15 MB), use longer timeout
        const res = await fetch(historicalUrl, {
          signal: AbortSignal.timeout(60_000),
          headers: { "User-Agent": "DalimilAI/1.0 (obecni-kronika)" },
        });
        if (!res.ok) {
          throw new Error(`CHMU historical API error: ${res.status}`);
        }
        historicalData = (await res.json()) as ChmuResponse;
        this.cacheHistoricalWeather(stationId, historicalData);
      } catch (err) {
        throw new Error(
          `Weather data not available for station ${stationId}, ${year}-${mm}: ${err instanceof Error ? err.message : err}`,
        );
      }
    }

    return this.parseWeatherRows(historicalData, prefix);
  }

  async fetchDailyHydro(
    stationId: string,
    year: number,
    month: number,
  ): Promise<HydroObservation[]> {
    // Try historical daily first (has full-year files)
    const historicalUrl = `${BASE_URL}/hydrology/historical/data/daily/H_${stationId}_DQ_${year}.json`;

    let hydro: ChmuHydroHistorical;
    try {
      hydro = await this.fetchJson<ChmuHydroHistorical>(historicalUrl);
    } catch {
      throw new Error(
        `Hydro data not available for station ${stationId}, ${year}`,
      );
    }

    const levelTs = hydro.tsList.find((ts) => ts.tsConID === "HD");
    const dischargeTs = hydro.tsList.find((ts) => ts.tsConID === "QD");

    // Build map of date -> { level, discharge }
    const mm = String(month).padStart(2, "0");
    const prefix = `${year}-${mm}`;
    const dayMap = new Map<
      string,
      { level: number | null; discharge: number | null }
    >();

    if (levelTs) {
      for (const [dt, val] of levelTs.tsData.data.values) {
        const dateStr = dt.slice(0, 10);
        if (!dateStr.startsWith(prefix)) continue;
        const entry = dayMap.get(dateStr) ?? { level: null, discharge: null };
        entry.level = val;
        dayMap.set(dateStr, entry);
      }
    }

    if (dischargeTs) {
      for (const [dt, val] of dischargeTs.tsData.data.values) {
        const dateStr = dt.slice(0, 10);
        if (!dateStr.startsWith(prefix)) continue;
        const entry = dayMap.get(dateStr) ?? { level: null, discharge: null };
        entry.discharge = val;
        dayMap.set(dateStr, entry);
      }
    }

    return Array.from(dayMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, data]) => ({ date, ...data }));
  }
}
