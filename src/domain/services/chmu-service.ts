export interface MeteoStation {
  id: string; // e.g. "0-20000-0-11406"
  code: string; // e.g. "L3CHEB01"
  name: string; // e.g. "Cheb"
  lon: number;
  lat: number;
  elevation: number;
  beginDate: string; // ISO date
}

export interface HydroStation {
  id: string; // e.g. "0-203-1-001000"
  code: string; // e.g. "001000"
  name: string; // e.g. "Spindleruv Mlyn"
  streamName: string; // e.g. "Labe"
  lon: number;
  lat: number;
  spa1h: number | null; // flood warning level 1 (cm)
  spa2h: number | null;
  spa3h: number | null;
}

export interface WeatherObservation {
  date: string; // ISO date, e.g. "2025-01-15"
  element: string; // e.g. "T", "TMA", "TMI", "SRA", "SNO", "Fmax"
  value: number;
  quality: number;
}

/** A period a station measured something in. */
export interface MeasuredPeriod {
  from: string; // ISO date-time
  to: string | null; // ISO date-time; null while it still measures it
}

/** A month of a station's past: its mean temperature or its precipitation. */
export interface MonthlyClimate {
  element: "T" | "SRA";
  year: number;
  month: number; // 1–12
  /** °C (the month's mean) or mm (the month's sum). */
  value: number;
}

export interface HydroObservation {
  date: string; // ISO date
  level: number | null; // cm
  discharge: number | null; // m3/s
}

/**
 * A water station's year, day by day: the day's highest hourly level and
 * discharge when ČHMÚ published the year's hourly readings ("hourly"), its
 * daily means when it published only those ("daily").
 */
export interface HydroYear {
  readings: "hourly" | "daily";
  days: HydroObservation[];
}

export interface ChmuService {
  fetchMeteoStations(): Promise<MeteoStation[]>;
  fetchHydroStations(): Promise<HydroStation[]>;
  findMeteoStations(query: string): Promise<MeteoStation[]>;
  findHydroStations(
    query: string,
    waterBodies?: string[],
  ): Promise<HydroStation[]>;
  findNearestMeteoStation(
    lat: number,
    lon: number,
  ): Promise<MeteoStation | null>;
  findNearestHydroStations(
    lat: number,
    lon: number,
    waterBodies: string[],
  ): Promise<HydroStation[]>;
  fetchDailyWeather(
    stationId: string,
    year: number,
    month: number,
  ): Promise<WeatherObservation[]>;
  /**
   * When each station (by id) measured the daily mean temperature, from
   * ČHMÚ's station metadata. Fails with status 404 when ČHMÚ has none.
   */
  fetchTemperaturePeriods(): Promise<ReadonlyMap<string, MeasuredPeriod[]>>;
  /**
   * The station's months as ČHMÚ publishes them for all its years: the mean
   * temperature and the sum of precipitation. Nothing for a station ČHMÚ
   * has no monthly file of.
   */
  fetchMonthlyClimate(stationId: string): Promise<MonthlyClimate[]>;
  /** Fails with status 404 when ČHMÚ has nothing of the station's year. */
  fetchHydroYear(stationId: string, year: number): Promise<HydroYear>;
}
