import type {
  ChmuService,
  MeteoStation,
  HydroStation,
  WeatherObservation,
  HydroObservation,
} from "@/domain/services/chmu-service";

const BASE_URL = "https://opendata.chmi.cz";
const TIMEOUT_MS = 15_000;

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

  async fetchMeteoStations(): Promise<MeteoStation[]> {
    if (this.meteoStationsCache) return this.meteoStationsCache;

    // Find latest metadata file — use yesterday's date as today's may not exist yet
    const d = new Date();
    d.setDate(d.getDate() - 1);
    const dateStr = d.toISOString().slice(0, 10).replace(/-/g, "");
    const url = `${BASE_URL}/meteorology/climate/recent/metadata/meta1-${dateStr}.json`;

    const data = await this.fetchJson<ChmuResponse>(url);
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

  async fetchDailyWeather(
    stationId: string,
    year: number,
    month: number,
  ): Promise<WeatherObservation[]> {
    const mm = String(month).padStart(2, "0");
    const ym = `${year}${mm}`;

    // Try recent data first, then historical
    const recentUrl = `${BASE_URL}/meteorology/climate/recent/data/daily/${mm}/dly-${stationId}-${ym}.json`;

    let data: ChmuResponse;
    try {
      data = await this.fetchJson<ChmuResponse>(recentUrl);
    } catch {
      // Fallback: try historical — files per year exist under historical/
      // For historical we'd need CSV parsing which is more complex.
      // For now, throw — historical support can be added later.
      throw new Error(
        `Weather data not available for station ${stationId}, ${year}-${mm}`,
      );
    }

    // header: STATION,ELEMENT,VTYPE,DT,VAL,FLAG,QUALITY
    const observations: WeatherObservation[] = [];
    for (const row of data.data.data.values) {
      const dt = row[3] as string;
      const dateStr = dt.slice(0, 10); // "2025-01-01"
      observations.push({
        date: dateStr,
        element: row[1] as string,
        value: row[4] as number,
        quality: row[6] as number,
      });
    }

    return observations;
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
