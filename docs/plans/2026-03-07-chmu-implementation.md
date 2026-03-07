# ČHMÚ Weather & Water Level Integration — Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Integrate ČHMÚ open data to provide monthly weather summaries and water level data as KnowledgeItems for chronicle generation.

**Architecture:** Shared `ChmuApiService` (HTTP client + parsing) in infrastructure layer, two thin `SourceAdapter` registrations, two use cases (`fetch-weather`, `fetch-hydro`), station auto-discovery, cron + on-demand triggers, and UI in municipality settings.

**Tech Stack:** Next.js 16, TypeScript, Drizzle ORM, opendata.chmi.cz (free, no auth), Vitest for tests.

**Design doc:** `docs/plans/2026-03-07-chmu-weather-hydro-design.md`

---

## Task 1: Domain Layer — ChmuService Interface + Types

**Files:**

- Create: `src/domain/services/chmu-service.ts`

**Step 1: Create the domain service interface with types**

```typescript
// src/domain/services/chmu-service.ts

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
  name: string; // e.g. "Špindlerův Mlýn"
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
  discharge: number | null; // m³/s
}

export interface ChmuService {
  fetchMeteoStations(): Promise<MeteoStation[]>;
  fetchHydroStations(): Promise<HydroStation[]>;
  findMeteoStations(query: string): Promise<MeteoStation[]>;
  findHydroStations(
    query: string,
    waterBodies?: string[],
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
```

**Step 2: Commit**

```bash
git add src/domain/services/chmu-service.ts
git commit -m "feat: add ChmuService domain interface with weather and hydro types"
```

---

## Task 2: Infrastructure — ChmuApiService Implementation

**Files:**

- Create: `src/infrastructure/chmu/chmu-api-service.ts`

This is the core service. It fetches from `opendata.chmi.cz`, parses the ČHMÚ JSON format, caches station metadata.

**Step 1: Write failing test**

Create `src/infrastructure/chmu/chmu-api-service.test.ts`:

```typescript
import { describe, it, expect, vi, beforeEach } from "vitest";
import { ChmuApiServiceImpl } from "./chmu-api-service";

// Mock global fetch
const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

describe("ChmuApiServiceImpl", () => {
  let service: ChmuApiServiceImpl;

  beforeEach(() => {
    service = new ChmuApiServiceImpl();
    mockFetch.mockReset();
  });

  describe("parseMeteoStations", () => {
    it("parses ČHMÚ meteo station metadata format", async () => {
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

  describe("parseHydroStations", () => {
    it("parses ČHMÚ hydro station metadata format", async () => {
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
                  "Špindlerův Mlýn",
                  "Labe",
                  50.7231692,
                  15.5980379,
                  "H",
                  "vodní stav",
                  "CM",
                  88,
                  165,
                  200,
                  220,
                  297,
                  "průtok",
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
        name: "Špindlerův Mlýn",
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
    it("parses ČHMÚ daily weather observations", async () => {
      // First call: station metadata (for cache)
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
  });

  describe("parseDailyHydro", () => {
    it("parses ČHMÚ daily hydro observations", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          objID: "0-203-1-001000",
          tsList: [
            {
              tsConID: "HD",
              unit: "CM",
              tsData: {
                type: "DataCollection",
                data: {
                  header: "DT,VAL",
                  values: [
                    ["2025-01-01T00:00:00Z", 114],
                    ["2025-01-02T00:00:00Z", 112],
                  ],
                },
              },
            },
            {
              tsConID: "QD",
              unit: "M3_S",
              tsData: {
                type: "DataCollection",
                data: {
                  header: "DT,VAL",
                  values: [
                    ["2025-01-01T00:00:00Z", 1.58],
                    ["2025-01-02T00:00:00Z", 1.42],
                  ],
                },
              },
            },
          ],
        }),
      });

      const obs = await service.fetchDailyHydro("0-203-1-001000", 2025, 1);
      expect(obs).toHaveLength(2);
      expect(obs[0]).toEqual({
        date: "2025-01-01",
        level: 114,
        discharge: 1.58,
      });
      expect(obs[1]).toEqual({
        date: "2025-01-02",
        level: 112,
        discharge: 1.42,
      });
    });
  });

  describe("findMeteoStations", () => {
    it("matches station name by query substring", async () => {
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
                  "Praha-Ruzyně",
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
                  "Špindlerův Mlýn",
                  "Labe",
                  50.72,
                  15.6,
                  "H",
                  "vodní stav",
                  "CM",
                  88,
                  165,
                  200,
                  220,
                  297,
                  "průtok",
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
                  "Brandýs nad Labem",
                  "Labe",
                  50.19,
                  14.67,
                  "H",
                  "vodní stav",
                  "CM",
                  100,
                  200,
                  300,
                  400,
                  500,
                  "průtok",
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
                  "Plzeň",
                  "Berounka",
                  49.75,
                  13.38,
                  "H",
                  "vodní stav",
                  "CM",
                  100,
                  200,
                  300,
                  400,
                  500,
                  "průtok",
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
```

**Step 2: Run tests — verify they fail**

```bash
yarn test src/infrastructure/chmu/chmu-api-service.test.ts
```

Expected: FAIL — module not found.

**Step 3: Implement ChmuApiServiceImpl**

Create `src/infrastructure/chmu/chmu-api-service.ts`:

```typescript
import type {
  ChmuService,
  MeteoStation,
  HydroStation,
  WeatherObservation,
  HydroObservation,
} from "@/domain/services/chmu-service";

const BASE_URL = "https://opendata.chmi.cz";
const TIMEOUT_MS = 15_000;

// ČHMÚ JSON wrapper structure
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
      throw new Error(`ČHMÚ API error: ${res.status} for ${url}`);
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

    // Build map of date → { level, discharge }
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
```

**Step 4: Run tests — verify they pass**

```bash
yarn test src/infrastructure/chmu/chmu-api-service.test.ts
```

Expected: All pass.

**Step 5: Commit**

```bash
git add src/infrastructure/chmu/
git commit -m "feat: implement ChmuApiService for ČHMÚ open data parsing"
```

---

## Task 3: Adapter Registrations

**Files:**

- Create: `src/infrastructure/adapters/chmu-weather-adapter.ts`
- Create: `src/infrastructure/adapters/chmu-hydro-adapter.ts`

**Step 1: Create both adapters**

```typescript
// src/infrastructure/adapters/chmu-weather-adapter.ts
import type { SourceAdapter } from "@/domain/services/source-adapter";
import type { KnowledgeItem } from "@/domain/entities";

export class ChmuWeatherAdapter implements SourceAdapter {
  readonly id = "chmu_weather";
  readonly name = "ČHMÚ počasí";
  readonly description =
    "Měsíční shrnutí počasí z dat Českého hydrometeorologického ústavu";
  readonly supportsScheduled = true;
  readonly supportsOnDemand = true;
  readonly requiresConfig = true;

  async fetch(
    _municipalityId: string,
    _config: Record<string, unknown>,
    _since?: Date,
  ): Promise<Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">[]> {
    // Weather fetching is orchestrated by fetch-weather use case.
    return [];
  }

  async validate(config: Record<string, unknown>): Promise<boolean> {
    return typeof config.stationId === "string" && config.stationId.length > 0;
  }
}
```

```typescript
// src/infrastructure/adapters/chmu-hydro-adapter.ts
import type { SourceAdapter } from "@/domain/services/source-adapter";
import type { KnowledgeItem } from "@/domain/entities";

export class ChmuHydroAdapter implements SourceAdapter {
  readonly id = "chmu_hydro";
  readonly name = "ČHMÚ vodní stavy";
  readonly description =
    "Měsíční shrnutí vodních stavů z dat Českého hydrometeorologického ústavu";
  readonly supportsScheduled = true;
  readonly supportsOnDemand = true;
  readonly requiresConfig = true;

  async fetch(
    _municipalityId: string,
    _config: Record<string, unknown>,
    _since?: Date,
  ): Promise<Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">[]> {
    // Hydro fetching is orchestrated by fetch-hydro use case.
    return [];
  }

  async validate(config: Record<string, unknown>): Promise<boolean> {
    const stations = config.stations;
    return Array.isArray(stations) && stations.length > 0;
  }
}
```

**Step 2: Commit**

```bash
git add src/infrastructure/adapters/chmu-weather-adapter.ts src/infrastructure/adapters/chmu-hydro-adapter.ts
git commit -m "feat: add ČHMÚ weather and hydro source adapter registrations"
```

---

## Task 4: DI Container — Register ChmuService

**Files:**

- Modify: `src/container/index.ts`

**Step 1: Add ChmuApiServiceImpl to the container**

Add to imports:

```typescript
import type { ChmuService } from "@/domain/services/chmu-service";
import { ChmuApiServiceImpl } from "@/infrastructure/chmu/chmu-api-service";
```

Add to `Container` interface:

```typescript
chmuService: ChmuService;
```

Add to container instantiation:

```typescript
chmuService: new ChmuApiServiceImpl(),
```

**Step 2: Verify build**

```bash
npx tsc --noEmit
```

**Step 3: Commit**

```bash
git add src/container/index.ts
git commit -m "feat: register ChmuApiService in DI container"
```

---

## Task 5: Use Case — fetch-weather

**Files:**

- Create: `src/application/use-cases/fetch-weather.ts`

**Step 1: Write the use case**

```typescript
import { createHash } from "crypto";
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import type { MunicipalitySourceRepository } from "@/domain/repositories/municipality-source-repository";
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type { UserRepository } from "@/domain/repositories/user-repository";
import type { ChmuService } from "@/domain/services/chmu-service";
import type { KnowledgeItem } from "@/domain/entities";

interface FetchWeatherDeps {
  municipalityRepository: MunicipalityRepository;
  municipalitySourceRepository: MunicipalitySourceRepository;
  knowledgeItemRepository: KnowledgeItemRepository;
  userRepository: UserRepository;
  chmuService: ChmuService;
}

const MONTH_NAMES = [
  "leden",
  "únor",
  "březen",
  "duben",
  "květen",
  "červen",
  "červenec",
  "srpen",
  "září",
  "říjen",
  "listopad",
  "prosinec",
];

function computeWeatherHash(
  stationId: string,
  year: number,
  month: number,
): string {
  return createHash("sha256")
    .update(
      `chmu_weather:${stationId}:${year}-${String(month).padStart(2, "0")}`,
    )
    .digest("hex");
}

export interface FetchWeatherResult {
  created: number;
  skipped: number;
}

export async function fetchWeather(
  deps: FetchWeatherDeps,
  municipalityId: string,
  year: number,
  months?: number[], // defaults to all 12
): Promise<FetchWeatherResult> {
  const municipality =
    await deps.municipalityRepository.findById(municipalityId);
  if (!municipality) throw new Error("Municipality not found");

  // Get weather source config
  const source =
    await deps.municipalitySourceRepository.findByMunicipalityAndAdapter(
      municipalityId,
      "chmu_weather",
    );
  if (!source) throw new Error("ČHMÚ weather source not configured");

  const config = source.config as { stationId: string; stationName: string };
  if (!config.stationId) throw new Error("No weather station configured");

  // Find a user to attribute items to
  const users = await deps.userRepository.findByMunicipality(municipalityId);
  const createdBy = users[0]?.id;
  if (!createdBy) throw new Error("No user found to attribute items to");

  const monthsToFetch = months ?? Array.from({ length: 12 }, (_, i) => i + 1);
  let created = 0;
  let skipped = 0;

  for (const month of monthsToFetch) {
    const hash = computeWeatherHash(config.stationId, year, month);

    // Check for existing
    const existing = await deps.knowledgeItemRepository.findByContentHash(
      municipalityId,
      hash,
    );
    if (existing) {
      skipped++;
      continue;
    }

    let observations;
    try {
      observations = await deps.chmuService.fetchDailyWeather(
        config.stationId,
        year,
        month,
      );
    } catch {
      continue; // Skip months with no data
    }

    if (observations.length === 0) continue;

    // Compute monthly summary
    const temps = observations.filter((o) => o.element === "T");
    const maxTemps = observations.filter((o) => o.element === "TMA");
    const minTemps = observations.filter((o) => o.element === "TMI");
    const precip = observations.filter((o) => o.element === "SRA");
    const snow = observations.filter((o) => o.element === "SNO");
    const windGusts = observations.filter((o) => o.element === "Fmax");

    const avg = (arr: number[]) =>
      arr.length
        ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 10) / 10
        : null;
    const max = (arr: { value: number; date: string }[]) =>
      arr.length ? arr.reduce((a, b) => (b.value > a.value ? b : a)) : null;
    const min = (arr: { value: number; date: string }[]) =>
      arr.length ? arr.reduce((a, b) => (b.value < a.value ? b : a)) : null;

    const avgTemp = avg(temps.map((o) => o.value));
    const maxTempEntry = max(
      maxTemps.map((o) => ({ value: o.value, date: o.date })),
    );
    const minTempEntry = min(
      minTemps.map((o) => ({ value: o.value, date: o.date })),
    );
    const totalPrecip = precip.length
      ? Math.round(precip.reduce((s, o) => s + o.value, 0) * 10) / 10
      : null;
    const maxSnow = snow.length ? Math.max(...snow.map((o) => o.value)) : null;
    const maxGust = max(
      windGusts.map((o) => ({ value: o.value, date: o.date })),
    );

    // Build content text
    const parts: string[] = [];
    if (avgTemp !== null) {
      let tempText = `Průměrná teplota ${avgTemp}°C`;
      if (minTempEntry)
        tempText += ` (min ${minTempEntry.value}°C dne ${formatCzDate(minTempEntry.date)})`;
      if (maxTempEntry)
        tempText += `, max ${maxTempEntry.value}°C dne ${formatCzDate(maxTempEntry.date)}`;
      parts.push(tempText + ".");
    }
    if (totalPrecip !== null) parts.push(`Celkové srážky ${totalPrecip} mm.`);
    if (maxSnow !== null && maxSnow > 0)
      parts.push(`Sněhová pokrývka max ${maxSnow} cm.`);
    if (maxGust) parts.push(`Maximální náraz větru ${maxGust.value} m/s.`);

    const mm = String(month).padStart(2, "0");
    const lastDay = new Date(year, month, 0).getDate();

    const item: Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt"> = {
      municipalityId,
      title: `Počasí ${MONTH_NAMES[month - 1]} ${year} — ${municipality.name}`,
      content: parts.join(" ") || null,
      type: "weather",
      category: "pocasi",
      sourceType: "api",
      sourceId: source.id,
      sourceUrl: `https://opendata.chmi.cz/meteorology/climate/`,
      contentHash: hash,
      date: new Date(`${year}-${mm}-01`),
      dateEnd: new Date(`${year}-${mm}-${lastDay}`),
      confidence: 0.95,
      verified: false,
      relevance: 0.8,
      tags: ["pocasi", MONTH_NAMES[month - 1], String(year)],
      metadata: {
        stationId: config.stationId,
        stationName: config.stationName,
        ...(avgTemp !== null && { avgTemp }),
        ...(minTempEntry && {
          minTemp: minTempEntry.value,
          minTempDate: minTempEntry.date,
        }),
        ...(maxTempEntry && {
          maxTemp: maxTempEntry.value,
          maxTempDate: maxTempEntry.date,
        }),
        ...(totalPrecip !== null && { totalPrecipitation: totalPrecip }),
        ...(maxSnow !== null && { maxSnowDepth: maxSnow }),
        ...(maxGust && { maxWindGust: maxGust.value }),
      },
      createdBy,
    };

    await deps.knowledgeItemRepository.create(item);
    created++;
  }

  // Update lastFetchAt
  await deps.municipalitySourceRepository.update(source.id, {
    lastFetchAt: new Date(),
    lastError: null,
  });

  return { created, skipped };
}

function formatCzDate(isoDate: string): string {
  const d = new Date(isoDate);
  return `${d.getDate()}.${d.getMonth() + 1}.`;
}
```

**Step 2: Commit**

```bash
git add src/application/use-cases/fetch-weather.ts
git commit -m "feat: add fetch-weather use case with monthly summary generation"
```

---

## Task 6: Use Case — fetch-hydro

**Files:**

- Create: `src/application/use-cases/fetch-hydro.ts`

**Step 1: Write the use case**

```typescript
import { createHash } from "crypto";
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import type { MunicipalitySourceRepository } from "@/domain/repositories/municipality-source-repository";
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type { UserRepository } from "@/domain/repositories/user-repository";
import type { ChmuService, HydroStation } from "@/domain/services/chmu-service";
import type { KnowledgeItem } from "@/domain/entities";

interface FetchHydroDeps {
  municipalityRepository: MunicipalityRepository;
  municipalitySourceRepository: MunicipalitySourceRepository;
  knowledgeItemRepository: KnowledgeItemRepository;
  userRepository: UserRepository;
  chmuService: ChmuService;
}

interface HydroStationConfig {
  stationId: string;
  stationName: string;
  streamName: string;
}

const MONTH_NAMES = [
  "leden",
  "únor",
  "březen",
  "duben",
  "květen",
  "červen",
  "červenec",
  "srpen",
  "září",
  "říjen",
  "listopad",
  "prosinec",
];

function computeHydroHash(
  stationId: string,
  year: number,
  month: number,
): string {
  return createHash("sha256")
    .update(`chmu_hydro:${stationId}:${year}-${String(month).padStart(2, "0")}`)
    .digest("hex");
}

export interface FetchHydroResult {
  created: number;
  skipped: number;
}

export async function fetchHydro(
  deps: FetchHydroDeps,
  municipalityId: string,
  year: number,
  months?: number[],
): Promise<FetchHydroResult> {
  const municipality =
    await deps.municipalityRepository.findById(municipalityId);
  if (!municipality) throw new Error("Municipality not found");

  const source =
    await deps.municipalitySourceRepository.findByMunicipalityAndAdapter(
      municipalityId,
      "chmu_hydro",
    );
  if (!source) throw new Error("ČHMÚ hydro source not configured");

  const config = source.config as { stations: HydroStationConfig[] };
  if (!config.stations?.length) throw new Error("No hydro stations configured");

  const users = await deps.userRepository.findByMunicipality(municipalityId);
  const createdBy = users[0]?.id;
  if (!createdBy) throw new Error("No user found to attribute items to");

  // Fetch hydro station metadata for SPA thresholds
  let allHydroStations: HydroStation[] = [];
  try {
    allHydroStations = await deps.chmuService.fetchHydroStations();
  } catch {
    // Continue without thresholds
  }

  const monthsToFetch = months ?? Array.from({ length: 12 }, (_, i) => i + 1);
  let created = 0;
  let skipped = 0;

  for (const stationCfg of config.stations) {
    const stationMeta = allHydroStations.find(
      (s) => s.id === stationCfg.stationId,
    );

    for (const month of monthsToFetch) {
      const hash = computeHydroHash(stationCfg.stationId, year, month);

      const existing = await deps.knowledgeItemRepository.findByContentHash(
        municipalityId,
        hash,
      );
      if (existing) {
        skipped++;
        continue;
      }

      let observations;
      try {
        observations = await deps.chmuService.fetchDailyHydro(
          stationCfg.stationId,
          year,
          month,
        );
      } catch {
        continue;
      }

      if (observations.length === 0) continue;

      const levels = observations
        .filter((o) => o.level !== null)
        .map((o) => ({ value: o.level!, date: o.date }));
      const discharges = observations
        .filter((o) => o.discharge !== null)
        .map((o) => ({ value: o.discharge!, date: o.date }));

      const avgLevel = levels.length
        ? Math.round(levels.reduce((s, o) => s + o.value, 0) / levels.length)
        : null;
      const maxLevelEntry = levels.length
        ? levels.reduce((a, b) => (b.value > a.value ? b : a))
        : null;
      const minLevelEntry = levels.length
        ? levels.reduce((a, b) => (b.value < a.value ? b : a))
        : null;
      const avgDischarge = discharges.length
        ? Math.round(
            (discharges.reduce((s, o) => s + o.value, 0) / discharges.length) *
              100,
          ) / 100
        : null;
      const maxDischargeEntry = discharges.length
        ? discharges.reduce((a, b) => (b.value > a.value ? b : a))
        : null;

      // Detect flood warnings
      const floodWarnings: { date: string; level: number }[] = [];
      if (stationMeta) {
        for (const obs of levels) {
          if (stationMeta.spa3h && obs.value >= stationMeta.spa3h) {
            floodWarnings.push({ date: obs.date, level: 3 });
          } else if (stationMeta.spa2h && obs.value >= stationMeta.spa2h) {
            floodWarnings.push({ date: obs.date, level: 2 });
          } else if (stationMeta.spa1h && obs.value >= stationMeta.spa1h) {
            floodWarnings.push({ date: obs.date, level: 1 });
          }
        }
      }

      // Build content
      const parts: string[] = [];
      if (avgLevel !== null) parts.push(`Průměrná hladina ${avgLevel} cm`);
      if (avgDischarge !== null) parts.push(`průtok ${avgDischarge} m³/s`);
      if (maxLevelEntry) {
        let maxText = `Maximum ${maxLevelEntry.value} cm dne ${formatCzDate(maxLevelEntry.date)}`;
        const maxWarning = floodWarnings.find(
          (w) => w.date === maxLevelEntry.date,
        );
        if (maxWarning) maxText += ` (${maxWarning.level}. SPA)`;
        parts.push(maxText);
      }
      if (minLevelEntry) {
        parts.push(
          `Minimum ${minLevelEntry.value} cm dne ${formatCzDate(minLevelEntry.date)}`,
        );
      }

      const mm = String(month).padStart(2, "0");
      const lastDay = new Date(year, month, 0).getDate();

      const item: Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt"> = {
        municipalityId,
        title: `Vodní stav ${stationCfg.streamName} u ${stationCfg.stationName} — ${MONTH_NAMES[month - 1]} ${year}`,
        content: parts.join(". ") + "." || null,
        type: "weather",
        category: "vodni_stavy",
        sourceType: "api",
        sourceId: source.id,
        sourceUrl: `https://opendata.chmi.cz/hydrology/`,
        contentHash: hash,
        date: new Date(`${year}-${mm}-01`),
        dateEnd: new Date(`${year}-${mm}-${lastDay}`),
        confidence: 0.95,
        verified: false,
        relevance: 0.8,
        tags: [
          "vodni_stavy",
          MONTH_NAMES[month - 1],
          String(year),
          stationCfg.streamName.toLowerCase(),
        ],
        metadata: {
          stationId: stationCfg.stationId,
          stationName: stationCfg.stationName,
          streamName: stationCfg.streamName,
          ...(avgLevel !== null && { avgLevel }),
          ...(minLevelEntry && {
            minLevel: minLevelEntry.value,
            minLevelDate: minLevelEntry.date,
          }),
          ...(maxLevelEntry && {
            maxLevel: maxLevelEntry.value,
            maxLevelDate: maxLevelEntry.date,
          }),
          ...(avgDischarge !== null && { avgDischarge }),
          ...(maxDischargeEntry && { maxDischarge: maxDischargeEntry.value }),
          ...(floodWarnings.length > 0 && { floodWarnings }),
        },
        createdBy,
      };

      await deps.knowledgeItemRepository.create(item);
      created++;
    }
  }

  await deps.municipalitySourceRepository.update(source.id, {
    lastFetchAt: new Date(),
    lastError: null,
  });

  return { created, skipped };
}

function formatCzDate(isoDate: string): string {
  const d = new Date(isoDate);
  return `${d.getDate()}.${d.getMonth() + 1}.`;
}
```

**Step 2: Commit**

```bash
git add src/application/use-cases/fetch-hydro.ts
git commit -m "feat: add fetch-hydro use case with monthly water level summaries"
```

---

## Task 7: API Routes — On-Demand Fetch + Station Search

**Files:**

- Create: `src/app/api/weather/fetch/route.ts`
- Create: `src/app/api/hydro/fetch/route.ts`
- Create: `src/app/api/chmu/stations/route.ts`

**Step 1: Weather fetch route**

```typescript
// src/app/api/weather/fetch/route.ts
import { NextResponse, after } from "next/server";
import { z } from "zod";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { fetchWeather } from "@/application/use-cases/fetch-weather";

const fetchWeatherSchema = z.object({
  year: z.number().int().min(1900).max(2100),
  months: z.array(z.number().int().min(1).max(12)).optional(),
});

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!session.user.municipalityId) {
    return NextResponse.json(
      { error: "No municipality assigned" },
      { status: 403 },
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Neplatný formát požadavku" },
      { status: 400 },
    );
  }

  const parsed = fetchWeatherSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0].message },
      { status: 400 },
    );
  }

  const container = getContainer();
  const municipalityId = session.user.municipalityId;

  after(async () => {
    try {
      await fetchWeather(
        {
          municipalityRepository: container.municipalityRepository,
          municipalitySourceRepository: container.municipalitySourceRepository,
          knowledgeItemRepository: container.knowledgeItemRepository,
          userRepository: container.userRepository,
          chmuService: container.chmuService,
        },
        municipalityId,
        parsed.data.year,
        parsed.data.months,
      );
    } catch {
      // Background task — error logged by use case
    }
  });

  return NextResponse.json({ status: "started" });
}
```

**Step 2: Hydro fetch route**

```typescript
// src/app/api/hydro/fetch/route.ts
import { NextResponse, after } from "next/server";
import { z } from "zod";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { fetchHydro } from "@/application/use-cases/fetch-hydro";

const fetchHydroSchema = z.object({
  year: z.number().int().min(1900).max(2100),
  months: z.array(z.number().int().min(1).max(12)).optional(),
});

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!session.user.municipalityId) {
    return NextResponse.json(
      { error: "No municipality assigned" },
      { status: 403 },
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Neplatný formát požadavku" },
      { status: 400 },
    );
  }

  const parsed = fetchHydroSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0].message },
      { status: 400 },
    );
  }

  const container = getContainer();
  const municipalityId = session.user.municipalityId;

  after(async () => {
    try {
      await fetchHydro(
        {
          municipalityRepository: container.municipalityRepository,
          municipalitySourceRepository: container.municipalitySourceRepository,
          knowledgeItemRepository: container.knowledgeItemRepository,
          userRepository: container.userRepository,
          chmuService: container.chmuService,
        },
        municipalityId,
        parsed.data.year,
        parsed.data.months,
      );
    } catch {
      // Background task
    }
  });

  return NextResponse.json({ status: "started" });
}
```

**Step 3: Station search route**

```typescript
// src/app/api/chmu/stations/route.ts
import { NextResponse } from "next/server";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";

export async function GET(request: Request) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!session.user.municipalityId) {
    return NextResponse.json(
      { error: "No municipality assigned" },
      { status: 403 },
    );
  }

  const { searchParams } = new URL(request.url);
  const type = searchParams.get("type"); // "meteo" | "hydro"
  const query = searchParams.get("query") ?? "";

  const container = getContainer();

  if (type === "hydro") {
    // Also use municipality's waterBodies for matching
    const municipality = await container.municipalityRepository.findById(
      session.user.municipalityId,
    );
    const waterBodies =
      (
        municipality?.context as { waterBodies?: { name: string }[] } | null
      )?.waterBodies?.map((wb) => wb.name) ?? [];

    const stations = await container.chmuService.findHydroStations(
      query,
      waterBodies,
    );
    return NextResponse.json({ stations });
  }

  // Default: meteo
  const stations = await container.chmuService.findMeteoStations(query);
  return NextResponse.json({ stations });
}
```

**Step 4: Commit**

```bash
git add src/app/api/weather/ src/app/api/hydro/ src/app/api/chmu/
git commit -m "feat: add API routes for weather/hydro fetch and station search"
```

---

## Task 8: Cron Routes

**Files:**

- Create: `src/app/api/cron/weather/route.ts`
- Create: `src/app/api/cron/hydro/route.ts`

**Step 1: Weather cron**

```typescript
// src/app/api/cron/weather/route.ts
import { NextResponse, after } from "next/server";
import { getContainer } from "@/container";
import { fetchWeather } from "@/application/use-cases/fetch-weather";
import { env } from "@/lib/env";

export async function GET(request: Request) {
  const authHeader = request.headers.get("authorization");
  if (!env.CRON_SECRET || authHeader !== `Bearer ${env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const container = getContainer();

  // Find all municipalities with chmu_weather configured
  const sources = await container.municipalitySourceRepository.findAllEnabled();
  const weatherSources = sources.filter((s) => s.adapterId === "chmu_weather");

  // Fetch previous month
  const now = new Date();
  const prevMonth = now.getMonth() === 0 ? 12 : now.getMonth(); // 1-indexed
  const prevYear =
    now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();

  let started = 0;

  for (const source of weatherSources) {
    started++;
    const municipalityId = source.municipalityId;

    after(async () => {
      try {
        await fetchWeather(
          {
            municipalityRepository: container.municipalityRepository,
            municipalitySourceRepository:
              container.municipalitySourceRepository,
            knowledgeItemRepository: container.knowledgeItemRepository,
            userRepository: container.userRepository,
            chmuService: container.chmuService,
          },
          municipalityId,
          prevYear,
          [prevMonth],
        );
      } catch {
        // Log but continue
      }
    });
  }

  return NextResponse.json({ started, total: weatherSources.length });
}
```

**Step 2: Hydro cron (same pattern)**

```typescript
// src/app/api/cron/hydro/route.ts
import { NextResponse, after } from "next/server";
import { getContainer } from "@/container";
import { fetchHydro } from "@/application/use-cases/fetch-hydro";
import { env } from "@/lib/env";

export async function GET(request: Request) {
  const authHeader = request.headers.get("authorization");
  if (!env.CRON_SECRET || authHeader !== `Bearer ${env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const container = getContainer();
  const sources = await container.municipalitySourceRepository.findAllEnabled();
  const hydroSources = sources.filter((s) => s.adapterId === "chmu_hydro");

  const now = new Date();
  const prevMonth = now.getMonth() === 0 ? 12 : now.getMonth();
  const prevYear =
    now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();

  let started = 0;

  for (const source of hydroSources) {
    started++;
    const municipalityId = source.municipalityId;

    after(async () => {
      try {
        await fetchHydro(
          {
            municipalityRepository: container.municipalityRepository,
            municipalitySourceRepository:
              container.municipalitySourceRepository,
            knowledgeItemRepository: container.knowledgeItemRepository,
            userRepository: container.userRepository,
            chmuService: container.chmuService,
          },
          municipalityId,
          prevYear,
          [prevMonth],
        );
      } catch {
        // Log but continue
      }
    });
  }

  return NextResponse.json({ started, total: hydroSources.length });
}
```

**Step 3: Commit**

```bash
git add src/app/api/cron/weather/ src/app/api/cron/hydro/
git commit -m "feat: add monthly cron routes for weather and hydro data"
```

---

## Task 9: Municipality Settings UI — ČHMÚ Station Configuration

**Files:**

- Modify: `src/app/(dashboard)/municipality/page.tsx`

This is the largest UI task. Add a new Card section to the municipality settings page for configuring ČHMÚ stations.

**Step 1: Add ČHMÚ configuration section**

Add after the existing style reference section. The section should include:

1. **Meteo station select** — Combobox with station search (fetches from `/api/chmu/stations?type=meteo&query=...`)
2. **Hydro station multi-select** — List of configured stations with add/remove
3. **Fetch button** — Year input + "Stáhnout data" trigger
4. **Last fetch status** — Shows when data was last fetched

Key state additions:

```typescript
const [meteoStation, setMeteoStation] = useState<{
  id: string;
  name: string;
} | null>(null);
const [hydroStations, setHydroStations] = useState<
  { id: string; name: string; streamName: string }[]
>([]);
const [stationQuery, setStationQuery] = useState("");
const [stationResults, setStationResults] = useState<any[]>([]);
const [searchingStations, setSearchingStations] = useState(false);
const [fetchYear, setFetchYear] = useState(new Date().getFullYear() - 1);
const [fetchingWeather, setFetchingWeather] = useState(false);
const [fetchingHydro, setFetchingHydro] = useState(false);
```

On mount, load existing source configs from `/api/municipality` and populate station state from MunicipalitySource records.

Station search: debounced fetch to `/api/chmu/stations?type=meteo&query=...` triggered by input changes.

Save station config: `POST` or `PATCH` to update MunicipalitySource config (need a new API route `/api/municipality/chmu-config` or use existing source update patterns).

**Full implementation details:** This task requires reading the current municipality page structure and adding approximately 100-150 lines of UI code following existing patterns (Card sections, Select components, Button triggers). The exact implementation should follow the existing patterns visible in the file — see the style reference section as a model.

**Step 2: Create API route for saving ČHMÚ config**

Create `src/app/api/municipality/chmu-config/route.ts`:

```typescript
import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";

const chmuConfigSchema = z.object({
  type: z.enum(["chmu_weather", "chmu_hydro"]),
  config: z.record(z.unknown()),
});

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!session.user.municipalityId) {
    return NextResponse.json(
      { error: "No municipality assigned" },
      { status: 403 },
    );
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Neplatný formát požadavku" },
      { status: 400 },
    );
  }

  const parsed = chmuConfigSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0].message },
      { status: 400 },
    );
  }

  const container = getContainer();
  const municipalityId = session.user.municipalityId;

  // Upsert source
  let source =
    await container.municipalitySourceRepository.findByMunicipalityAndAdapter(
      municipalityId,
      parsed.data.type,
    );

  if (source) {
    source = await container.municipalitySourceRepository.update(source.id, {
      config: parsed.data.config,
      enabled: true,
    });
  } else {
    source = await container.municipalitySourceRepository.create({
      municipalityId,
      adapterId: parsed.data.type,
      enabled: true,
      config: parsed.data.config,
      schedule: null,
      lastFetchAt: null,
      lastError: null,
    });
  }

  return NextResponse.json({ source });
}

export async function GET() {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!session.user.municipalityId) {
    return NextResponse.json(
      { error: "No municipality assigned" },
      { status: 403 },
    );
  }

  const container = getContainer();
  const weatherSource =
    await container.municipalitySourceRepository.findByMunicipalityAndAdapter(
      session.user.municipalityId,
      "chmu_weather",
    );
  const hydroSource =
    await container.municipalitySourceRepository.findByMunicipalityAndAdapter(
      session.user.municipalityId,
      "chmu_hydro",
    );

  return NextResponse.json({
    weather: weatherSource
      ? { config: weatherSource.config, lastFetchAt: weatherSource.lastFetchAt }
      : null,
    hydro: hydroSource
      ? { config: hydroSource.config, lastFetchAt: hydroSource.lastFetchAt }
      : null,
  });
}
```

**Step 3: Commit**

```bash
git add src/app/api/municipality/chmu-config/ src/app/(dashboard)/municipality/page.tsx
git commit -m "feat: add ČHMÚ station configuration UI and API"
```

---

## Task 10: Verification & Cleanup

**Step 1: TypeScript check**

```bash
npx tsc --noEmit
```

Expected: 0 errors.

**Step 2: Run all tests**

```bash
yarn test
```

Expected: All pass.

**Step 3: Lint**

```bash
yarn lint
```

Expected: No new errors.

**Step 4: Manual smoke test**

1. Open `/municipality` settings page
2. Search for a meteo station
3. Select a station and save
4. Trigger on-demand weather fetch for a past year
5. Check knowledge items — weather entries should appear
6. Repeat for hydro stations

**Step 5: Final commit (if any fixes needed)**

```bash
git add -A
git commit -m "fix: address lint and type issues from ČHMÚ integration"
```

---

## Summary of New Files

| File                                                  | Layer  | Purpose                       |
| ----------------------------------------------------- | ------ | ----------------------------- |
| `src/domain/services/chmu-service.ts`                 | Domain | ChmuService interface + types |
| `src/infrastructure/chmu/chmu-api-service.ts`         | Infra  | ČHMÚ HTTP client + parsing    |
| `src/infrastructure/chmu/chmu-api-service.test.ts`    | Test   | Unit tests for parsing        |
| `src/infrastructure/adapters/chmu-weather-adapter.ts` | Infra  | SourceAdapter registration    |
| `src/infrastructure/adapters/chmu-hydro-adapter.ts`   | Infra  | SourceAdapter registration    |
| `src/application/use-cases/fetch-weather.ts`          | App    | Weather data fetch + summary  |
| `src/application/use-cases/fetch-hydro.ts`            | App    | Hydro data fetch + summary    |
| `src/app/api/weather/fetch/route.ts`                  | API    | On-demand weather fetch       |
| `src/app/api/hydro/fetch/route.ts`                    | API    | On-demand hydro fetch         |
| `src/app/api/chmu/stations/route.ts`                  | API    | Station search                |
| `src/app/api/municipality/chmu-config/route.ts`       | API    | ČHMÚ config CRUD              |
| `src/app/api/cron/weather/route.ts`                   | API    | Monthly weather cron          |
| `src/app/api/cron/hydro/route.ts`                     | API    | Monthly hydro cron            |

**Modified files:** `src/container/index.ts`, `src/app/(dashboard)/municipality/page.tsx`
