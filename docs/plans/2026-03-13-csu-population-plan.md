# ČSÚ Population Data Adapter — Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Fetch annual population movement data from ČSÚ open data CSV and store as a knowledge item for chronicle generation.

**Architecture:** Domain service interface (`PopulationService`) with infrastructure implementation (`CsuPopulationService`) that downloads a ~9MB CSV, filters by municipality code (`cisObce`), and returns typed population data. A use case orchestrates fetching + knowledge item creation. Integrated into the existing auto-fetch step-based flow.

**Tech Stack:** Node.js fetch API, csv-parse/sync, existing DI container pattern.

---

### Task 1: Domain Service Interface

**Files:**

- Create: `src/domain/services/population-service.ts`
- Modify: `src/domain/services/index.ts`

**Step 1: Create the domain service interface**

Create `src/domain/services/population-service.ts`:

```typescript
export interface PopulationData {
  cisObce: string;
  year: number;
  /** Počet obyvatel k 1. 1. */
  populationStart: number;
  /** Počet obyvatel k 31. 12. */
  populationEnd: number;
  /** Živě narození */
  births: number;
  /** Zemřelí */
  deaths: number;
  /** Přistěhovalí */
  immigrated: number;
  /** Vystěhovalí */
  emigrated: number;
  /** Přirozený přírůstek */
  naturalIncrease: number;
  /** Celkový přírůstek */
  totalIncrease: number;
  /** Sňatky */
  marriages: number;
  /** Rozvody */
  divorces: number;
}

export interface PopulationService {
  fetchPopulationData(cisObce: string, year: number): Promise<PopulationData>;
}
```

**Step 2: Export from barrel file**

Add to `src/domain/services/index.ts` at the end:

```typescript
export type { PopulationService, PopulationData } from "./population-service";
```

**Step 3: Verify types compile**

Run: `npx tsc --noEmit`
Expected: 0 errors

**Step 4: Commit**

```bash
git add src/domain/services/population-service.ts src/domain/services/index.ts
git commit -m "feat: add PopulationService domain interface"
```

---

### Task 2: Infrastructure Implementation — CsuPopulationService

**Files:**

- Create: `src/infrastructure/population/csu-population-service.ts`

**Context:** ČSÚ publishes annual population CSV at a predictable URL. The CSV is comma-delimited, quoted, ~9MB. We filter by `vuzemi_cis` (territory classification = "43" for municipalities) and `vuzemi_kod` (= municipality's `cisObce`). Each row has an indicator code (`vuk`) like DEM0007 (births), DEM0008 (deaths), etc.

**Step 1: Create the implementation**

Create `src/infrastructure/population/csu-population-service.ts`:

```typescript
import type {
  PopulationService,
  PopulationData,
} from "@/domain/services/population-service";

/**
 * Indicator codes used in ČSÚ population CSV.
 */
const INDICATORS: Record<
  string,
  keyof Omit<PopulationData, "cisObce" | "year">
> = {
  DEM0007: "births",
  DEM0008: "deaths",
  DEM0009: "immigrated",
  DEM0010: "emigrated",
  DEM0011: "naturalIncrease",
  DEM0012: "totalIncrease",
  DEM0013: "marriages",
  DEM0014: "divorces",
  DEM0026A: "populationStart",
  DEM0026B: "populationEnd",
};

// Lazy import to avoid Turbopack bundling issues
const loadCsvParseSync = () => import("csv-parse/sync").then((m) => m.parse);

/**
 * Fetches population movement data from ČSÚ (Czech Statistical Office).
 *
 * Downloads the "Pohyb obyvatel" CSV export, filters rows by municipality
 * code (cisObce), and maps indicator codes to typed fields.
 *
 * CSV structure (comma-separated, quoted fields):
 * - vuzemi_cis: territory classification ("43" = municipality)
 * - vuzemi_kod: territory code (= cisObce)
 * - vuk: indicator code (DEM0007, DEM0008, ...)
 * - hodnota: numeric value
 */
export class CsuPopulationService implements PopulationService {
  async fetchPopulationData(
    cisObce: string,
    year: number,
  ): Promise<PopulationData> {
    const csvText = await this.downloadCsv(year);
    return this.parseCsv(csvText, cisObce, year);
  }

  private async downloadCsv(year: number): Promise<string> {
    // ČSÚ URL pattern: publication year = data year + 1, two-digit suffix
    const pubYear = String(year + 1).slice(2);
    const url = `https://csu.gov.cz/docs/107508/130141-${pubYear}data${year}.csv`;

    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(
        `Failed to download population data: ${response.status} ${response.statusText} (${url})`,
      );
    }
    return response.text();
  }

  private async parseCsv(
    csvText: string,
    cisObce: string,
    year: number,
  ): Promise<PopulationData> {
    const parse = await loadCsvParseSync();
    const records = parse(csvText, {
      columns: true,
      skip_empty_lines: true,
      relax_column_count: true,
    }) as Record<string, string>[];

    const result: PopulationData = {
      cisObce,
      year,
      populationStart: 0,
      populationEnd: 0,
      births: 0,
      deaths: 0,
      immigrated: 0,
      emigrated: 0,
      naturalIncrease: 0,
      totalIncrease: 0,
      marriages: 0,
      divorces: 0,
    };

    for (const row of records) {
      // Filter: municipality level (43) + matching code
      if (row.vuzemi_cis !== "43") continue;
      if (row.vuzemi_kod !== cisObce) continue;

      const field = INDICATORS[row.vuk];
      if (field) {
        result[field] = parseInt(row.hodnota, 10) || 0;
      }
    }

    // Validate we got at least some data
    if (
      result.populationStart === 0 &&
      result.populationEnd === 0 &&
      result.births === 0 &&
      result.deaths === 0
    ) {
      throw new Error(
        `No population data found for municipality ${cisObce} in year ${year}`,
      );
    }

    return result;
  }
}
```

**Step 2: Verify types compile**

Run: `npx tsc --noEmit`
Expected: 0 errors

**Step 3: Commit**

```bash
git add src/infrastructure/population/csu-population-service.ts
git commit -m "feat: add CsuPopulationService implementation"
```

---

### Task 3: Register in DI Container

**Files:**

- Modify: `src/container/index.ts`

**Step 1: Add import and type**

In `src/container/index.ts`, add import at line 29 (after StatniPokladnaService import):

```typescript
import { CsuPopulationService } from "@/infrastructure/population/csu-population-service";
```

Add type import — extend the existing `import type { ... } from "@/domain/services"` block (line 42-59) to include `PopulationService`:

```typescript
import type {
  // ... existing imports ...
  BudgetService,
  PopulationService,
} from "@/domain/services";
```

**Step 2: Add to Container interface**

After `budgetService: BudgetService;` (line 89), add:

```typescript
populationService: PopulationService;
```

**Step 3: Add instantiation**

After `budgetService: new StatniPokladnaService(),` (line 126), add:

```typescript
      populationService: new CsuPopulationService(),
```

**Step 4: Verify types compile**

Run: `npx tsc --noEmit`
Expected: 0 errors

**Step 5: Commit**

```bash
git add src/container/index.ts
git commit -m "feat: register PopulationService in DI container"
```

---

### Task 4: Use Case — fetchPopulation

**Files:**

- Create: `src/application/use-cases/fetch-population.ts`

**Context:** Follow the exact same pattern as `fetch-election-results.ts`. The use case loads the municipality, validates `cisObce`, gets/creates a MunicipalitySource, deduplicates via content hash, fetches data, creates one knowledge item, and updates the source.

**Step 1: Create the use case**

Create `src/application/use-cases/fetch-population.ts`:

```typescript
import { createHash } from "node:crypto";
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import type { MunicipalitySourceRepository } from "@/domain/repositories/municipality-source-repository";
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type { UserRepository } from "@/domain/repositories/user-repository";
import type { PopulationService } from "@/domain/services/population-service";

interface FetchPopulationDeps {
  municipalityRepository: MunicipalityRepository;
  municipalitySourceRepository: MunicipalitySourceRepository;
  knowledgeItemRepository: KnowledgeItemRepository;
  userRepository: UserRepository;
  populationService: PopulationService;
}

export interface FetchPopulationResult {
  totalCreated: number;
}

export async function fetchPopulation(
  deps: FetchPopulationDeps,
  municipalityId: string,
  year: number,
): Promise<FetchPopulationResult> {
  // 1. Load municipality, validate cisObce
  const municipality =
    await deps.municipalityRepository.findById(municipalityId);
  if (!municipality) {
    throw new Error(`Municipality ${municipalityId} not found`);
  }
  if (!municipality.cisObce) {
    throw new Error(
      `Municipality ${municipality.name} does not have a ČSÚ code (cisObce)`,
    );
  }

  // 2. Get or create MunicipalitySource
  let source =
    await deps.municipalitySourceRepository.findByMunicipalityAndAdapter(
      municipalityId,
      "csu_population",
    );

  if (!source) {
    source = await deps.municipalitySourceRepository.create({
      municipalityId,
      adapterId: "csu_population",
      enabled: true,
      config: {},
      schedule: null,
      lastFetchAt: null,
      lastError: null,
    });
  }

  // 3. Find attribution user
  const users = await deps.userRepository.findByMunicipality(municipalityId);
  const createdBy = users[0]?.id;
  if (!createdBy) {
    throw new Error("No users found for municipality");
  }

  // 4. Check for duplicate via content hash
  const hash = createHash("sha256")
    .update(`population:${municipality.cisObce}:${year}`)
    .digest("hex");

  const existing = await deps.knowledgeItemRepository.findByContentHash(hash);
  if (existing) {
    return { totalCreated: 0 };
  }

  // 5. Fetch population data
  let errors: string[] = [];
  try {
    const data = await deps.populationService.fetchPopulationData(
      municipality.cisObce,
      year,
    );

    // 6. Build knowledge item content
    const content = [
      `Počet obyvatel k 1. 1. ${year}: ${data.populationStart}`,
      `Počet obyvatel k 31. 12. ${year}: ${data.populationEnd}`,
      `Živě narození: ${data.births}`,
      `Zemřelí: ${data.deaths}`,
      `Přistěhovalí: ${data.immigrated}`,
      `Vystěhovalí: ${data.emigrated}`,
      `Přirozený přírůstek: ${data.naturalIncrease}`,
      `Celkový přírůstek: ${data.totalIncrease}`,
      `Sňatky: ${data.marriages}`,
      `Rozvody: ${data.divorces}`,
    ].join("\n");

    await deps.knowledgeItemRepository.createMany([
      {
        municipalityId,
        title: `Pohyb obyvatelstva ${year}`,
        content,
        type: "statistic" as const,
        category: "population",
        sourceType: "api" as const,
        sourceId: source.id,
        sourceUrl: `https://csu.gov.cz/produkty/pohyb-obyvatel`,
        contentHash: hash,
        date: new Date(`${year}-12-31`),
        dateEnd: null,
        confidence: 1.0,
        verified: true,
        relevance: 0.9,
        tags: ["obyvatelstvo", "csu"],
        metadata: {
          populationStart: data.populationStart,
          populationEnd: data.populationEnd,
          births: data.births,
          deaths: data.deaths,
          immigrated: data.immigrated,
          emigrated: data.emigrated,
          naturalIncrease: data.naturalIncrease,
          totalIncrease: data.totalIncrease,
          marriages: data.marriages,
          divorces: data.divorces,
        },
        createdBy,
      },
    ]);

    await deps.municipalitySourceRepository.update(source.id, {
      lastFetchAt: new Date(),
      lastError: null,
    });

    return { totalCreated: 1 };
  } catch (e) {
    const errorMsg = e instanceof Error ? e.message : String(e);
    errors.push(errorMsg);

    await deps.municipalitySourceRepository.update(source.id, {
      lastFetchAt: new Date(),
      lastError: errors.join("; "),
    });

    throw e;
  }
}
```

**Step 2: Verify types compile**

Run: `npx tsc --noEmit`
Expected: 0 errors

**Step 3: Commit**

```bash
git add src/application/use-cases/fetch-population.ts
git commit -m "feat: add fetchPopulation use case"
```

---

### Task 5: Integrate into Auto-Fetch Route

**Files:**

- Modify: `src/app/api/chronicle/prepare/auto-fetch/route.ts`

**Step 1: Add import**

Add at the top of the file, after the existing use case imports:

```typescript
import { fetchPopulation } from "@/application/use-cases/fetch-population";
```

**Step 2: Add hasPopulation check in init step**

In the init step (after `hasWikipedia` check around line 96-98), add:

```typescript
const hasPopulation = yearItems.some(
  (i) => i.category === "population" && (i.content?.length ?? 0) > 20,
);
```

**Step 3: Add population to missing list**

After `if (!hasBudget && municipality.ico) missing.push("budget");` (around line 120), add:

```typescript
if (!hasPopulation && municipality.cisObce) missing.push("population");
```

**Step 4: Update console.log**

Update the existing `console.log("[auto-fetch init]", ...)` to include `hasPopulation`:

Add `hasPopulation,` to the log object.

**Step 5: Add population step handler**

After the `budget` step handler block (after its closing `}`), add:

```typescript
if (step === "population") {
  try {
    if (!municipality.cisObce) {
      return NextResponse.json({ ok: true, skipped: true });
    }

    const result = await fetchPopulation(
      {
        municipalityRepository: container.municipalityRepository,
        municipalitySourceRepository: container.municipalitySourceRepository,
        knowledgeItemRepository: container.knowledgeItemRepository,
        userRepository: container.userRepository,
        populationService: container.populationService,
      },
      municipalityId,
      year,
    );
    return NextResponse.json({ ok: true, created: result.totalCreated });
  } catch (e) {
    return NextResponse.json({
      ok: false,
      error: e instanceof Error ? e.message : String(e),
    });
  }
}
```

**Step 6: Verify types compile**

Run: `npx tsc --noEmit`
Expected: 0 errors

**Step 7: Commit**

```bash
git add src/app/api/chronicle/prepare/auto-fetch/route.ts
git commit -m "feat: add population step to auto-fetch route"
```

---

### Task 6: Add UI Step Label

**Files:**

- Modify: `src/components/chronicle/steps/data-preparation-step.tsx`

**Step 1: Add label**

Find the `STEP_LABELS` object (around line 157). Add after the `budget` entry:

```typescript
  population: "Stahuji demografická data z ČSÚ…",
```

**Step 2: Verify types compile**

Run: `npx tsc --noEmit`
Expected: 0 errors

**Step 3: Commit**

```bash
git add src/components/chronicle/steps/data-preparation-step.tsx
git commit -m "feat: add population step label to auto-fetch UI"
```

---

### Task 7: Add csv-parse/sync to serverExternalPackages

**Files:**

- Modify: `next.config.ts`

**Context:** `csv-parse` is already in `serverExternalPackages` but we're using `csv-parse/sync` submodule. Verify it works — `csv-parse` entry should cover submodules. If not, add explicitly.

**Step 1: Check current config**

Read `next.config.ts`. `csv-parse` is already listed. The `csv-parse/sync` submodule should be covered by the parent package entry. No change needed unless compilation fails.

**Step 2: Commit (only if changes were needed)**

Skip if no changes.

---

### Task 8: Manual Test

**Step 1: Restart dev server**

```bash
# Kill existing and restart
yarn dev
```

**Step 2: Test the auto-fetch flow**

1. Go to chronicle creation wizard at `http://localhost:3007/chronicle/new`
2. Select year 2024
3. In the data preparation step, observe the progress bar
4. Check that "Stahuji demografická data z ČSÚ…" appears
5. After completion, verify "Pohyb obyvatelstva" section shows items (not 0)

**Step 3: Verify knowledge item in DB**

```sql
SELECT id, title, type, category, tags, length(content)
FROM knowledge_items
WHERE category = 'population'
ORDER BY created_at DESC LIMIT 5;
```

Expected: 1 row with title "Pohyb obyvatelstva 2024", type "statistic", category "population".

**Step 4: Check server logs**

Verify `[auto-fetch init]` log shows `hasPopulation: false` on first run (triggering fetch) and `hasPopulation: true` on subsequent runs (skipping).

---

### Task 9: Test Script (optional, for debugging)

**Files:**

- Create: `src/scripts/test-population.ts`

**Step 1: Create test script**

```typescript
import { CsuPopulationService } from "../infrastructure/population/csu-population-service";

async function main() {
  const svc = new CsuPopulationService();
  try {
    const result = await svc.fetchPopulationData("599760", 2024);
    console.log("Population data:", JSON.stringify(result, null, 2));
  } catch (e) {
    console.error("ERROR:", e);
  }
}

main();
```

**Step 2: Run**

```bash
npx tsx src/scripts/test-population.ts
```

Expected output:

```json
{
  "cisObce": "599760",
  "year": 2024,
  "populationStart": 169,
  "populationEnd": 170,
  "births": 2,
  "deaths": 1,
  "immigrated": 10,
  "emigrated": 10,
  "naturalIncrease": 1,
  "totalIncrease": 1,
  "marriages": 1,
  "divorces": 1
}
```

**Step 3: Commit**

```bash
git add src/scripts/test-population.ts
git commit -m "chore: add population data test script"
```
