# AI Curator Agent — Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Replace rule-based item-to-section mapping with an AI curator that semantically selects, cleans, and curates knowledge items per chronicle section.

**Architecture:** Per-section AI call selects relevant items from ALL knowledge items, cleans boilerplate from content, and flags missing data. Results cached in `chroniclePreparation.curatedData` with hash-based invalidation.

**Tech Stack:** TypeScript, Drizzle ORM (JSONB), Vercel AI SDK (`generateText`), Next.js API routes, SSE streaming

---

### Task 1: Add `curatedData` to DB schema, entity, and repository

**Files:**

- Modify: `src/infrastructure/database/schema/chronicle-preparations.ts`
- Modify: `src/domain/entities/chronicle-preparation.ts`
- Modify: `src/domain/repositories/chronicle-preparation-repository.ts`
- Modify: `src/infrastructure/database/repositories/chronicle-preparation-repository-impl.ts`

**What to do:**

1. In `src/domain/entities/chronicle-preparation.ts`, add the curator types and update the entity:

```typescript
export interface CuratedItem {
  itemId: string;
  cleanedContent: string;
  relevanceNote: string;
}

export interface CuratedSection {
  sectionId: string;
  selectedItems: CuratedItem[];
  missingDataWarnings: string[];
}

export interface CuratedData {
  sections: CuratedSection[];
  curatedAt: string;
  itemsHash: string;
}

// Add to ChroniclePreparation interface:
//   curatedData: CuratedData | null;
```

2. In `src/infrastructure/database/schema/chronicle-preparations.ts`, add column:

```typescript
curatedData: jsonb("curated_data").$type<CuratedData>(),
```

Import `CuratedData` from the entity file.

3. In `src/domain/repositories/chronicle-preparation-repository.ts`, add `curatedData` to the `Partial<Pick<...>>` in `update()`:

```typescript
update(
  id: string,
  data: Partial<Pick<ChroniclePreparation, "sectionCoverage" | "chatHistory" | "status" | "curatedData">>,
): Promise<ChroniclePreparation>;
```

4. The repository implementation should work automatically since it uses Drizzle's partial update.

5. Run `yarn db:push` to push the schema change.

6. Run `npx tsc --noEmit` to verify.

---

### Task 2: Create curator prompt builder and JSON parser

**Files:**

- Modify: `src/infrastructure/ai/prompts/chronicle-draft.ts`

**What to do:**

Add two exported functions at the end of the file (before the Uvod section):

1. `buildCuratorPrompt(sectionName, sectionDescription, items, year)`:

```typescript
export function buildCuratorPrompt(
  sectionName: string,
  sectionDescription: string,
  items: {
    id: string;
    title: string;
    content: string | null;
    type: string;
    category: string | null;
    tags?: string[];
    date: Date | string | null;
  }[],
  year: number,
): string {
  const itemsText = items
    .map((item) => {
      const dateStr = item.date
        ? new Date(item.date).toISOString().slice(0, 10)
        : "bez data";
      const content = item.content ? item.content.substring(0, 500) : "";
      return `[${item.id}] ${dateStr} | ${item.type}/${item.category ?? "?"} | ${item.title}${content ? `\n  ${content}` : ""}${item.tags?.length ? ` | tagy: ${item.tags.join(", ")}` : ""}`;
    })
    .join("\n\n");

  return `Jsi kurátor dat pro obecní kroniku. Tvým úkolem je vybrat a připravit podklady pro sekci "${sectionName}".

POPIS SEKCE: ${sectionDescription}

ROK KRONIKY: ${year}

VŠECHNY DOSTUPNÉ POLOŽKY:
${itemsText}

TVŮJ ÚKOL:
1. Vyber POUZE položky, které přímo patří do sekce "${sectionName}" za rok ${year}.
2. U každé vybrané položky vyčisti obsah:
   - Odstraň patičky webových stránek, copyright, navigaci, "Zde k nahlédnutí" apod.
   - Odstraň duplicitní informace (pokud titulek = obsah, ponech jen titulek).
   - Přeformátuj čísla a data do čitelné podoby.
   - Zachovej všechna fakta, čísla a jména beze změn.
3. Upozorni na chybějící informace typické pro tuto sekci.

PRAVIDLA VÝBĚRU:
- Vyber POUZE položky relevantní pro "${sectionName}". Nepatřící položky přeskoč.
- Položky z jiných let než ${year} ignoruj (kromě kontextových faktů platných pro ${year}).
- Pokud žádná položka neodpovídá, vrať prázdné pole selectedItems.

Odpověz POUZE validním JSON objektem, žádný markdown, žádný komentář:
{
  "selectedItems": [
    {
      "itemId": "id-položky",
      "cleanedContent": "Vyčištěný a naformátovaný obsah položky.",
      "relevanceNote": "Proč patří do této sekce (1 věta)."
    }
  ],
  "missingDataWarnings": [
    "Popis chybějící informace typické pro tuto sekci."
  ]
}`;
}
```

2. `parseCuratorResponse(text)`:

````typescript
export function parseCuratorResponse(
  text: string,
  sectionId: string,
): CuratedSection {
  let cleaned = text.trim();
  if (cleaned.startsWith("```")) {
    cleaned = cleaned.replace(/^```(?:json)?\n?/, "").replace(/\n?```$/, "");
  }
  try {
    const parsed = JSON.parse(cleaned) as {
      selectedItems?: unknown[];
      missingDataWarnings?: unknown[];
    };
    return {
      sectionId,
      selectedItems: Array.isArray(parsed.selectedItems)
        ? parsed.selectedItems.filter(
            (item): item is CuratedItem =>
              typeof item === "object" &&
              item !== null &&
              typeof (item as CuratedItem).itemId === "string" &&
              typeof (item as CuratedItem).cleanedContent === "string" &&
              typeof (item as CuratedItem).relevanceNote === "string",
          )
        : [],
      missingDataWarnings: Array.isArray(parsed.missingDataWarnings)
        ? parsed.missingDataWarnings.filter(
            (w): w is string => typeof w === "string",
          )
        : [],
    };
  } catch {
    return { sectionId, selectedItems: [], missingDataWarnings: [] };
  }
}
````

Import `CuratedSection` and `CuratedItem` from the entity file.

Run `npx tsc --noEmit` to verify.

---

### Task 3: Create items hash utility

**Files:**

- Modify: `src/infrastructure/ai/prompts/chronicle-draft.ts`

**What to do:**

Add a function to compute a deterministic hash of knowledge items:

```typescript
export function computeItemsHash(
  items: { id: string; updatedAt?: Date | string | null }[],
): string {
  const sorted = [...items].sort((a, b) => a.id.localeCompare(b.id));
  const payload = sorted
    .map(
      (i) =>
        `${i.id}:${i.updatedAt ? new Date(i.updatedAt).toISOString() : ""}`,
    )
    .join("|");
  // Simple hash — no crypto needed, just change detection
  let hash = 0;
  for (let i = 0; i < payload.length; i++) {
    const char = payload.charCodeAt(i);
    hash = ((hash << 5) - hash + char) | 0;
  }
  return hash.toString(36);
}
```

Run `npx tsc --noEmit` to verify.

---

### Task 4: Integrate curator into generate route

This is the main integration task. Replace `mapItemsToSections()` with curator output in the generate route.

**Files:**

- Modify: `src/app/api/chronicle/generate/route.ts`

**What to do:**

After the `allSections` and `sections` are resolved (around line 291), replace the `mapItemsToSections` call and section item lookup with curator logic:

1. Add imports at the top:

```typescript
import {
  // ... existing imports ...
  buildCuratorPrompt,
  parseCuratorResponse,
  computeItemsHash,
} from "@/infrastructure/ai/prompts/chronicle-draft";
import type {
  CuratedData,
  CuratedSection,
} from "@/domain/entities/chronicle-preparation";
```

2. After resolving sections (~line 294), replace the `mapItemsToSections` block with:

```typescript
// --- Curator: select and clean items per section ---
const allKnowledgeItems =
  await container.knowledgeItemRepository.findByMunicipality(municipalityId);
const yearKnowledgeItems = allKnowledgeItems.filter((i) => {
  if (!i.date) return true;
  return Math.abs(i.date.getFullYear() - parsed.data.year) <= 2;
});

const itemsHash = computeItemsHash(yearKnowledgeItems);

// Check cache
let curatedData: CuratedData | null = null;
const preparation = parsed.data.preparationId
  ? await container.chroniclePreparationRepository.findById(
      parsed.data.preparationId,
    )
  : null;

if (
  preparation?.curatedData &&
  preparation.curatedData.itemsHash === itemsHash
) {
  curatedData = preparation.curatedData;
} else {
  // Run curator per section
  const curatedSections: CuratedSection[] = [];

  const itemsForCurator = yearKnowledgeItems.map((i) => ({
    id: i.id,
    title: i.title,
    content: i.content,
    type: i.type,
    category: i.category,
    tags: i.tags,
    date: i.date,
  }));

  for (const section of sections) {
    // Send SSE event for curator progress
    // (inside the stream — see step 5 below)

    const prompt = buildCuratorPrompt(
      section.name,
      section.description,
      itemsForCurator,
      parsed.data.year,
    );

    const result = await generateText({
      model: registry.languageModel(prepared.modelId as any),
      prompt,
      maxOutputTokens: 4096,
    });

    const curated = parseCuratorResponse(result.text, section.id);
    curatedSections.push(curated);

    // Also curate children
    if (section.children?.length) {
      for (const child of section.children) {
        const childPrompt = buildCuratorPrompt(
          child.name,
          child.description,
          itemsForCurator,
          parsed.data.year,
        );
        const childResult = await generateText({
          model: registry.languageModel(prepared.modelId as any),
          prompt: childPrompt,
          maxOutputTokens: 4096,
        });
        curatedSections.push(parseCuratorResponse(childResult.text, child.id));
      }
    }
  }

  curatedData = {
    sections: curatedSections,
    curatedAt: new Date().toISOString(),
    itemsHash,
  };

  // Save cache
  if (preparation) {
    await container.chroniclePreparationRepository.update(preparation.id, {
      curatedData,
    });
  }
}

// Build a lookup: sectionId → curated items with full content for the writing AI
const curatedMap = new Map<string, CuratedSection>();
for (const cs of curatedData.sections) {
  curatedMap.set(cs.sectionId, cs);
}

// Also keep the old mapItemsToSections as fallback (for sections the curator returned empty)
const sectionItemsMap = mapItemsToSections(
  prepared.aiInput.knowledgeItems,
  allSections,
);
```

3. In the generation loop, when building `sectionItems` for each unit (~line 492), prefer curated items:

```typescript
// Replace the existing sectionItems lookup with:
const curatedSection = curatedMap.get(section.id);
const curatedItems = curatedSection?.selectedItems ?? [];

// If curator found items, use them; otherwise fall back to rule-based
const sectionItems = curatedItems.length > 0
  ? curatedItems.map((ci) => {
      // Find original item for metadata (date, type, category, tags)
      const original = prepared.aiInput.knowledgeItems.find(
        (ki) => ki.title === ci.itemId || /* match by some ID */
      );
      return {
        title: ci.relevanceNote,
        content: ci.cleanedContent,
        type: original?.type ?? "fact",
        date: original?.date ?? null,
        category: original?.category ?? null,
        tags: original?.tags,
      };
    })
  : (sectionItemsMap.get(section.id) ?? []);
```

**Important**: The curator's `selectedItems[].itemId` must match knowledge item IDs. The `prepared.aiInput.knowledgeItems` don't have IDs — they're stripped during `prepareChronicleGeneration`. We need to pass item IDs through or use a separate lookup.

**Solution**: Load items directly from DB (which we already do for `yearKnowledgeItems`) and build an `idMap`:

```typescript
const itemById = new Map(yearKnowledgeItems.map((i) => [i.id, i]));
```

Then when converting curated items for the writing prompt:

```typescript
const sectionItems =
  curatedItems.length > 0
    ? curatedItems.map((ci) => {
        const original = itemById.get(ci.itemId);
        return {
          title: original?.title ?? ci.relevanceNote,
          content: ci.cleanedContent,
          type: original?.type ?? "fact",
          date: original?.date ?? null,
          category: original?.category ?? null,
          tags: original?.tags ?? [],
        };
      })
    : fallbackItems;
```

4. Send missing data warnings via SSE after curator completes:

```typescript
const warnings = curatedData.sections.flatMap((cs) =>
  cs.missingDataWarnings.map((w) => ({ section: cs.sectionId, warning: w })),
);
if (warnings.length > 0) {
  controller.enqueue(
    encoder.encode(`data: ${JSON.stringify({ warnings })}\n\n`),
  );
}
```

5. Update step counting to include curator steps:

Add curator steps to `countExpectedSteps()`:

```typescript
// Each section gets 1 curator step + 1 generation step
// Children with own generation units also get curator steps
```

Run `npx tsc --noEmit` to verify.

---

### Task 5: Add curator progress and warnings to UI

**Files:**

- Modify: `src/components/chronicle/steps/generate-step.tsx`

**What to do:**

1. Add `warnings` state:

```typescript
const [warnings, setWarnings] = useState<
  { section: string; warning: string }[]
>([]);
```

2. Handle new SSE events in the reader loop:

```typescript
if (event.warnings) {
  setWarnings(event.warnings);
}
if (event.curatingSection) {
  setCurrentSection(`Kurátorství: ${event.curatingSection}`);
  stepsCompleted++;
  setCompletedSteps(stepsCompleted);
}
```

3. Update the SSE event type:

```typescript
const event = JSON.parse(jsonStr) as {
  // ... existing fields ...
  curatingSection?: string;
  warnings?: { section: string; warning: string }[];
};
```

4. Display warnings before the generated text:

```typescript
{warnings.length > 0 && !generating && (
  <div className="space-y-2">
    {warnings.map((w, i) => (
      <div key={i} className="rounded-md border border-yellow-200 bg-yellow-50 p-3 text-sm text-yellow-800 dark:border-yellow-900 dark:bg-yellow-950 dark:text-yellow-200">
        <strong>{w.section}:</strong> {w.warning}
      </div>
    ))}
  </div>
)}
```

Run `npx tsc --noEmit` to verify.

---

### Task 6: Wire up curator SSE events in generate route

**Files:**

- Modify: `src/app/api/chronicle/generate/route.ts`

**What to do:**

Move the curator logic inside the stream's `start()` callback so we can emit SSE events:

1. The curator runs inside the stream (after `controller` is available)
2. For each section being curated, emit:

```typescript
controller.enqueue(
  encoder.encode(
    `data: ${JSON.stringify({ curatingSection: section.name })}\n\n`,
  ),
);
```

3. After all sections are curated, emit warnings:

```typescript
const allWarnings = curatedData.sections.flatMap((cs) => {
  const sec = sections.find((s) => s.id === cs.sectionId);
  return cs.missingDataWarnings.map((w) => ({
    section: sec?.name ?? cs.sectionId,
    warning: w,
  }));
});
if (allWarnings.length > 0) {
  controller.enqueue(
    encoder.encode(`data: ${JSON.stringify({ warnings: allWarnings })}\n\n`),
  );
}
```

4. Update `countExpectedSteps()` to account for curator steps:
   - Each section that will be curated = 1 additional step
   - Children with own curator calls = additional steps

Run `npx tsc --noEmit` to verify.

---

## Verification

1. `npx tsc --noEmit` — 0 errors
2. `yarn db:push` — schema migrated
3. Upload documents with budget data → generate chronicle → "Hospodaření obce" section contains budget data
4. Generate with crawled website data → no boilerplate in generated text
5. Generate for municipality with missing data → yellow warnings appear
6. Re-generate same chronicle → curator cache hit (fast, no extra AI calls)
7. Edit a knowledge item → re-generate → curator cache miss (re-curates)
8. Progress bar shows "Kurátorství: X" phase followed by "Generuji: X" phase
