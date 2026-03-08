# Phase 3: Chronicle Generation Wizard

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Build a multi-step wizard that lets chroniclers select a time period, review collected KnowledgeItems, generate an AI draft, edit it, and save it as a ChronicleEntry.

**Architecture:** Wizard follows the existing onboarding wizard pattern (step-based state machine, centralized data, callback-driven navigation). AI generation uses streaming via Vercel AI SDK. The wizard reads from KnowledgeItems (Phase 1) instead of SourceEvents.

**Tech Stack:** React client components, Vercel AI SDK streaming, Drizzle ORM, Zod validation, shadcn/ui

**Relevant docs:**

- Design: `docs/plans/2026-03-04-knowledge-pipeline-design.md` (section 4 — Chronicle Generation)
- Onboarding wizard pattern: `src/components/onboarding/onboarding-wizard.tsx`
- AI service: `src/infrastructure/ai/ai-service-impl.ts`
- Chronicle prompt: `src/infrastructure/ai/prompts/chronicle-draft.ts`
- Chronicle entry: `src/domain/entities/chronicle-entry.ts`

---

### Task 1: Update AI Service to Accept KnowledgeItems

**Files:**

- Modify: `src/domain/services/ai-service.ts` — change `sourceEvents` to `knowledgeItems` in GenerateDraftInput
- Modify: `src/infrastructure/ai/prompts/chronicle-draft.ts` — update prompt to use KnowledgeItem fields
- Modify: `src/infrastructure/ai/ai-service-impl.ts` — no changes needed (passthrough)

**Step 1: Update GenerateDraftInput**

In `src/domain/services/ai-service.ts`, change:

```typescript
export interface GenerateDraftInput {
  municipalityName: string;
  year: number;
  period: string | null;
  knowledgeItems: {
    title: string;
    content: string | null;
    type: string;
    date: Date | null;
    category: string | null;
  }[];
  existingContent?: string;
  instructions?: string;
}
```

**Step 2: Update chronicle-draft prompt**

In `src/infrastructure/ai/prompts/chronicle-draft.ts`, update to use `knowledgeItems`:

```typescript
export function buildChronicleDraftPrompt(input: GenerateDraftInput): string {
  const itemsText = input.knowledgeItems
    .map(
      (item) =>
        `- ${item.date ? item.date.toLocaleDateString("cs-CZ") : "bez data"}: [${item.type}] ${item.title}${item.content ? ` — ${item.content}` : ""}${item.category ? ` [${item.category}]` : ""}`,
    )
    .join("\n");

  return `Jsi zkušený obecní kronikář. Napiš záznam do kroniky obce ${input.municipalityName} za ${input.period ? `období "${input.period}"` : `rok ${input.year}`}.

Styl: Formální, ale čtivý kronikářský jazyk. Piš v minulém čase, ve třetí osobě. Používej spisovnou češtinu.

Dostupné informace:
${itemsText}

${input.existingContent ? `Existující obsah (uprav a rozšiř):\n${input.existingContent}\n` : ""}${input.instructions ? `Další pokyny: ${input.instructions}\n` : ""}
Napiš ucelený kronikářský záznam, který propojí uvedené informace do plynulého textu. Řaď chronologicky. Události, fakta a statistiky přirozeně zapoj do vyprávění.`;
}
```

**Step 3: Run `npx tsc --noEmit`**

**Step 4: Commit**

```bash
git commit -m "refactor: update AI service to accept KnowledgeItems instead of SourceEvents"
```

---

### Task 2: Add ChronicleEntry ↔ KnowledgeItem Link Table

**Files:**

- Create: `src/infrastructure/database/schema/chronicle-entry-knowledge-items.ts`
- Modify: `src/infrastructure/database/schema/index.ts`
- Modify: `src/domain/repositories/chronicle-entry-repository.ts` — add linkKnowledgeItems, getKnowledgeItemIds
- Modify: `src/infrastructure/database/repositories/chronicle-entry-repository-impl.ts`

**Step 1: Create join table**

```typescript
// src/infrastructure/database/schema/chronicle-entry-knowledge-items.ts
import { pgTable, text, primaryKey } from "drizzle-orm/pg-core";
import { chronicleEntries } from "./chronicle-entries";
import { knowledgeItems } from "./knowledge-items";

export const chronicleEntryKnowledgeItems = pgTable(
  "chronicle_entry_knowledge_items",
  {
    chronicleEntryId: text("chronicle_entry_id")
      .notNull()
      .references(() => chronicleEntries.id, { onDelete: "cascade" }),
    knowledgeItemId: text("knowledge_item_id")
      .notNull()
      .references(() => knowledgeItems.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.chronicleEntryId, table.knowledgeItemId] }),
  ],
);
```

**Step 2: Update schema index**

**Step 3: Add methods to ChronicleEntryRepository interface**

```typescript
linkKnowledgeItems(entryId: string, itemIds: string[]): Promise<void>;
unlinkKnowledgeItems(entryId: string, itemIds: string[]): Promise<void>;
getKnowledgeItemIds(entryId: string): Promise<string[]>;
```

**Step 4: Implement in chronicle-entry-repository-impl.ts**

Follow the existing `linkSourceEvents` pattern but use `chronicleEntryKnowledgeItems`.

**Step 5: Run `npx tsc --noEmit`**

**Step 6: Commit**

```bash
git commit -m "feat: add chronicle entry to knowledge item link table and repository methods"
```

---

### Task 3: Generate Draft Use Case

**Files:**

- Create: `src/application/use-cases/generate-chronicle-draft.ts`
- Modify: `src/application/validators/chronicle-entry.ts` — update generateDraftSchema

**Step 1: Update generateDraftSchema**

Change `sourceEventIds` to `knowledgeItemIds`:

```typescript
export const generateDraftSchema = z.object({
  chronicleEntryId: z.string().optional(),
  year: z
    .number()
    .int()
    .min(1900)
    .max(new Date().getFullYear() + 1),
  period: z.string().max(100).optional(),
  knowledgeItemIds: z.array(z.string()).min(1, "Vyberte alespoň jednu položku"),
  instructions: z.string().max(1000).optional(),
});
```

**Step 2: Write generate-chronicle-draft use case**

```typescript
// src/application/use-cases/generate-chronicle-draft.ts
import type { ChronicleEntryRepository } from "@/domain/repositories/chronicle-entry-repository";
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import type { AiGenerationRepository } from "@/domain/repositories/ai-generation-repository";
import type { AiService } from "@/domain/services/ai-service";
import type { GenerateDraftInput as AiDraftInput } from "@/domain/services/ai-service";

interface GenerateDraftDeps {
  chronicleEntryRepository: ChronicleEntryRepository;
  knowledgeItemRepository: KnowledgeItemRepository;
  municipalityRepository: MunicipalityRepository;
  aiGenerationRepository: AiGenerationRepository;
  aiService: AiService;
}

interface GenerateDraftInput {
  municipalityId: string;
  userId: string;
  year: number;
  period?: string;
  knowledgeItemIds: string[];
  instructions?: string;
  chronicleEntryId?: string;
}

export async function generateChronicleDraft(
  deps: GenerateDraftDeps,
  input: GenerateDraftInput,
) {
  const municipality = await deps.municipalityRepository.findById(
    input.municipalityId,
  );
  if (!municipality) throw new Error("Municipality not found");

  // Fetch selected knowledge items
  const allItems = await deps.knowledgeItemRepository.findByMunicipality(
    input.municipalityId,
  );
  const selectedItems = allItems.filter((item) =>
    input.knowledgeItemIds.includes(item.id),
  );

  if (selectedItems.length === 0) {
    throw new Error("No knowledge items selected");
  }

  const modelId =
    municipality.aiModelId ?? "anthropic:claude-sonnet-4-20250514";

  // Get existing content if editing
  let existingContent: string | undefined;
  if (input.chronicleEntryId) {
    const entry = await deps.chronicleEntryRepository.findById(
      input.chronicleEntryId,
    );
    existingContent = entry?.content ?? undefined;
  }

  const aiInput: AiDraftInput = {
    municipalityName: municipality.name,
    year: input.year,
    period: input.period ?? null,
    knowledgeItems: selectedItems.map((item) => ({
      title: item.title,
      content: item.content,
      type: item.type,
      date: item.date,
      category: item.category,
    })),
    existingContent,
    instructions: input.instructions,
  };

  // Generate draft
  const result = await deps.aiService.generateDraft(modelId, aiInput);

  // Save AI generation record
  await deps.aiGenerationRepository.create({
    municipalityId: input.municipalityId,
    chronicleEntryId: input.chronicleEntryId ?? null,
    prompt: `Chronicle draft: ${input.year} ${input.period ?? ""}`,
    response: result.content,
    tokensUsed: result.tokensUsed,
    model: result.model,
    durationMs: result.durationMs,
    createdBy: input.userId,
  });

  // Create or update chronicle entry
  let entryId = input.chronicleEntryId;
  if (entryId) {
    await deps.chronicleEntryRepository.update(entryId, {
      content: result.content,
    });
  } else {
    const entry = await deps.chronicleEntryRepository.create({
      municipalityId: input.municipalityId,
      title: `Kronika ${municipality.name} — ${input.period ?? input.year}`,
      content: result.content,
      year: input.year,
      period: input.period ?? null,
      status: "draft",
      createdBy: input.userId,
      approvedBy: null,
    });
    entryId = entry.id;
  }

  // Link knowledge items
  await deps.chronicleEntryRepository.linkKnowledgeItems(
    entryId,
    input.knowledgeItemIds,
  );

  return { entryId, content: result.content };
}
```

**Step 3: Run `npx tsc --noEmit`**

**Step 4: Commit**

```bash
git commit -m "feat: add generate-chronicle-draft use case with KnowledgeItem support"
```

---

### Task 4: Chronicle Wizard API Routes

**Files:**

- Create: `src/app/api/chronicle/generate/route.ts` — POST, generates draft
- Create: `src/app/api/chronicle/entries/route.ts` — GET list, POST create
- Create: `src/app/api/chronicle/entries/[id]/route.ts` — GET single, PATCH update
- Create: `src/app/api/knowledge-items/route.ts` — GET list for municipality

**Step 1: GET /api/knowledge-items**

Lists knowledge items for the user's municipality, with optional filters.

```typescript
// src/app/api/knowledge-items/route.ts
import { NextResponse } from "next/server";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";

export async function GET(request: Request) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const year = searchParams.get("year");
  const type = searchParams.get("type");
  const category = searchParams.get("category");

  const container = getContainer();
  const items = await container.knowledgeItemRepository.findByMunicipality(
    session.user.municipalityId,
    {
      type: (type as any) ?? undefined,
      category: category ?? undefined,
      dateRange: year
        ? {
            from: new Date(`${year}-01-01`),
            to: new Date(`${year}-12-31`),
          }
        : undefined,
    },
  );

  return NextResponse.json({ items });
}
```

**Step 2: POST /api/chronicle/generate**

```typescript
// src/app/api/chronicle/generate/route.ts
import { NextResponse } from "next/server";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { generateDraftSchema } from "@/application/validators/chronicle-entry";
import { generateChronicleDraft } from "@/application/use-cases/generate-chronicle-draft";

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json();
  const parsed = generateDraftSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0].message },
      { status: 400 },
    );
  }

  const container = getContainer();
  const result = await generateChronicleDraft(
    {
      chronicleEntryRepository: container.chronicleEntryRepository,
      knowledgeItemRepository: container.knowledgeItemRepository,
      municipalityRepository: container.municipalityRepository,
      aiGenerationRepository: container.aiGenerationRepository,
      aiService: container.aiService,
    },
    {
      municipalityId: session.user.municipalityId,
      userId: session.user.id,
      ...parsed.data,
    },
  );

  return NextResponse.json(result);
}
```

**Step 3: Chronicle entries CRUD routes**

Follow existing API patterns.

**Step 4: Run `npx tsc --noEmit`**

**Step 5: Commit**

```bash
git commit -m "feat: add chronicle wizard and knowledge items API routes"
```

---

### Task 5: Chronicle Wizard Component

**Files:**

- Create: `src/components/chronicle/chronicle-wizard.tsx`
- Create: `src/components/chronicle/steps/period-step.tsx`
- Create: `src/components/chronicle/steps/data-review-step.tsx`
- Create: `src/components/chronicle/steps/generate-step.tsx`
- Create: `src/components/chronicle/steps/edit-step.tsx`

Follow the onboarding wizard pattern exactly.

**Wizard Steps:**

1. **PeriodStep** — Select year + optional period (dropdown year, optional quarter/month)
2. **DataReviewStep** — Show KnowledgeItems for the selected period, checkboxes to select/deselect
3. **GenerateStep** — Show "Generovat" button, after click show loading + streamed output
4. **EditStep** — Show generated text in textarea, allow editing, "Uložit" button

**WizardData:**

```typescript
interface ChronicleWizardData {
  year: number;
  period: string | null;
  selectedItemIds: string[];
  instructions: string;
  generatedContent: string | null;
  entryId: string | null;
}
```

**Step indicator** — reuse the same visual pattern from onboarding wizard.

**Step 1: Create wizard component**

**Step 2: Create period-step**

**Step 3: Create data-review-step**

**Step 4: Create generate-step**

**Step 5: Create edit-step**

**Step 6: Run `npx tsc --noEmit`**

**Step 7: Commit**

```bash
git commit -m "feat: add chronicle generation wizard with multi-step flow"
```

---

### Task 6: Update Chronicle Page

**Files:**

- Modify: `src/app/(dashboard)/chronicle/page.tsx` — replace placeholder with wizard or entry list
- Create: `src/app/(dashboard)/chronicle/new/page.tsx` — wizard page

**Step 1: Create new chronicle page with wizard**

```typescript
// src/app/(dashboard)/chronicle/new/page.tsx
import { Header } from "@/components/layout/header";
import { ChronicleWizard } from "@/components/chronicle/chronicle-wizard";

export default function NewChroniclePage() {
  return (
    <div>
      <Header
        title="Nový záznam"
        description="Vytvořte nový záznam v kronice"
      />
      <div className="p-6">
        <ChronicleWizard />
      </div>
    </div>
  );
}
```

**Step 2: Update main chronicle page to show entries list + "Nový záznam" link**

**Step 3: Run `npx tsc --noEmit`**

**Step 4: Commit**

```bash
git commit -m "feat: update chronicle pages with wizard integration"
```

---

### Task 7: Build Verification

**Step 1:** `npx tsc --noEmit`
**Step 2:** `yarn test`
**Step 3:** `yarn build`
