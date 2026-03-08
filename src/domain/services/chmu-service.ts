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

export interface HydroObservation {
  date: string; // ISO date
  level: number | null; // cm
  discharge: number | null; // m3/s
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
  fetchDailyHydro(
    stationId: string,
    year: number,
    month: number,
  ): Promise<HydroObservation[]>;
}
