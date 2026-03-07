# ČHMÚ Weather & Water Level Integration

## Context

Integrate ČHMÚ (Czech Hydrometeorological Institute) open data into Dalimil.AI to provide weather summaries and water level data for chronicle generation. Data source: `opendata.chmi.cz` — free, no authentication, no rate limits.

## Data Sources

### Weather (Meteorology)

- **Current/Recent:** `opendata.chmi.cz/meteorology/climate/recent/data/daily/`
- **Historical:** `opendata.chmi.cz/meteorology/climate/historical_csv/` (back to 1906)
- **Station metadata:** `opendata.chmi.cz/meteorology/climate/recent/metadata/meta1-*.json`
- **Format:** JSON with tabular values `[STATION, ELEMENT, VTYPE, DT, VAL, FLAG, QUALITY]`
- **Elements:** T (temp), TMA/TMI (max/min temp), SRA (precipitation), SNO (snow), F/Fmax (wind), SSV (sunshine), H (humidity)
- **Stations:** ~600+ national network (`0-203-0-*`), ~40 WMO (`0-20000-0-*`)

### Water Levels (Hydrology)

- **Current:** `opendata.chmi.cz/hydrology/now/data/0-203-1-*.json`
- **Historical:** `opendata.chmi.cz/hydrology/historical/data/daily/H_*.json` (back to 1906)
- **Station metadata:** `opendata.chmi.cz/hydrology/now/metadata/meta1.json`
- **Format:** JSON with `objList[].tsList[].tsData[]` for H (water level cm) and Q (discharge m³/s)
- **Stations:** 420+ monitoring stations with flood warning thresholds (SPA1-SPA4)

## Architecture

### Approach: Shared Service + Two Adapters

```
ChmuApiService (shared HTTP + parsing)
├── ChmuWeatherAdapter (SourceAdapter)
│   └── fetch-weather use case
│   └── /api/weather/fetch (on-demand)
│   └── /api/cron/weather (monthly)
└── ChmuHydroAdapter (SourceAdapter)
    └── fetch-hydro use case
    └── /api/hydro/fetch (on-demand)
    └── /api/cron/hydro (monthly)

Station Discovery:
└── discover-chmu-stations use case
└── /api/chmu/stations (search endpoint)
└── Municipality settings UI (auto-suggest + manual select)
```

## Data Model

### Weather KnowledgeItem (monthly summary)

```typescript
{
  type: "weather",
  category: "pocasi",
  title: "Počasí leden 2025 — {municipalityName}",
  content: "Průměrná teplota 2.1°C (min -12.3°C dne 15.1., max 8.7°C dne 28.1.). Celkové srážky 45.2 mm. Sněhová pokrývka max 15 cm.",
  date: new Date("2025-01-01"),
  dateEnd: new Date("2025-01-31"),
  sourceType: "api",
  contentHash: sha256("chmu_weather:<stationId>:2025-01"),
  tags: ["pocasi", "leden", "2025"],
  metadata: {
    stationId: "0-20000-0-11406",
    stationName: "Praha-Libuš",
    avgTemp: 2.1,
    minTemp: -12.3, minTempDate: "2025-01-15",
    maxTemp: 8.7, maxTempDate: "2025-01-28",
    totalPrecipitation: 45.2,
    maxSnowDepth: 15,
    avgWindSpeed: 3.2,
    maxWindGust: 18.5,
    sunshineDuration: 45.3  // hours
  }
}
```

### Hydro KnowledgeItem (monthly summary per station)

```typescript
{
  type: "weather",
  category: "vodni_stavy",
  title: "Vodní stav Labe u Špindlerova Mlýna — leden 2025",
  content: "Průměrná hladina 95 cm, průtok 1.8 m³/s. Maximum 145 cm dne 20.1. (1. SPA). Minimum 72 cm dne 5.1.",
  date: new Date("2025-01-01"),
  dateEnd: new Date("2025-01-31"),
  sourceType: "api",
  contentHash: sha256("chmu_hydro:<stationId>:2025-01"),
  tags: ["vodni_stavy", "leden", "2025", "labe"],
  metadata: {
    stationId: "0-203-1-001000",
    stationName: "Špindlerův Mlýn",
    streamName: "Labe",
    avgLevel: 95,
    minLevel: 72, minLevelDate: "2025-01-05",
    maxLevel: 145, maxLevelDate: "2025-01-20",
    avgDischarge: 1.8,
    maxDischarge: 5.2,
    floodWarnings: [{ date: "2025-01-20", level: 1 }]
  }
}
```

## Components

### Domain Layer

**`src/domain/services/chmu-service.ts`** — Interface for ČHMÚ data access:

- `fetchMeteoStations(): Promise<MeteoStation[]>`
- `fetchHydroStations(): Promise<HydroStation[]>`
- `fetchDailyWeather(stationId, year, month): Promise<WeatherObservation[]>`
- `fetchDailyHydro(stationId, year, month): Promise<HydroObservation[]>`
- `findMeteoStations(query: string): Promise<MeteoStation[]>`
- `findHydroStations(query: string, waterBodies?: string[]): Promise<HydroStation[]>`

### Infrastructure Layer

**`src/infrastructure/chmu/chmu-api-service.ts`** — Implements ChmuService:

- HTTP client for opendata.chmi.cz
- In-memory station metadata cache
- Parsing of ČHMÚ JSON format (tabular values → typed objects)
- Automatic fallback: recent data → historical data

**`src/infrastructure/adapters/chmu-weather-adapter.ts`** — SourceAdapter registration
**`src/infrastructure/adapters/chmu-hydro-adapter.ts`** — SourceAdapter registration

### Application Layer

**`src/application/use-cases/fetch-weather.ts`**:

- For a given municipality + month range, fetch daily data
- Compute monthly summaries (avg/min/max temp, total precipitation, etc.)
- Detect extremes (frost days, heat days, heavy rain)
- Create/update KnowledgeItems with deduplication via contentHash

**`src/application/use-cases/fetch-hydro.ts`**:

- For each configured hydro station, fetch daily data
- Compute monthly summaries (avg/min/max level, discharge)
- Detect flood warnings (SPA threshold crossings)
- Create KnowledgeItems per station per month

**`src/application/use-cases/discover-chmu-stations.ts`**:

- Auto-find stations: match municipality name against station names
- For hydro: also match waterBodies from MunicipalityContext
- Return ranked candidates for user confirmation

### API Routes

- `POST /api/weather/fetch` — On-demand weather data fetch
- `POST /api/hydro/fetch` — On-demand hydro data fetch
- `GET /api/chmu/stations?type=meteo|hydro&query=...` — Station search
- `GET /api/cron/weather` — Monthly cron trigger
- `GET /api/cron/hydro` — Monthly cron trigger

### Municipality Configuration

Extend `MunicipalitySource.config` for adapters:

```typescript
// chmu_weather config
{
  stationId: string;
  stationName: string;
}

// chmu_hydro config
{
  stations: Array<{
    stationId: string;
    stationName: string;
    streamName: string;
  }>;
}
```

### UI — Municipality Settings

Add ČHMÚ section to `/municipality` settings page:

- Auto-suggest nearest meteo station on first open
- Dropdown to select/change meteo station
- Multi-select for hydro stations (municipality may border multiple rivers)
- "Stáhnout data" button for on-demand fetch
- Status indicator showing last fetch time

## Station Matching Strategy

1. **By name:** Search station metadata for municipality name substring
2. **By water bodies:** Match `MunicipalityContext.waterBodies[].name` against hydro station `STREAM_NAME`
3. **User confirmation:** Present top candidates, let user select/override
4. **Persist:** Save selected stations in MunicipalitySource.config

## Scheduling

- Monthly cron fetches previous month's data for all municipalities with configured stations
- On-demand fetch available for any month/year range (for historical backfill)
- Deduplication via contentHash prevents duplicates on repeated runs

## Error Handling

- ČHMÚ files may be temporarily unavailable → retry once, log error to MunicipalitySource.lastError
- Missing data for some days → compute summary from available days, note gaps in content text
- Station may have no data for requested period → skip, don't create empty KnowledgeItem
