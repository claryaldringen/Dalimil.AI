# ČSÚ Population Data Adapter — Design

## Goal

Fetch annual population movement data (births, deaths, migration, marriages, divorces, total population) per municipality from Czech Statistical Office (ČSÚ) open data CSV and store as a knowledge item for chronicle generation.

## Data Source

- **URL pattern**: `https://csu.gov.cz/docs/107508/.../130141-{YY+1}data{YYYY}.csv`
- **Format**: CSV (~9MB), comma-delimited, quoted fields, UTF-8
- **Filter**: `vuzemi_cis=43` (municipality level) + `vuzemi_kod={cisObce}`
- **Municipality key**: `cisObce` field on Municipality entity (already exists in DB as `cis_obce`)

### CSV Columns

| Column     | Description                                  |
| ---------- | -------------------------------------------- |
| hodnota    | Value                                        |
| vuk        | Indicator code (DEM0007, DEM0008, ...)       |
| vuk_text   | Indicator name in Czech                      |
| vuzemi_cis | Territory classification (43 = municipality) |
| vuzemi_kod | Territory code (= cisObce)                   |
| rok        | Year                                         |
| vuzemi_txt | Municipality name                            |

### Indicators

| Code     | Czech Name              | Field           |
| -------- | ----------------------- | --------------- |
| DEM0007  | Živě narození           | births          |
| DEM0008  | Zemřelí                 | deaths          |
| DEM0009  | Přistěhovalí            | immigrated      |
| DEM0010  | Vystěhovalí             | emigrated       |
| DEM0011  | Přirozený přírůstek     | naturalIncrease |
| DEM0012  | Celkový přírůstek       | totalIncrease   |
| DEM0013  | Sňatky                  | marriages       |
| DEM0014  | Rozvody                 | divorces        |
| DEM0026A | Počet obyvatel k 1.1.   | populationStart |
| DEM0026B | Počet obyvatel k 31.12. | populationEnd   |

## Architecture

Same pattern as budget/weather/elections fetchers.

### 1. Domain Service Interface

`src/domain/services/population-service.ts`

```typescript
export interface PopulationData {
  cisObce: string;
  year: number;
  populationStart: number; // k 1.1.
  populationEnd: number; // k 31.12.
  births: number;
  deaths: number;
  immigrated: number;
  emigrated: number;
  naturalIncrease: number;
  totalIncrease: number;
  marriages: number;
  divorces: number;
}

export interface PopulationService {
  fetchPopulationData(cisObce: string, year: number): Promise<PopulationData>;
}
```

### 2. Infrastructure Implementation

`src/infrastructure/population/csu-population-service.ts`

- `fetch()` the CSV URL into memory as text
- Parse with `csv-parse/sync` (no streaming needed for 9MB)
- Filter rows: `vuzemi_cis === "43"` AND `vuzemi_kod === cisObce`
- Map indicator codes to typed fields
- Return `PopulationData`

### 3. Use Case

`src/application/use-cases/fetch-population.ts`

- Load municipality, validate `cisObce` exists
- Get/create MunicipalitySource for adapter `"csu_population"`
- Find attribution user
- Compute content hash: SHA256 of `"population:" + cisObce + ":" + year`
- Check duplicate via `findByContentHash()`
- Call `populationService.fetchPopulationData()`
- Create 1 knowledge item:
  - `type: "statistic"`, `category: "population"`
  - `tags: ["obyvatelstvo", "csu"]`
  - `sourceType: "api"`
  - `date: {year}-12-31`
  - Formatted Czech text content
  - Metadata with all numeric values
- Update source `lastFetchAt`

### 4. Knowledge Item Content

```
Počet obyvatel k 1. 1. 2024: 169
Počet obyvatel k 31. 12. 2024: 170
Živě narození: 2
Zemřelí: 1
Přistěhovalí: 10
Vystěhovalí: 10
Přirozený přírůstek: 1
Celkový přírůstek: 1
Sňatky: 1
Rozvody: 1
```

### 5. Auto-fetch Integration

- Init step: detect `hasPopulation` — items with `category === "population"` and content > 20 chars
- New step `"population"` in auto-fetch route
- Client UI: add "population" to step labels

### 6. DI Container

Add `populationService: new CsuPopulationService()` to container.

## Section Mapping

Default section "Pohyb obyvatelstva" already has rule `{ "type": "statistic", "category": "population" }` — no changes needed.

## What Does NOT Change

- `default-sections.json` — rules already match
- `mapItemsToSections` — logic unchanged
- Generate route — unchanged
- Municipality entity/schema — `cisObce` already exists
