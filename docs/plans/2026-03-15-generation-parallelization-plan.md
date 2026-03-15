# Generation Parallelization Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Parallelize chronicle generation using schema-driven processing, removing all hardcoded Úvod logic.

**Architecture:** Add `mapConcurrent` utility with per-provider concurrency limits. Drive section processing from schema fields (`renderAs`, `groupBy`) instead of hardcoded `section.id === "uvod"` branches. Parallelize curator, Úvod month processing, and section generation.

**Tech Stack:** TypeScript, Vitest, Next.js App Router, Vercel AI SDK

---

### Task 1: mapConcurrent utility

**Files:**

- Create: `src/lib/concurrent.ts`
- Create: `src/lib/__tests__/concurrent.test.ts`

**Step 1: Write the test**

```ts
// src/lib/__tests__/concurrent.test.ts
import { describe, it, expect } from "vitest";
import { mapConcurrent } from "../concurrent";

describe("mapConcurrent", () => {
  it("returns results in input order regardless of completion order", async () => {
    const delays = [30, 10, 20];
    const results = await mapConcurrent(
      delays,
      async (ms, index) => {
        await new Promise((r) => setTimeout(r, ms));
        return `item-${index}`;
      },
      3,
    );
    expect(results).toEqual(["item-0", "item-1", "item-2"]);
  });

  it("respects concurrency limit", async () => {
    let running = 0;
    let maxRunning = 0;
    const items = Array.from({ length: 10 }, (_, i) => i);

    await mapConcurrent(
      items,
      async () => {
        running++;
        maxRunning = Math.max(maxRunning, running);
        await new Promise((r) => setTimeout(r, 10));
        running--;
      },
      3,
    );

    expect(maxRunning).toBe(3);
  });

  it("propagates first error", async () => {
    await expect(
      mapConcurrent(
        [1, 2, 3],
        async (n) => {
          if (n === 2) throw new Error("boom");
          return n;
        },
        2,
      ),
    ).rejects.toThrow("boom");
  });

  it("handles empty array", async () => {
    const results = await mapConcurrent([], async () => "x", 5);
    expect(results).toEqual([]);
  });

  it("handles concurrency=1 (sequential)", async () => {
    const order: number[] = [];
    await mapConcurrent(
      [1, 2, 3],
      async (n) => {
        order.push(n);
        await new Promise((r) => setTimeout(r, 5));
      },
      1,
    );
    expect(order).toEqual([1, 2, 3]);
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npx vitest run src/lib/__tests__/concurrent.test.ts`
Expected: FAIL — module not found

**Step 3: Implement**

```ts
// src/lib/concurrent.ts

/**
 * Map over items with a concurrency limit.
 * Like Promise.all but limits how many promises run simultaneously.
 * Results are returned in input order.
 */
export async function mapConcurrent<T, R>(
  items: T[],
  fn: (item: T, index: number) => Promise<R>,
  concurrency: number,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIndex = 0;

  const worker = async () => {
    while (nextIndex < items.length) {
      const i = nextIndex++;
      results[i] = await fn(items[i], i);
    }
  };

  const workers = Array.from(
    { length: Math.min(concurrency, items.length) },
    () => worker(),
  );
  await Promise.all(workers);
  return results;
}
```

**Step 4: Run test to verify it passes**

Run: `npx vitest run src/lib/__tests__/concurrent.test.ts`
Expected: 5 tests PASS

**Step 5: Commit**

```bash
git add src/lib/concurrent.ts src/lib/__tests__/concurrent.test.ts
git commit -m "feat: add mapConcurrent utility for parallel AI calls"
```

---

### Task 2: Per-provider concurrency env vars

**Files:**

- Modify: `src/lib/env.ts`

**Step 1: Add env vars and helper**

In `src/lib/env.ts`, add to the Zod schema inside `createEnv({ server: { ... } })`:

```ts
AI_CONCURRENCY_ANTHROPIC: z.coerce.number().min(1).max(20).default(5),
AI_CONCURRENCY_OPENAI: z.coerce.number().min(1).max(20).default(8),
AI_CONCURRENCY_OLLAMA: z.coerce.number().min(1).max(5).default(1),
AI_CONCURRENCY_DEFAULT: z.coerce.number().min(1).max(20).default(3),
```

After the `env` export, add a helper function:

```ts
/**
 * Get concurrency limit for a model based on its provider prefix.
 * Model IDs have format "provider:model-name" (e.g. "anthropic:claude-sonnet-4-20250514").
 */
export function getModelConcurrency(modelId: string): number {
  const provider = modelId.split(":")[0]?.toUpperCase();
  switch (provider) {
    case "ANTHROPIC":
      return env.AI_CONCURRENCY_ANTHROPIC;
    case "OPENAI":
      return env.AI_CONCURRENCY_OPENAI;
    case "OLLAMA":
      return env.AI_CONCURRENCY_OLLAMA;
    default:
      return env.AI_CONCURRENCY_DEFAULT;
  }
}
```

**Step 2: Type check**

Run: `npx tsc --noEmit`
Expected: 0 errors

**Step 3: Commit**

```bash
git add src/lib/env.ts
git commit -m "feat: add per-provider AI concurrency configuration"
```

---

### Task 3: Schema + types — add renderAs, groupBy, itemRules to children

**Files:**

- Modify: `src/infrastructure/ai/prompts/chronicle-draft.ts` (ChronicleSection type, lines 178-196)
- Modify: `src/infrastructure/ai/default-sections.json`

**Step 1: Update ChronicleSection type**

In `src/infrastructure/ai/prompts/chronicle-draft.ts`, add two optional fields to the `ChronicleSection` interface (after `children`):

```ts
export interface ChronicleSection {
  id: string;
  name: string;
  description: string;
  itemRules: { type: string; category?: string | null; tag?: string }[];
  includeContext?: boolean;
  keyTerms?: string[];
  exemplars?: { quote: string; purpose: string }[];
  typicalPhrases?: string[];
  lengthGuidance?: string;
  children?: ChronicleSection[];
  /** How to render this section: "month-list" (JSON events per month), "elections" (structured + prose), "prose" (default, free-form draft). */
  renderAs?: "month-list" | "elections" | "prose";
  /** If set, items are grouped by this dimension and sub-tasks run in parallel. */
  groupBy?: "month";
}
```

**Step 2: Update default-sections.json**

Replace the Úvod `children` array (lines 21-54) with children that have `itemRules`, `renderAs`, and `groupBy`:

```json
"children": [
  {
    "id": "uvod-svet",
    "name": "Hlavní světové události",
    "description": "Chronologický přehled nejvýznamnějších světových událostí po měsících.",
    "keyTerms": [],
    "renderAs": "month-list",
    "groupBy": "month",
    "itemRules": [
      { "type": "fact", "category": "world" },
      { "type": "event", "tag": "svet" }
    ],
    "children": []
  },
  {
    "id": "uvod-cr",
    "name": "Hlavní události v České republice",
    "description": "Chronologický přehled významných celostátních událostí po měsících.",
    "keyTerms": [],
    "renderAs": "month-list",
    "groupBy": "month",
    "itemRules": [
      { "type": "fact", "category": "national" },
      { "type": "fact", "category": "politics" },
      { "type": "event", "tag": "republika" }
    ],
    "children": []
  },
  {
    "id": "uvod-kraj",
    "name": "Hlavní události v kraji",
    "description": "Přehled krajských událostí relevantních pro obec.",
    "keyTerms": [],
    "renderAs": "month-list",
    "groupBy": "month",
    "itemRules": [
      { "type": "fact", "category": "regional" },
      { "type": "event", "tag": "kraj" }
    ],
    "children": []
  },
  {
    "id": "uvod-volby",
    "name": "Volby",
    "description": "Přehled voleb konaných v daném roce, volební účast a výsledky na úrovni obce.",
    "keyTerms": [],
    "renderAs": "elections",
    "itemRules": [
      { "type": "event", "category": "volby" },
      { "type": "statistic", "category": "volby" }
    ],
    "children": []
  }
]
```

Also remove the Úvod parent's `itemRules` that are now covered by children (keep only geography/other that don't belong to any child):

```json
{
  "id": "uvod",
  "name": "Úvod",
  "description": "Úvodní sekce zasazující obec do kontextu daného roku.",
  "keyTerms": [],
  "itemRules": [
    { "type": "fact", "category": "geography" },
    { "type": "fact", "category": "other" }
  ],
  "includeContext": true,
  "children": [ ... ]
}
```

Add `groupBy: "month"` to these existing sections:

- `cinnost-zastupitelstva` (child of `obecni-zalezitosti`, line ~86-92)
- `verejny-zivot` (top-level, line ~137-153)
- `pocasi` (top-level, line ~154-161)

Example for `verejny-zivot`:

```json
{
  "id": "verejny-zivot",
  "name": "Veřejný život v obci",
  "description": "Chronologický přehled společenských a kulturních akcí po měsících.",
  "keyTerms": [],
  "groupBy": "month",
  "itemRules": [ ... ],
  "children": []
}
```

**Step 3: Type check**

Run: `npx tsc --noEmit`
Expected: 0 errors (new fields are optional, JSON is `as ChronicleSection[]`)

**Step 4: Commit**

```bash
git add src/infrastructure/ai/prompts/chronicle-draft.ts src/infrastructure/ai/default-sections.json
git commit -m "feat: add renderAs, groupBy, itemRules to chronicle section schema"
```

---

### Task 4: Remove UvodSubsection hardcoding from frontend + validator

**Files:**

- Modify: `src/components/chronicle/chronicle-wizard.tsx` (lines 20, 30, 99-115)
- Modify: `src/components/chronicle/steps/data-review-step.tsx` (lines 29, 386-410)
- Modify: `src/components/chronicle/steps/generate-step.tsx` (lines 21-26, 49-51, 187-197, 260-283, 573-593)
- Modify: `src/application/validators/chronicle-entry.ts` (lines 44-46)

**Step 1: Remove UvodSubsection type from wizard**

In `src/components/chronicle/chronicle-wizard.tsx`:

- Delete line 20: `export type UvodSubsection = "world" | "national" | "regional" | "elections";`
- In `ChronicleWizardData` (lines 22-31): remove `availableUvodSubsections: UvodSubsection[];` (line 30)
- In the initial state (around line 44-55): remove `availableUvodSubsections: []`
- In `handlePreparationSkip` (lines 99-115): remove the entire `availableUvodSubsections` detection block and its assignment to state
- In `handlePreparationComplete` callback: remove `availableUvodSubsections` from the state update

**Step 2: Update data-review-step**

In `src/components/chronicle/steps/data-review-step.tsx`:

- Remove the `import type { UvodSubsection }` (line 29)
- In the `onConfirm` callback signature and calls: remove the `availableUvodSubsections` parameter
- Remove lines 386-410 that compute `availableUvodSubsections`

**Step 3: Update generate-step**

In `src/components/chronicle/steps/generate-step.tsx`:

- Delete `UVOD_SUBSECTION_LABELS` (lines 21-26)
- Remove `import type { UvodSubsection }` if present
- Remove `selectedUvodSubs` state (lines 49-51)
- Remove the toggle handler (lines 187-197)
- Remove the Úvod subsection checkboxes rendering (lines 573-593)
- In the request body (lines 260-283): remove `uvodSubsections` field — section children are controlled by `sectionIds` which already includes child IDs

The section checkboxes in generate-step already render section children (each section's children are shown as checkboxes). Úvod children (`uvod-svet`, `uvod-cr`, etc.) will appear automatically as child checkboxes under "Úvod" — no special code needed since they're in the schema.

**Step 4: Update validator**

In `src/application/validators/chronicle-entry.ts`:

- Delete the `uvodSubsections` field from `generateDraftSchema` (lines 44-46)

**Step 5: Type check**

Run: `npx tsc --noEmit`
Expected: 0 errors

**Step 6: Commit**

```bash
git add src/components/chronicle/chronicle-wizard.tsx src/components/chronicle/steps/data-review-step.tsx src/components/chronicle/steps/generate-step.tsx src/application/validators/chronicle-entry.ts
git commit -m "refactor: remove hardcoded UvodSubsection, use schema-driven children"
```

---

### Task 5: Parallelize curator phase

**Files:**

- Modify: `src/app/api/chronicle/generate/route.ts` (lines 609-735 — curator loop)

**Step 1: Import mapConcurrent**

At top of `src/app/api/chronicle/generate/route.ts`, add:

```ts
import { mapConcurrent } from "@/lib/concurrent";
import { getModelConcurrency } from "@/lib/env";
```

**Step 2: Get concurrency at start of generation**

After `prepared` is resolved (around line 116), add:

```ts
const concurrency = getModelConcurrency(prepared.modelId);
```

**Step 3: Replace sequential curator loop with mapConcurrent**

Replace the sequential `for (const sec of sectionsToCurate)` block (lines 609-699) with:

```ts
const newCuratedSections = await mapConcurrent(
  sectionsToCurate,
  async (sec) => {
    checkAborted();
    const matchedIds = new Set<string>();

    // Filter batches sequentially within section
    for (let i = 0; i < itemsForCurator.length; i += CURATOR_BATCH_SIZE) {
      checkAborted();
      const batch = itemsForCurator.slice(i, i + CURATOR_BATCH_SIZE);
      const batchNum = Math.floor(i / CURATOR_BATCH_SIZE) + 1;
      controller.enqueue(
        encoder.encode(
          `data: ${JSON.stringify({ curatingSection: `Hledám data pro sekci „${sec.name}" (dávka ${batchNum}/${batchCount})` })}\n\n`,
        ),
      );

      const prompt = buildFilteringPrompt(
        sec.name,
        sec.description,
        batch,
        parsed.data.year,
      );
      if (isDev) {
        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({ prompt, agent: `Kurátor/Filtrování (${sec.name}, dávka ${batchNum}/${batchCount})`, timestamp: new Date().toISOString() })}\n\n`,
          ),
        );
      }
      const result = await generateText({
        model: registry.languageModel(prepared.modelId as any),
        prompt,
        maxOutputTokens: 2048,
      });
      totalTokens += result.usage?.totalTokens ?? 0;
      for (const id of parseFilteringResponse(result.text)) {
        matchedIds.add(id);
      }
    }

    const assignedItems = [...matchedIds]
      .map((id) => curatorItemById.get(id))
      .filter((item): item is CuratorItem => item !== undefined);

    // Clean matched items
    checkAborted();
    controller.enqueue(
      encoder.encode(
        `data: ${JSON.stringify({ curatingSection: `Čistím data pro sekci „${sec.name}" (${assignedItems.length} položek)` })}\n\n`,
      ),
    );

    if (assignedItems.length === 0) {
      return {
        sectionId: sec.id,
        selectedItems: [],
        missingDataWarnings: [],
      } as CuratedSection;
    }

    const cleanPrompt = buildCleaningPrompt(
      sec.name,
      sec.description,
      assignedItems,
      parsed.data.year,
    );
    if (isDev) {
      controller.enqueue(
        encoder.encode(
          `data: ${JSON.stringify({ prompt: cleanPrompt, agent: `Kurátor/Čištění (${sec.name})`, timestamp: new Date().toISOString() })}\n\n`,
        ),
      );
    }
    const cleanResult = await generateText({
      model: registry.languageModel(prepared.modelId as any),
      prompt: cleanPrompt,
      maxOutputTokens: 4096,
    });
    totalTokens += cleanResult.usage?.totalTokens ?? 0;
    return parseCleaningResponse(cleanResult.text, sec.id);
  },
  concurrency,
);

curatedSections.push(...newCuratedSections);
```

**Step 4: Type check**

Run: `npx tsc --noEmit`
Expected: 0 errors

**Step 5: Commit**

```bash
git add src/app/api/chronicle/generate/route.ts
git commit -m "feat: parallelize curator phase with mapConcurrent"
```

---

### Task 6: Refactor generation loop — schema-driven, parallel

This is the biggest task. It replaces the hardcoded `if (section.id === "uvod")` branch with a generic loop driven by `renderAs` and `groupBy`.

**Files:**

- Modify: `src/app/api/chronicle/generate/route.ts` (lines 940-1227 — main generation loop)
- Modify: `src/infrastructure/ai/prompts/chronicle-draft.ts` (replace `formatUvodMarkdown` with generic formatter)

**Step 1: Add generic month formatter in chronicle-draft.ts**

Replace `formatUvodMarkdown` and its `UvodData` interface with a generic formatter. Keep `formatUvodMarkdown` temporarily as a deprecated wrapper if needed, but the new function is:

```ts
/**
 * Format month-grouped events into markdown with a section heading.
 */
export function formatMonthListMarkdown(
  heading: string,
  months: { monthIndex: number; events: ChronicleEvent[] }[],
): string {
  const sorted = [...months].sort((a, b) => a.monthIndex - b.monthIndex);
  const lines: string[] = [`## ${heading}\n`];

  for (const { monthIndex, events } of sorted) {
    if (events.length === 0) continue;
    const monthName = MONTH_NAMES[monthIndex];
    lines.push(
      `### ${monthName.charAt(0).toUpperCase() + monthName.slice(1)}\n`,
    );
    for (const event of events) {
      const d = new Date(event.date);
      const day = d.getDate();
      const genitive = GENITIVE_MONTHS[d.getMonth()] ?? "";
      lines.push(`**${day}. ${genitive}** ${event.text}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

/**
 * Format structured election data into markdown.
 */
export function formatElectionsMarkdown(
  heading: string,
  data: ElectionsData,
): string {
  const lines: string[] = [`## ${heading}\n`];
  if (data.general) {
    lines.push(data.general, "");
  }
  for (const election of data.elections) {
    lines.push(`### ${election.title}\n`);
    if (election.participation) {
      lines.push(election.participation, "");
    }
    if (election.results && election.results.length > 0) {
      lines.push("| Strana | Hlasy | % |");
      lines.push("|--------|------:|--:|");
      for (const party of election.results) {
        lines.push(
          `| ${party.name} | ${party.votes.toLocaleString("cs-CZ")} | ${party.percentage.toFixed(2)}% |`,
        );
      }
      lines.push("");
    }
  }
  return lines.join("\n");
}
```

Delete `UvodData` interface, `formatUvodMarkdown` function, and the local `formatElections` / `formatCategory` closures inside it.

**Step 2: Refactor generation loop in route.ts**

Replace the entire `for (const unit of generationUnits)` loop (lines 941-1227) with:

```ts
// Helper: group items by month (0-11)
const groupItemsByMonth = (items: typeof sectionItems) => {
  const map = new Map<number, typeof items>();
  for (const item of items) {
    const month = item.date ? new Date(item.date).getMonth() : 0;
    if (!map.has(month)) map.set(month, []);
    map.get(month)!.push(item);
  }
  return [...map.entries()].sort(([a], [b]) => a - b);
};

// Helper: process month-list child (JSON events per month, parallel)
const processMonthList = async (
  section: ChronicleSection,
  items: typeof sectionItems,
): Promise<string> => {
  const byMonth = groupItemsByMonth(items);
  const monthResults = await mapConcurrent(
    byMonth,
    async ([monthIndex, monthItems]) => {
      const monthName = MONTH_NAMES[monthIndex];
      controller.enqueue(
        encoder.encode(
          `data: ${JSON.stringify({ sectionStart: `Generuji text: ${section.name}, ${monthName}`, itemCount: monthItems.length })}\n\n`,
        ),
      );
      const prompt = buildMonthEventsPrompt(
        prepared.aiInput.year,
        monthName,
        section.name,
        monthItems.map((i) => ({ title: i.title, date: i.date })),
      );
      if (isDev) {
        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({ prompt, agent: `Události (${section.name}, ${monthName})`, timestamp: new Date().toISOString() })}\n\n`,
          ),
        );
      }
      const result = await generateText({
        model: registry.languageModel(prepared.modelId as any),
        prompt,
        maxOutputTokens: 2048,
      });
      totalTokens += result.usage?.totalTokens ?? 0;
      return { monthIndex, events: parseEventsJson(result.text) };
    },
    concurrency,
  );
  return formatMonthListMarkdown(section.name, monthResults);
};

// Helper: process elections child
const processElections = async (
  section: ChronicleSection,
  items: typeof sectionItems,
): Promise<string> => {
  controller.enqueue(
    encoder.encode(
      `data: ${JSON.stringify({ sectionStart: `Generuji text: ${section.name}`, itemCount: items.length })}\n\n`,
    ),
  );

  const wikiMentions = items.filter((i) => i.type !== "statistic");
  const csuResults = items.filter(
    (i) => i.type === "statistic" && i.category === "volby",
  );

  const generalPrompt = buildElectionsGeneralPrompt(
    prepared.aiInput.municipalityName,
    prepared.aiInput.year,
    wikiMentions.map((i) => i.title),
    csuResults.map((i) => i.title),
  );
  if (isDev) {
    controller.enqueue(
      encoder.encode(
        `data: ${JSON.stringify({ prompt: generalPrompt, agent: `Volby (${section.name})`, timestamp: new Date().toISOString() })}\n\n`,
      ),
    );
  }
  const generalResult = await generateText({
    model: registry.languageModel(prepared.modelId as any),
    prompt: generalPrompt,
    maxOutputTokens: 1024,
  });
  totalTokens += generalResult.usage?.totalTokens ?? 0;

  type TopParty = { name: string; votes: number; percentage: number };
  const electionsData: ElectionsData = {
    general: generalResult.text.trim(),
    elections: csuResults.map((item) => {
      const meta = (item as Record<string, unknown>).metadata as
        | Record<string, unknown>
        | undefined;
      const topParties = Array.isArray(meta?.topParties)
        ? (meta.topParties as TopParty[])
        : null;
      return {
        title: item.title,
        participation: meta
          ? `Volební účast byla ${meta.validVotes ?? "?"} osob tj. ${meta.turnoutPercent ?? "?"}% oprávněných voličů.`
          : null,
        results: topParties,
      };
    }),
  };
  return formatElectionsMarkdown(section.name, electionsData);
};

// Main parallel generation loop
const sectionResults = await mapConcurrent(
  generationUnits,
  async (unit, index) => {
    checkAborted();
    const { section } = unit;

    // Get items for this section
    const curatedSection = curatedMap.get(section.id);
    const curatedItems = curatedSection?.selectedItems ?? [];
    const fallbackItems = (() => {
      const own = sectionItemsMap.get(section.id) ?? [];
      return own.length > 0
        ? own
        : (sectionItemsMap.get(unit.parentId ?? section.id) ?? []);
    })();

    const sectionItems =
      curatedItems.length > 0
        ? curatedItems.map((ci) => {
            const original = itemById.get(ci.itemId);
            return {
              title: original?.title ?? ci.relevanceNote,
              content: ci.cleanedContent,
              type: original?.type ?? ("fact" as const),
              date: original?.date ?? null,
              category: original?.category ?? null,
              tags: original?.tags ?? [],
              metadata: original?.metadata ?? null,
            };
          })
        : fallbackItems;

    // No data → placeholder
    if (sectionItems.length === 0) {
      const placeholder = buildSectionPlaceholder(
        section.name,
        prepared.aiInput.year,
      );
      controller.enqueue(
        encoder.encode(`data: ${JSON.stringify({ text: placeholder })}\n\n`),
      );
      return { index, content: placeholder };
    }

    // Dispatch based on renderAs + groupBy
    let content: string;

    if (section.renderAs === "elections") {
      content = await processElections(section, sectionItems);
      controller.enqueue(
        encoder.encode(
          `data: ${JSON.stringify({ text: "\n\n" + content })}\n\n`,
        ),
      );
    } else if (
      section.groupBy === "month" &&
      section.renderAs === "month-list"
    ) {
      content = await processMonthList(section, sectionItems);
      controller.enqueue(
        encoder.encode(
          `data: ${JSON.stringify({ text: "\n\n" + content })}\n\n`,
        ),
      );
    } else if (section.groupBy === "month") {
      // Month-grouped prose sections (verejny-zivot, pocasi, cinnost-zastupitelstva)
      // Group items by month, generate prose for each month, then combine
      const byMonth = groupItemsByMonth(sectionItems);
      const monthParts: string[] = [];
      // Process months sequentially within section (prose benefits from context continuity)
      for (const [monthIndex, monthItems] of byMonth) {
        const monthName = MONTH_NAMES[monthIndex];
        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({ sectionStart: `Generuji text: ${section.name}, ${monthName}`, itemCount: monthItems.length })}\n\n`,
          ),
        );
        const itemsForPrompt = monthItems.map((item) => ({
          title: item.title,
          content: item.content,
          type: item.type,
          date: item.date,
          category: item.category,
        }));
        const monthContent = await generateSection(
          {
            municipalityName: prepared.aiInput.municipalityName,
            year: prepared.aiInput.year,
            period: prepared.aiInput.period,
            sectionName: `${section.name} — ${monthName}`,
            sectionDescription: section.description,
            items: itemsForPrompt,
            municipalityContext: section.includeContext
              ? prepared.municipalityContext
              : null,
            styleReference: prepared.aiInput.styleReference,
            instructions: prepared.aiInput.instructions,
            sectionExemplars: section.exemplars,
            sectionTypicalPhrases: section.typicalPhrases,
            sectionLengthGuidance: section.lengthGuidance,
          },
          `${section.name} — ${monthName}`,
        );
        monthParts.push(monthContent);
      }
      content = monthParts.join("\n\n");
    } else {
      // Default: prose section with multi-attempt validation
      const itemsForPrompt = sectionItems.map((item) => ({
        title: item.title,
        content: item.content,
        type: item.type,
        date: item.date,
        category: item.category,
      }));

      // streamAndValidateSection now returns content instead of appending to fullContent
      const attempts: { content: string; grade: number; issues: string[] }[] =
        [];
      let previousIssues: string[] = [];

      for (let attempt = 0; attempt < GENERATION_ATTEMPTS; attempt++) {
        checkAborted();
        const attemptInput =
          attempt === 0
            ? {
                municipalityName: prepared.aiInput.municipalityName,
                year: prepared.aiInput.year,
                period: prepared.aiInput.period,
                sectionName: section.name,
                sectionDescription: section.description,
                items: itemsForPrompt,
                municipalityContext: section.includeContext
                  ? prepared.municipalityContext
                  : null,
                styleReference: prepared.aiInput.styleReference,
                instructions: prepared.aiInput.instructions,
                sectionExemplars: section.exemplars,
                sectionTypicalPhrases: section.typicalPhrases,
                sectionLengthGuidance: section.lengthGuidance,
              }
            : {
                municipalityName: prepared.aiInput.municipalityName,
                year: prepared.aiInput.year,
                period: prepared.aiInput.period,
                sectionName: section.name,
                sectionDescription: section.description,
                items: itemsForPrompt,
                municipalityContext: section.includeContext
                  ? prepared.municipalityContext
                  : null,
                styleReference: prepared.aiInput.styleReference,
                instructions: [
                  prepared.aiInput.instructions ?? "",
                  `DŮLEŽITÉ — Předchozí verze textu obsahovala tyto problémy, které MUSÍŠ opravit:`,
                  ...previousIssues.map((issue, i) => `${i + 1}. ${issue}`),
                  `Piš STRIKTNĚ jen na základě poskytnutých dat. ŽÁDNÉ domýšlení ani fabulace.`,
                ].join("\n"),
                sectionExemplars: section.exemplars,
                sectionTypicalPhrases: section.typicalPhrases,
                sectionLengthGuidance: section.lengthGuidance,
              };

        const attemptLabel =
          attempt === 0
            ? section.name
            : `${section.name} (pokus ${attempt + 1})`;

        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({ sectionStart: `Generuji text: ${attemptLabel}`, itemCount: sectionItems.length })}\n\n`,
          ),
        );

        const attemptContent = await generateSection(
          attemptInput,
          attemptLabel,
        );
        const validation = await validateSection(
          section.name,
          attemptContent,
          sectionItems.map((item) => ({
            title: item.title,
            content: item.content ?? null,
            date: item.date,
          })),
        );

        attempts.push({
          content: attemptContent,
          grade: validation.grade,
          issues: validation.issues,
        });

        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({
              attemptGraded: {
                section: section.name,
                attempt: attempt + 1,
                totalAttempts: GENERATION_ATTEMPTS,
                grade: validation.grade,
                issues: validation.issues,
              },
            })}\n\n`,
          ),
        );

        if (validation.grade === 1) break;
        previousIssues = validation.issues;
      }

      const best = attempts.reduce((a, b) => (a.grade <= b.grade ? a : b));
      content = best.content;
    }

    return { index, content };
  },
  concurrency,
);

// Assemble fullContent in correct section order
fullContent = sectionResults
  .sort((a, b) => a.index - b.index)
  .map((r) => r.content)
  .join("\n\n");
```

**Step 3: Remove old Úvod-specific code**

In the same file, delete:

- The old `processCategory` helper (lines 1055-1094)
- The old Úvod branch with `worldByMonth`, `nationalByMonth`, etc. (lines 1003-1192)
- The old `streamAndValidateSection` closure if now inlined
- Remove `uvodSubsections` from `parsed.data` usage (search for all references)

**Step 4: Update `countExpectedSteps`**

Refactor to use the same schema-driven logic:

```ts
const countExpectedSteps = (): number => {
  let steps = 0;
  for (const unit of generationUnits) {
    const section = unit.section;
    const items = sectionItemsMap.get(section.id) ?? [];

    if (section.renderAs === "elections") {
      steps += 1;
    } else if (section.groupBy === "month") {
      const months = new Set<number>();
      for (const item of items) {
        months.add(item.date ? new Date(item.date).getMonth() : 0);
      }
      steps += months.size;
    } else {
      steps += GENERATION_ATTEMPTS * 2;
    }
  }
  return steps;
};
```

**Step 5: Update generationUnits expansion**

The current `generationUnits` expansion (lines 370-397) has a special case for `section.id === "uvod"`. Remove it — Úvod children are now handled like any other section's children:

```ts
const generationUnits: GenerationUnit[] = [];
for (const section of sections) {
  if (section.children?.length) {
    const selectedChildren = hasIdFilter
      ? section.children.filter((c) => selectedIdSet.has(c.id))
      : section.children;
    if (selectedChildren.length > 0) {
      for (const child of selectedChildren) {
        generationUnits.push({ section: child, parentId: section.id });
      }
    } else {
      generationUnits.push({ section });
    }
  } else {
    generationUnits.push({ section });
  }
}
```

**Step 6: Clean up imports**

Remove unused imports from route.ts:

- `UvodData` type import (if present)
- `formatUvodMarkdown` import
- Any other now-unused imports

Add new imports:

- `formatMonthListMarkdown`, `formatElectionsMarkdown` from chronicle-draft

**Step 7: Type check**

Run: `npx tsc --noEmit`
Expected: 0 errors

**Step 8: Commit**

```bash
git add src/app/api/chronicle/generate/route.ts src/infrastructure/ai/prompts/chronicle-draft.ts
git commit -m "feat: schema-driven parallel generation, remove hardcoded Úvod logic"
```

---

### Task 7: Verify and clean up

**Step 1: Full type check**

Run: `npx tsc --noEmit`

**Step 2: Run existing tests**

Run: `npx vitest run`

**Step 3: Search for any remaining hardcoded references**

Search for: `"world"`, `"national"`, `"regional"`, `UvodSubsection`, `uvodSubsections`, `availableUvodSubsections`, `UVOD_SUBSECTION_LABELS`, `formatUvodMarkdown`, `section.id === "uvod"`

Fix any remaining references.

**Step 4: Commit any final cleanups**

```bash
git add -A
git commit -m "chore: clean up remaining hardcoded Úvod references"
```
