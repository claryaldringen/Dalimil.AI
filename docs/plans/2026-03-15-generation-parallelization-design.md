# Generation Parallelization Design

## Goal

Parallelize chronicle generation to reduce wall-clock time from ~5-10 minutes (sequential, cloud models) to ~1.5-3 minutes by running independent AI calls concurrently.

## Problem

The current generation pipeline makes 75-105 sequential AI API calls:

- **Curator phase**: 9 sections × (N filtering batches + 1 cleaning) = ~27 calls
- **Úvod phase**: 3 categories × 12 months = ~36 calls
- **Generator phase**: 8 sections × 3 attempts × 2 (generate + validate) = ~48 calls

With cloud models (2-8s per call), this takes 5-10 minutes. Most calls are independent and can run concurrently.

## Design

### Per-provider concurrency

Model ID format is `"provider:model-name"`. Concurrency is configured per provider via env vars:

```
AI_CONCURRENCY_ANTHROPIC=5
AI_CONCURRENCY_OPENAI=8
AI_CONCURRENCY_OLLAMA=1
AI_CONCURRENCY_DEFAULT=3
```

Helper `getModelConcurrency(modelId)` extracts provider prefix and returns the limit.

### Concurrency utility: `src/lib/concurrent.ts`

```ts
mapConcurrent<T, R>(items: T[], fn: (item: T, index: number) => Promise<R>, concurrency: number): Promise<R[]>
```

Native Promise semaphore (~15 lines), preserves result order like `Promise.all` but with a concurrency limit. No external library needed.

### Schema-driven section processing

#### New fields on `ChronicleSection`

```ts
renderAs?: "month-list" | "elections" | "prose";  // default: "prose"
groupBy?: "month";  // code expands into 12 monthly sub-tasks
```

#### `default-sections.json` changes

Úvod children get `itemRules` (moved from hardcoded route code), `renderAs`, and `groupBy`:

- `uvod-svet`: `renderAs: "month-list"`, `groupBy: "month"`, `itemRules: [{type: "fact", category: "world"}, {type: "event", tag: "svet"}]`
- `uvod-cr`: `renderAs: "month-list"`, `groupBy: "month"`, `itemRules: [{type: "fact", category: "national"}, {type: "event", tag: "republika"}]`
- `uvod-kraj`: `renderAs: "month-list"`, `groupBy: "month"`, `itemRules: [{type: "fact", category: "regional"}, {type: "event", tag: "kraj"}]`
- `uvod-volby`: `renderAs: "elections"`, `itemRules: [{type: "event", category: "volby"}, {type: "statistic", category: "volby"}]`

Other sections with `groupBy: "month"`:

- `cinnost-zastupitelstva`
- `verejny-zivot`
- `pocasi`

#### Removed hardcoding

- `UvodSubsection` type → deleted
- `uvodSubsections` API field → deleted, use `sectionIds` to filter children
- `availableUvodSubsections` wizard data → deleted
- `UVOD_SUBSECTION_LABELS` → deleted
- `UvodData` interface → deleted
- `formatUvodMarkdown` → replaced by generic `formatGroupedByMonth`
- Hardcoded `i.category === "world"` filters → `mapItemsToSections` handles via `itemRules`
- Special `section.id === "uvod"` branch → unified processing loop

### Parallel curator (Phase 1)

All sections curated concurrently. Filtering batches within one section remain sequential (minimal gain from parallelizing small batches).

```
Before: S1 → S2 → S3 → ... → S9 (sequential)
After:  [S1, S2, S3, S4, S5] → [S6, S7, S8, S9] (concurrency=5)
```

### Parallel generation (Phase 2)

Single generic loop dispatches all generation units concurrently:

```ts
const sectionResults = await mapConcurrent(generationUnits, async (unit, index) => {
  if (items.length === 0) return placeholder;
  if (section.renderAs === "elections") return processElections(...);
  if (section.groupBy === "month") {
    // Expand to 12 months, process in parallel
    const monthResults = await mapConcurrent(byMonth, processMonth, concurrency);
    return formatGroupedByMonth(section.name, monthResults);
  }
  // Default: prose with multi-attempt validation
  return streamAndValidateSection(...);
}, concurrency);

// Assemble in correct order
fullContent = sectionResults.sort(byIndex).map(r => r.content).join("\n\n");
```

No `if (section.id === "uvod")`. Behavior driven by schema.

### SSE streaming

Text from parallel sections streams to client as it arrives — sections appear in arbitrary order. Final `fullContent` saved to DB is in correct section order.

Frontend needs no changes — `generatedText` accumulates from `text` events, final content is ordered.

### Multi-attempt logic

Remains sequential per section (attempt N+1 depends on issues from attempt N). This is inherent and correct.

### Error handling

`mapConcurrent` propagates first error. Existing try/catch in route handles it — sets `generatingStatus: null`, sends error event. Same behavior as now, just fail-fast.

## What does NOT change

- Multi-attempt validation logic
- Curator cache mechanism
- Validator (Agent 4)
- `streamSectionDraft` / `generateText` API
- SSE event format (`sectionStart`, `attemptGraded`, `text`, `done`)
- `streamAndValidateSection` internals (returns content instead of appending to `fullContent`)
