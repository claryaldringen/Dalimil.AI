# Two-Agent Chronicle Generation — Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Split chronicle generation into two agents: a conversational Data Agent (prepares/validates data via chat) and a Chronicle Writer (generates text from clean inputs).

**Architecture:** Agent 1 lives behind `/api/chronicle/prepare` (Vercel AI SDK `streamText` with tool calls), Agent 2 reuses the existing `/api/chronicle/generate` SSE route with enhanced input from `chronicle_preparations`. The wizard gains a new "Data Preparation" chat step replacing the manual data-selection step.

**Tech Stack:** Next.js 16 App Router, Vercel AI SDK v6 (`ai`), Drizzle ORM, PostgreSQL, React (`useChat`), shadcn/ui

**Design doc:** `docs/plans/2026-03-13-two-agent-generation-design.md`

---

## Task 1: Database — `chronicle_preparations` table

**Files:**

- Create: `src/infrastructure/database/schema/chronicle-preparations.ts`
- Modify: `src/infrastructure/database/schema/index.ts`
- Modify: `src/infrastructure/database/schema/chronicle-entries.ts` (add `preparationId` FK)

**Step 1: Create the schema file**

```typescript
// src/infrastructure/database/schema/chronicle-preparations.ts
import { pgTable, text, timestamp, integer, jsonb } from "drizzle-orm/pg-core";
import { municipalities } from "./municipalities";
import { users } from "./users";
import { createId } from "../utils";

export const chroniclePreparations = pgTable("chronicle_preparations", {
  id: text("id").primaryKey().$defaultFn(createId),
  municipalityId: text("municipality_id")
    .notNull()
    .references(() => municipalities.id),
  year: integer("year").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id),
  sectionCoverage: jsonb("section_coverage").$type<{
    sections: Array<{
      id: string;
      name: string;
      status: "complete" | "partial" | "empty";
      itemCount: number;
      structuredData?: unknown;
    }>;
  }>(),
  chatHistory: jsonb("chat_history").$type<unknown[]>(),
  status: text("status", {
    enum: ["in_progress", "ready", "generating"],
  })
    .notNull()
    .default("in_progress"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});
```

**Step 2: Export from schema index**

Add to `src/infrastructure/database/schema/index.ts`:

```typescript
export { chroniclePreparations } from "./chronicle-preparations";
```

**Step 3: Add `preparationId` to chronicle entries**

In `src/infrastructure/database/schema/chronicle-entries.ts`, add after `approvedBy`:

```typescript
preparationId: text("preparation_id").references(() => chroniclePreparations.id),
```

Import `chroniclePreparations` at the top.

**Step 4: Push schema to DB**

Run: `yarn db:push`
Expected: Tables created/updated successfully.

**Step 5: Commit**

```
feat: add chronicle_preparations table for two-agent workflow
```

---

## Task 2: Domain — `ChroniclePreparation` entity + repository interface

**Files:**

- Create: `src/domain/entities/chronicle-preparation.ts`
- Create: `src/domain/repositories/chronicle-preparation-repository.ts`
- Modify: `src/domain/repositories/index.ts`

**Step 1: Create entity**

```typescript
// src/domain/entities/chronicle-preparation.ts
export interface SectionCoverageItem {
  id: string;
  name: string;
  status: "complete" | "partial" | "empty";
  itemCount: number;
  structuredData?: unknown;
}

export interface SectionCoverage {
  sections: SectionCoverageItem[];
}

export interface ChroniclePreparation {
  id: string;
  municipalityId: string;
  year: number;
  userId: string;
  sectionCoverage: SectionCoverage | null;
  chatHistory: unknown[] | null;
  status: "in_progress" | "ready" | "generating";
  createdAt: Date;
  updatedAt: Date;
}
```

**Step 2: Create repository interface**

```typescript
// src/domain/repositories/chronicle-preparation-repository.ts
import type { ChroniclePreparation } from "../entities/chronicle-preparation";

export interface ChroniclePreparationRepository {
  findById(id: string): Promise<ChroniclePreparation | null>;
  findByMunicipalityAndYear(
    municipalityId: string,
    year: number,
  ): Promise<ChroniclePreparation | null>;
  create(
    data: Omit<ChroniclePreparation, "id" | "createdAt" | "updatedAt">,
  ): Promise<ChroniclePreparation>;
  update(
    id: string,
    data: Partial<
      Pick<ChroniclePreparation, "sectionCoverage" | "chatHistory" | "status">
    >,
  ): Promise<ChroniclePreparation>;
}
```

**Step 3: Export from index**

Add to `src/domain/repositories/index.ts`:

```typescript
export type { ChroniclePreparationRepository } from "./chronicle-preparation-repository";
```

**Step 4: Commit**

```
feat: add ChroniclePreparation domain entity and repository interface
```

---

## Task 3: Infrastructure — Repository implementation

**Files:**

- Create: `src/infrastructure/database/repositories/chronicle-preparation-repository-impl.ts`
- Modify: `src/container/index.ts`

**Step 1: Implement repository**

Follow the pattern from `chronicle-entry-repository-impl.ts`:

- Constructor takes `db: Database`
- `toEntity()` private method converts DB row → domain entity
- Use `chroniclePreparations` table from schema
- `findByMunicipalityAndYear`: `where(and(eq(municipalityId), eq(year)))`, ordered by `createdAt desc`, limit 1

**Step 2: Register in container**

In `src/container/index.ts`:

1. Import `ChroniclePreparationRepositoryImpl`
2. Import `ChroniclePreparationRepository` type
3. Add `chroniclePreparationRepository: ChroniclePreparationRepository` to `Container` interface
4. Add `chroniclePreparationRepository: new ChroniclePreparationRepositoryImpl(db)` to factory

**Step 3: Verify compilation**

Run: `npx tsc --noEmit`
Expected: 0 errors

**Step 4: Commit**

```
feat: add ChroniclePreparationRepository implementation and register in DI container
```

---

## Task 4: Agent 1 — Tool definitions

The Data Agent needs tools to fetch external data, analyze coverage, save knowledge items, extract from URLs, and process documents. Each tool is a plain function that the Vercel AI SDK `tool()` helper wraps with a Zod schema.

**Files:**

- Create: `src/infrastructure/ai/agent-tools/fetch-wikipedia-events-tool.ts`
- Create: `src/infrastructure/ai/agent-tools/fetch-weather-tool.ts`
- Create: `src/infrastructure/ai/agent-tools/fetch-election-results-tool.ts`
- Create: `src/infrastructure/ai/agent-tools/analyze-crawled-data-tool.ts`
- Create: `src/infrastructure/ai/agent-tools/extract-from-url-tool.ts`
- Create: `src/infrastructure/ai/agent-tools/save-knowledge-items-tool.ts`
- Create: `src/infrastructure/ai/agent-tools/get-section-coverage-tool.ts`
- Create: `src/infrastructure/ai/agent-tools/index.ts`

**Step 1: Create tool files**

Each tool file exports a function that returns a Vercel AI SDK `tool()` definition. Tools receive a `context` object with repositories and municipality info. Example structure:

```typescript
// src/infrastructure/ai/agent-tools/fetch-wikipedia-events-tool.ts
import { tool } from "ai";
import { z } from "zod";
import { fetchWikipediaEvents } from "@/application/use-cases/fetch-wikipedia-events";
import type { ToolContext } from "./index";

export function createFetchWikipediaEventsTool(ctx: ToolContext) {
  return tool({
    description:
      "Stáhne světové a národní události z Wikipedie pro daný rok. Volej automaticky na začátku přípravy.",
    parameters: z.object({}),
    execute: async () => {
      const result = await fetchWikipediaEvents(
        {
          municipalitySourceRepository: ctx.municipalitySourceRepository,
          knowledgeItemRepository: ctx.knowledgeItemRepository,
          userRepository: ctx.userRepository,
          municipalityRepository: ctx.municipalityRepository,
        },
        ctx.municipalityId,
        ctx.year,
      );
      return {
        success: true,
        totalCreated: result.totalCreated,
        totalSkippedDuplicate: result.totalSkippedDuplicate,
        electionsFetched: result.electionsFetched,
      };
    },
  });
}
```

Similarly for:

- `fetch-weather-tool.ts` — wraps `fetchWeather` use case
- `fetch-election-results-tool.ts` — wraps `fetchElectionResults` use case
- `analyze-crawled-data-tool.ts` — loads knowledge items, maps to sections via `mapItemsToSections`, returns per-section item counts
- `extract-from-url-tool.ts` — takes URL parameter, uses `crawlerService.fetchPage()` + `contentExtractorService` + `categorizerService` to create knowledge items
- `save-knowledge-items-tool.ts` — takes array of `{title, content, type, category, date?}`, creates via `knowledgeItemRepository.createMany()`
- `get-section-coverage-tool.ts` — reloads all items, maps to sections, updates `chronicle_preparations.sectionCoverage`, returns summary

**Step 2: Create index with shared context type**

```typescript
// src/infrastructure/ai/agent-tools/index.ts
import type { Container } from "@/container";

export interface ToolContext {
  municipalityId: string;
  year: number;
  userId: string;
  preparationId: string;
  // Repositories and services from container:
  knowledgeItemRepository: Container["knowledgeItemRepository"];
  municipalityRepository: Container["municipalityRepository"];
  municipalitySourceRepository: Container["municipalitySourceRepository"];
  userRepository: Container["userRepository"];
  chroniclePreparationRepository: Container["chroniclePreparationRepository"];
  crawlerService: Container["crawlerService"];
  contentExtractorService: Container["contentExtractorService"];
  categorizerService: Container["categorizerService"];
  chmuService: Container["chmuService"];
  documentExtractorService: Container["documentExtractorService"];
  documentProcessorService: Container["documentProcessorService"];
  fileStorageService: Container["fileStorageService"];
  aiService: Container["aiService"];
}

export { createFetchWikipediaEventsTool } from "./fetch-wikipedia-events-tool";
export { createFetchWeatherTool } from "./fetch-weather-tool";
export { createFetchElectionResultsTool } from "./fetch-election-results-tool";
export { createAnalyzeCrawledDataTool } from "./analyze-crawled-data-tool";
export { createExtractFromUrlTool } from "./extract-from-url-tool";
export { createSaveKnowledgeItemsTool } from "./save-knowledge-items-tool";
export { createGetSectionCoverageTool } from "./get-section-coverage-tool";
```

**Step 3: Verify compilation**

Run: `npx tsc --noEmit`

**Step 4: Commit**

```
feat: add Agent 1 tool definitions for data preparation
```

---

## Task 5: Agent 1 — System prompt

**Files:**

- Create: `src/infrastructure/ai/prompts/data-agent-system.ts`

**Step 1: Write the system prompt builder**

```typescript
// src/infrastructure/ai/prompts/data-agent-system.ts

interface DataAgentPromptInput {
  municipalityName: string;
  year: number;
  sections: Array<{ id: string; name: string; description: string }>;
  styleProfile: string | undefined;
}

export function buildDataAgentSystemPrompt(
  input: DataAgentPromptInput,
): string {
  const sectionList = input.sections
    .map((s) => `- **${s.name}**: ${s.description}`)
    .join("\n");

  return `Jsi datový agent pro přípravu obecní kroniky obce ${input.municipalityName} za rok ${input.year}.

## Tvůj úkol

Projdi sekce kroniky, automaticky stáhni dostupná data a doptej se uživatele na chybějící informace.

## Sekce kroniky

${sectionList}

## Postup

1. Automaticky zavolej nástroje pro stažení dat: fetchWikipediaEvents, fetchWeather, fetchElectionResults
2. Zavolej analyzeCrawledData pro vyhodnocení pokrytí sekcí
3. Sděluj uživateli výsledky: co se podařilo stáhnout, co chybí
4. Pro chybějící data se doptej — uživatel může:
   - Napsat informace přímo do chatu
   - Poslat odkaz na webovou stránku (použij extractFromUrl)
   - Nahrát dokument (PDF/DOCX) — zpracuješ přes processDocument
5. Informace od uživatele ulož přes saveKnowledgeItems
6. Na konci zavolej getSectionCoverage a zobraz přehled

## Pravidla

- Ptej se na jednu věc najednou, ne na všechno naráz
- Buď konkrétní: "Máte údaje o počtu obyvatel?" ne "Doplňte chybějící data"
- Když uživatel řekne "generovat" nebo "hotovo", ukonči přípravu
- Komunikuj česky, stručně a věcně
- Nezobrazuj technické detaily nástrojů uživateli`;
}
```

**Step 2: Commit**

```
feat: add Data Agent system prompt builder
```

---

## Task 6: Agent 1 — API route `/api/chronicle/prepare`

This is the core route that powers Agent 1. Uses Vercel AI SDK v6 `streamText` with tool calls, exposed as a streaming endpoint compatible with `useChat`.

**Files:**

- Create: `src/app/api/chronicle/prepare/route.ts`

**Step 1: Create the route**

```typescript
// src/app/api/chronicle/prepare/route.ts
import { streamText } from "ai";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { registry } from "@/infrastructure/ai/provider-registry";
import { buildDataAgentSystemPrompt } from "@/infrastructure/ai/prompts/data-agent-system";
import { resolveSections } from "@/infrastructure/ai/prompts/chronicle-draft";
import { DEFAULT_AI_MODEL_ID } from "@/lib/constants";
import {
  createFetchWikipediaEventsTool,
  createFetchWeatherTool,
  createFetchElectionResultsTool,
  createAnalyzeCrawledDataTool,
  createExtractFromUrlTool,
  createSaveKnowledgeItemsTool,
  createGetSectionCoverageTool,
  type ToolContext,
} from "@/infrastructure/ai/agent-tools";

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.municipalityId) {
    return new Response("Unauthorized", { status: 401 });
  }

  const container = getContainer();
  const municipalityId = session.user.municipalityId;

  const municipality =
    await container.municipalityRepository.findById(municipalityId);
  if (!municipality) {
    return new Response("Municipality not found", { status: 404 });
  }

  const { messages, preparationId, year } = await request.json();
  const modelId = municipality.aiModelId ?? DEFAULT_AI_MODEL_ID;

  // Find or create preparation record
  let prepId = preparationId;
  if (!prepId) {
    const prep = await container.chroniclePreparationRepository.create({
      municipalityId,
      year,
      userId: session.user.id,
      sectionCoverage: null,
      chatHistory: null,
      status: "in_progress",
    });
    prepId = prep.id;
  }

  const sections = resolveSections(
    municipality.chronicleStyleText ?? undefined,
  );
  const systemPrompt = buildDataAgentSystemPrompt({
    municipalityName: municipality.name,
    year,
    sections: sections.map((s) => ({
      id: s.id,
      name: s.name,
      description: s.description,
    })),
    styleProfile: municipality.chronicleStyleText ?? undefined,
  });

  const toolContext: ToolContext = {
    municipalityId,
    year,
    userId: session.user.id,
    preparationId: prepId,
    knowledgeItemRepository: container.knowledgeItemRepository,
    municipalityRepository: container.municipalityRepository,
    municipalitySourceRepository: container.municipalitySourceRepository,
    userRepository: container.userRepository,
    chroniclePreparationRepository: container.chroniclePreparationRepository,
    crawlerService: container.crawlerService,
    contentExtractorService: container.contentExtractorService,
    categorizerService: container.categorizerService,
    chmuService: container.chmuService,
    documentExtractorService: container.documentExtractorService,
    documentProcessorService: container.documentProcessorService,
    fileStorageService: container.fileStorageService,
    aiService: container.aiService,
  };

  const result = streamText({
    model: registry.languageModel(
      modelId as Parameters<typeof registry.languageModel>[0],
    ),
    system: systemPrompt,
    messages,
    tools: {
      fetchWikipediaEvents: createFetchWikipediaEventsTool(toolContext),
      fetchWeather: createFetchWeatherTool(toolContext),
      fetchElectionResults: createFetchElectionResultsTool(toolContext),
      analyzeCrawledData: createAnalyzeCrawledDataTool(toolContext),
      extractFromUrl: createExtractFromUrlTool(toolContext),
      saveKnowledgeItems: createSaveKnowledgeItemsTool(toolContext),
      getSectionCoverage: createGetSectionCoverageTool(toolContext),
    },
    maxSteps: 10,
    onFinish: async ({ response }) => {
      // Save chat history for restoration after refresh
      await container.chroniclePreparationRepository.update(prepId, {
        chatHistory: [...messages, ...response.messages],
      });
    },
  });

  return result.toDataStreamResponse({
    headers: { "X-Preparation-Id": prepId },
  });
}
```

**Step 2: Verify compilation**

Run: `npx tsc --noEmit`

**Step 3: Commit**

```
feat: add /api/chronicle/prepare route for Data Agent (Agent 1)
```

---

## Task 7: UI — Data Preparation step (chat + coverage panel)

Replace the current `DataReviewStep` with a new `DataPreparationStep` that has a chat interface (left) and a coverage panel (right).

**Files:**

- Create: `src/components/chronicle/steps/data-preparation-step.tsx`
- Modify: `src/components/chronicle/chronicle-wizard.tsx`

**Step 1: Create the chat step component**

Key design decisions:

- Uses `useChat` from `ai/react` pointed at `/api/chronicle/prepare`
- Sends `year` and `preparationId` as extra body fields
- Parses tool call results to extract coverage data for the right panel
- "Generate chronicle" button becomes active after `getSectionCoverage` tool call
- "Skip preparation" button passes all existing knowledge items directly

```typescript
// src/components/chronicle/steps/data-preparation-step.tsx
"use client";

import { useChat } from "ai/react";
import { useState, useEffect, useCallback, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Loader2, Send, SkipForward, Sparkles } from "lucide-react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

interface SectionCoverageItem {
  id: string;
  name: string;
  status: "complete" | "partial" | "empty";
  itemCount: number;
}

interface DataPreparationStepProps {
  year: number;
  onReady: (preparationId: string) => void;
  onSkip: () => void;
}

export function DataPreparationStep({
  year,
  onReady,
  onSkip,
}: DataPreparationStepProps) {
  const [preparationId, setPreparationId] = useState<string | null>(null);
  const [coverage, setCoverage] = useState<SectionCoverageItem[]>([]);
  const [hasCompletedCoverage, setHasCompletedCoverage] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const { messages, input, handleInputChange, handleSubmit, isLoading, error } =
    useChat({
      api: "/api/chronicle/prepare",
      body: { year, preparationId },
      // Auto-start: send initial message to trigger automatic tool calls
      initialMessages: [
        {
          id: "init",
          role: "user",
          content: `Připrav data pro kroniku za rok ${year}.`,
        },
      ],
      onResponse: (response) => {
        const prepId = response.headers.get("X-Preparation-Id");
        if (prepId && !preparationId) {
          setPreparationId(prepId);
        }
      },
      onToolCall: ({ toolCall }) => {
        // Extract coverage data from getSectionCoverage tool results
        if (toolCall.toolName === "getSectionCoverage") {
          // Coverage will be in the tool result
        }
      },
    });

  // Watch for coverage data in tool invocation results
  useEffect(() => {
    for (const msg of messages) {
      if (msg.role === "assistant" && msg.toolInvocations) {
        for (const invocation of msg.toolInvocations) {
          if (
            invocation.toolName === "getSectionCoverage" &&
            invocation.state === "result" &&
            invocation.result?.sections
          ) {
            setCoverage(invocation.result.sections);
            setHasCompletedCoverage(true);
          }
          // Update coverage from analyzeCrawledData too
          if (
            invocation.toolName === "analyzeCrawledData" &&
            invocation.state === "result" &&
            invocation.result?.sections
          ) {
            setCoverage(invocation.result.sections);
          }
        }
      }
    }
  }, [messages]);

  // Auto-scroll to bottom
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const handleGenerate = useCallback(() => {
    if (preparationId) {
      onReady(preparationId);
    }
  }, [preparationId, onReady]);

  const statusColor = (status: string) => {
    switch (status) {
      case "complete": return "bg-green-500";
      case "partial": return "bg-yellow-500";
      case "empty": return "bg-red-500";
      default: return "bg-gray-300";
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Příprava dat</h2>
        <p className="text-muted-foreground text-sm">
          Agent automaticky stáhne dostupná data a doptá se na chybějící.
        </p>
      </div>

      <div className="flex gap-4" style={{ minHeight: "500px" }}>
        {/* Left: Chat */}
        <div className="flex flex-1 flex-col rounded-lg border">
          <div className="flex-1 space-y-3 overflow-y-auto p-4">
            {messages
              .filter((m) => m.role !== "system")
              .map((m) => (
                <div
                  key={m.id}
                  className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}
                >
                  <div
                    className={`max-w-[85%] rounded-lg px-3 py-2 text-sm ${
                      m.role === "user"
                        ? "bg-primary text-primary-foreground"
                        : "bg-muted"
                    }`}
                  >
                    {m.role === "assistant" ? (
                      <div className="prose prose-sm max-w-none">
                        <Markdown remarkPlugins={[remarkGfm]}>
                          {m.content}
                        </Markdown>
                      </div>
                    ) : (
                      m.content
                    )}
                  </div>
                </div>
              ))}
            {isLoading && (
              <div className="flex justify-start">
                <div className="bg-muted rounded-lg px-3 py-2">
                  <Loader2 className="h-4 w-4 animate-spin" />
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          {error && (
            <div className="border-t px-4 py-2 text-sm text-red-500">
              {error.message}
            </div>
          )}

          <form
            onSubmit={handleSubmit}
            className="flex gap-2 border-t p-3"
          >
            <Input
              value={input}
              onChange={handleInputChange}
              placeholder="Napište zprávu nebo vložte odkaz…"
              disabled={isLoading}
            />
            <Button type="submit" size="icon" disabled={isLoading || !input.trim()}>
              <Send className="h-4 w-4" />
            </Button>
          </form>
        </div>

        {/* Right: Coverage panel */}
        <div className="w-64 shrink-0 rounded-lg border p-4">
          <h3 className="mb-3 text-sm font-medium">Pokrytí sekcí</h3>
          {coverage.length === 0 ? (
            <p className="text-muted-foreground text-xs">
              Čekám na analýzu dat…
            </p>
          ) : (
            <div className="space-y-2">
              {coverage.map((s) => (
                <div key={s.id} className="flex items-center gap-2">
                  <div
                    className={`h-2.5 w-2.5 shrink-0 rounded-full ${statusColor(s.status)}`}
                  />
                  <span className="flex-1 truncate text-xs">{s.name}</span>
                  <span className="text-muted-foreground text-xs">
                    {s.itemCount}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Bottom bar */}
      <div className="flex items-center justify-between">
        <Button variant="outline" onClick={onSkip}>
          <SkipForward className="mr-2 h-4 w-4" />
          Přeskočit přípravu
        </Button>
        <Button
          onClick={handleGenerate}
          disabled={!hasCompletedCoverage || !preparationId}
        >
          <Sparkles className="mr-2 h-4 w-4" />
          Generovat kroniku
        </Button>
      </div>
    </div>
  );
}
```

**Step 2: Update wizard to use new step**

In `src/components/chronicle/chronicle-wizard.tsx`:

1. Change `WizardStep` type: `"data" | "prepare" | "generate" | "edit"` → Actually, replace `"data"` with `"prepare"` since the data selection step is removed.

New flow: `"prepare" | "generate" | "edit"`

Update:

- `STEPS` array: `["prepare", "generate", "edit"]`
- `STEP_LABELS`: `{ prepare: "Příprava dat", generate: "Generování", edit: "Úpravy" }`
- Replace `DataReviewStep` import with `DataPreparationStep`
- Add `preparationId: string | null` to `ChronicleWizardData`
- Handle both "ready" (has preparationId) and "skip" (pass null preparationId → go directly to generate with all items, backward-compatible)
- `handleDataConfirm` replaced by `handlePreparationReady(preparationId)` and `handlePreparationSkip()`

**Step 3: Verify compilation**

Run: `npx tsc --noEmit`

**Step 4: Commit**

```
feat: add DataPreparationStep chat UI and update wizard flow
```

---

## Task 8: Agent 2 — Enhance generate route to read from preparation

Modify the existing `/api/chronicle/generate` to optionally receive a `preparationId` instead of `knowledgeItemIds`. When a preparation exists, the route reads section coverage to know which sections have data and what quality.

**Files:**

- Modify: `src/application/validators/chronicle-entry.ts`
- Modify: `src/app/api/chronicle/generate/route.ts`

**Step 1: Update validator**

Make `knowledgeItemIds` optional when `preparationId` is provided:

```typescript
export const generateDraftSchema = z
  .object({
    chronicleEntryId: z.string().optional(),
    year: z
      .number()
      .int()
      .min(1900)
      .max(new Date().getFullYear() + 1),
    period: z.string().max(100).optional(),
    knowledgeItemIds: z.array(z.string()).optional(), // was .min(1)
    preparationId: z.string().optional(),
    instructions: z.string().max(1000).optional(),
    sectionIds: z.array(z.string()).optional(),
    uvodSubsections: z
      .array(z.enum(["world", "national", "regional", "elections"]))
      .optional(),
  })
  .refine((data) => data.knowledgeItemIds?.length || data.preparationId, {
    message: "Vyberte položky nebo dokončete přípravu dat",
  });
```

**Step 2: Modify route to use preparation data**

At the top of the route handler, after validation:

```typescript
// If preparationId is provided, load preparation and resolve items
if (parsed.data.preparationId) {
  const prep = await container.chroniclePreparationRepository.findById(
    parsed.data.preparationId,
  );
  if (!prep || prep.municipalityId !== municipalityId) {
    return NextResponse.json(
      { error: "Preparation not found" },
      { status: 404 },
    );
  }

  // Mark preparation as generating
  await container.chroniclePreparationRepository.update(prep.id, {
    status: "generating",
  });

  // Load all knowledge items for this municipality+year
  // (Agent 1 already saved/validated them)
  const allItems = await container.knowledgeItemRepository.findByMunicipality(
    municipalityId,
    {
      dateFrom: new Date(parsed.data.year - 1, 0, 1),
      dateTo: new Date(parsed.data.year + 1, 11, 31),
    },
  );

  // Use all items — Agent 1 already curated them
  parsed.data.knowledgeItemIds = allItems.map((i) => i.id);
}
```

Key changes:

- Skip auto-fetches (Wikipedia, weather, elections) when `preparationId` exists — Agent 1 already did this
- Skip empty section placeholders when `sectionCoverage` marks section as `"empty"` — just omit it
- Use `structuredData` from preparation for structured sections (passed as extra context in the prompt)

**Step 3: Verify compilation**

Run: `npx tsc --noEmit`

**Step 4: Commit**

```
feat: enhance generate route to accept preparationId from Agent 1
```

---

## Task 9: Generate step — Support preparation-based flow

When the user comes from the preparation step (has `preparationId`), the generate step should skip the manual data selection and section picking.

**Files:**

- Modify: `src/components/chronicle/steps/generate-step.tsx`

**Step 1: Update GenerateStep**

- Accept optional `preparationId` in `ChronicleWizardData`
- When `preparationId` is set, auto-start generation (no section selection UI)
- Pass `preparationId` instead of `knowledgeItemIds` in the request body

```typescript
const requestBody = data.preparationId
  ? {
      year: data.year,
      preparationId: data.preparationId,
      instructions: data.instructions || undefined,
      chronicleEntryId: data.entryId || undefined,
    }
  : {
      year: data.year,
      knowledgeItemIds: data.selectedItemIds,
      instructions: data.instructions || undefined,
      chronicleEntryId: data.entryId || undefined,
      sectionIds,
      uvodSubsections,
    };
```

**Step 2: Commit**

```
feat: generate step supports preparationId-based flow
```

---

## Task 10: Skip flow — Backward compatibility

The "Skip preparation" button should reproduce the old flow: load all items for the year, pass them as `knowledgeItemIds` to the generate step. This ensures the app works without Agent 1.

**Files:**

- Modify: `src/components/chronicle/chronicle-wizard.tsx`

**Step 1: Implement skip handler**

```typescript
const handlePreparationSkip = useCallback(async () => {
  // Fetch all items for the year (same as old DataReviewStep)
  const res = await fetch(
    `/api/knowledge-items?year=${data.year}&includeUndated=true`,
  );
  const json = await res.json();
  const items = json.items ?? [];

  setData((prev) => ({
    ...prev,
    selectedItemIds: items.map((i: { id: string }) => i.id),
    preparationId: null,
    availableUvodSubsections: ["world", "national"],
  }));
  goNext();
}, [data.year, goNext]);
```

**Step 2: Verify the full flow manually**

1. Open wizard → see chat preparation step
2. Click "Skip preparation" → goes to generate step with all items
3. Generate works as before (backward compatible)

**Step 3: Commit**

```
feat: add skip-preparation flow for backward compatibility
```

---

## Task 11: Integration test — End-to-end flow

**Files:**

- Create: `src/scripts/test-preparation.ts`

**Step 1: Create test script**

Script that:

1. Creates a `chronicle_preparations` record
2. Simulates Agent 1 tool calls (fetchWikipediaEvents, fetchWeather, analyzeCrawledData)
3. Updates section coverage
4. Calls `/api/chronicle/generate` with `preparationId`
5. Verifies generation works with preparation data

**Step 2: Run the script**

Run: `npx tsx src/scripts/test-preparation.ts`
Expected: Chronicle generated from preparation data, no auto-fetch duplication.

**Step 3: Commit**

```
test: add end-to-end preparation flow test script
```

---

## Task 12: Cleanup and TypeScript verification

**Files:**

- Various (fix any remaining TS errors)

**Step 1: Full type check**

Run: `npx tsc --noEmit`
Expected: 0 errors

**Step 2: Lint**

Run: `yarn lint`
Expected: 0 errors (or only pre-existing ones)

**Step 3: Remove old DataReviewStep if fully replaced**

If the skip flow works correctly, `data-review-step.tsx` can be kept but is no longer imported by the wizard. Remove the import but keep the file for now (it may be useful as reference or for a manual-selection mode).

**Step 4: Commit**

```
chore: fix type errors and cleanup unused imports
```

---

## Dependency Graph

```
Task 1 (DB schema)
  └─ Task 2 (Domain entity + repo interface)
       └─ Task 3 (Repo impl + container)
            ├─ Task 4 (Agent tools) ──┐
            │                          ├─ Task 6 (API route)
            └─ Task 5 (System prompt) ┘        │
                                                ├─ Task 7 (Chat UI + wizard)
                                                │       │
                                                │       └─ Task 10 (Skip flow)
                                                │
                                                └─ Task 8 (Generate route enhancement)
                                                        │
                                                        └─ Task 9 (Generate step update)
                                                                │
                                                                └─ Task 11 (Integration test)
                                                                        │
                                                                        └─ Task 12 (Cleanup)
```

Tasks 4+5 can run in parallel. Tasks 7, 8, 9 can partially overlap. Tasks 10-12 are sequential finalization.
