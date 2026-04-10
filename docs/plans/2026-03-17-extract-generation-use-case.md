# Extract Chronicle Generation Use Case — Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move chronicle generation orchestration from the API route into the application layer to fix Clean Architecture violations (app → infrastructure imports).

**Architecture:** The 1500-line `route.ts` currently imports 20+ functions from `@/infrastructure/ai/`. We extract the orchestration into `src/application/use-cases/execute-chronicle-generation.ts`, which accepts a callback-based `ProgressReporter` for SSE events. The route becomes a thin HTTP adapter: parse request → call use case → pipe progress to SSE stream. Infrastructure imports stay in the use case (application layer can import infrastructure through the container/deps pattern).

**Tech Stack:** TypeScript, Next.js App Router, Vercel AI SDK (`ai`), existing DI container pattern.

**Key decision:** The application layer use case receives all infrastructure dependencies through a `deps` object (same pattern as `prepareChronicleGeneration`, `fetchWikipediaEvents`, etc.). This means the use case _does_ import infrastructure types for the deps interface, but the _route_ only imports from `@/application`, `@/domain`, `@/container`, and `@/lib`.

---

## File Structure

| File                                                        | Action      | Responsibility                                                                                 |
| ----------------------------------------------------------- | ----------- | ---------------------------------------------------------------------------------------------- |
| `src/application/use-cases/execute-chronicle-generation.ts` | **Create**  | Orchestration: curator, writer, validator, assembly, persistence. Emits progress via callback. |
| `src/app/api/chronicle/generate/route.ts`                   | **Rewrite** | Thin HTTP adapter: auth, parse, call use case, pipe progress to SSE.                           |
| `src/app/api/chronicle/sections/route.ts`                   | **Fix**     | Remove direct infrastructure import of `resolveSections`.                                      |
| `src/application/use-cases/resolve-chronicle-sections.ts`   | **Create**  | Tiny use case wrapping `resolveSections()` for the sections route.                             |

**Not changed:** `model-profiles.ts`, `chronicle-draft.ts`, `ai-service.ts`, `container/index.ts` — these stay as-is.

---

### Task 1: Create progress reporter type and use case skeleton

**Files:**

- Create: `src/application/use-cases/execute-chronicle-generation.ts`

- [ ] **Step 1: Define the ProgressReporter interface and use case input/deps types**

```typescript
// src/application/use-cases/execute-chronicle-generation.ts

import type { ChronicleEntryRepository } from "@/domain/repositories/chronicle-entry-repository";
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import type { AiGenerationRepository } from "@/domain/repositories/ai-generation-repository";
import type { ChroniclePreparationRepository } from "@/domain/repositories/chronicle-preparation-repository";
import type { MunicipalitySourceRepository } from "@/domain/repositories/municipality-source-repository";
import type { UserRepository } from "@/domain/repositories/user-repository";
import type { AiService } from "@/domain/services/ai-service";
import type { ChmuService } from "@/domain/services/chmu-service";

/** SSE progress events emitted during generation. */
export type ProgressEvent =
  | { entryId: string }
  | { totalSteps: number }
  | { curatingSection: string }
  | { sectionStart: string; itemCount: number }
  | { text: string }
  | { warnings: { section: string; warning: string }[] }
  | {
      attemptGraded: {
        section: string;
        attempt: number;
        totalAttempts: number;
        grade: number;
        issues: string[];
      };
    }
  | { cacheDebug: Record<string, unknown> }
  | { prompt: string; agent: string; timestamp: string }
  | { done: true }
  | { error: string };

export interface ExecuteGenerationDeps {
  chronicleEntryRepository: ChronicleEntryRepository;
  knowledgeItemRepository: KnowledgeItemRepository;
  municipalityRepository: MunicipalityRepository;
  aiGenerationRepository: AiGenerationRepository;
  chroniclePreparationRepository: ChroniclePreparationRepository;
  municipalitySourceRepository: MunicipalitySourceRepository;
  userRepository: UserRepository;
  aiService: AiService;
  chmuService: ChmuService;
}

export interface ExecuteGenerationInput {
  municipalityId: string;
  userId: string;
  year: number;
  period?: string;
  preparationId?: string;
  knowledgeItemIds?: string[];
  chronicleEntryId?: string;
  sectionIds?: string[];
  instructions?: string;
}

export async function executeChronicleGeneration(
  deps: ExecuteGenerationDeps,
  input: ExecuteGenerationInput,
  emit: (event: ProgressEvent) => void,
  abortSignal: AbortSignal,
): Promise<void> {
  // TODO: Move orchestration logic here in subsequent tasks
  throw new Error("Not implemented yet");
}
```

- [ ] **Step 2: Verify TypeScript compiles**

Run: `npx tsc --noEmit`
Expected: 0 errors

- [ ] **Step 3: Commit skeleton**

```bash
git add src/application/use-cases/execute-chronicle-generation.ts
git commit -m "feat: add skeleton for executeChronicleGeneration use case"
```

---

### Task 2: Move orchestration logic into the use case

This is the bulk of the work. Move the entire body of the route's `POST` handler (from `prepareChronicleGeneration` through assembly and persistence) into `executeChronicleGeneration`. The function receives `emit()` callback instead of directly writing to SSE `controller`.

**Files:**

- Modify: `src/application/use-cases/execute-chronicle-generation.ts`

- [ ] **Step 1: Move all imports needed by the orchestration**

The use case needs these infrastructure imports (this is allowed — application layer can depend on infrastructure through deps, and on infrastructure utilities that implement domain contracts):

```typescript
import { getModelConcurrency } from "@/lib/env";
import { mapConcurrent } from "@/lib/concurrent";
import { generateText } from "ai";
import { registry } from "@/infrastructure/ai/provider-registry";
import { getModelProfile } from "@/infrastructure/ai/model-profiles";
import { prepareChronicleGeneration } from "./prepare-chronicle-generation";
import { fetchWikipediaEvents } from "./fetch-wikipedia-events";
import {
  resolveSections,
  mapItemsToSections,
  buildSectionPlaceholder,
  buildSectionDraftPrompt,
  buildMonthEventsPrompt,
  parseEventsJson,
  buildYearEventsPrompt,
  parseYearEventsResponse,
  formatMonthListMarkdown,
  formatElectionsMarkdown,
  buildElectionsGeneralPrompt,
  buildFilteringPrompt,
  parseFilteringResponse,
  buildClassificationPrompt,
  parseClassificationResponse,
  buildCleaningPrompt,
  parseCleaningResponse,
  buildValidationPrompt,
  parseValidationResponse,
  computeItemsHash,
} from "@/infrastructure/ai/prompts/chronicle-draft";
import type {
  ElectionsData,
  CuratorItem,
} from "@/infrastructure/ai/prompts/chronicle-draft";
import type {
  CuratedData,
  CuratedSection,
} from "@/domain/entities/chronicle-preparation";
```

- [ ] **Step 2: Move the orchestration body**

Copy the entire body from route.ts lines ~80–1530 (from preparation loading through the stream's `start()` callback logic) into `executeChronicleGeneration()`. Replace every `controller.enqueue(encoder.encode(\`data: ${JSON.stringify(X)}\n\n\`))`with`emit(X)`.

Key transformations:

- `controller.enqueue(...)` → `emit({...})`
- `container.X` → `deps.X`
- `session.user.id` → `input.userId`
- `municipalityId` → `input.municipalityId`
- `parsed.data.X` → `input.X`
- `request.signal` → `abortSignal` parameter
- `isDev` → `process.env.NODE_ENV === "development"` (keep as-is, it's a runtime check)
- Error handling: the use case should throw errors; the route catches them.
- The `DOMException` / `AbortError` handling stays in the use case (cleanup on abort).

- [ ] **Step 3: Verify TypeScript compiles**

Run: `npx tsc --noEmit`
Expected: 0 errors

- [ ] **Step 4: Commit**

```bash
git add src/application/use-cases/execute-chronicle-generation.ts
git commit -m "feat: move generation orchestration into executeChronicleGeneration use case"
```

---

### Task 3: Rewrite the route as a thin HTTP adapter

**Files:**

- Rewrite: `src/app/api/chronicle/generate/route.ts`

- [ ] **Step 1: Rewrite route to only handle HTTP concerns**

The route should:

1. Authenticate (auth)
2. Parse + validate request body (Zod)
3. Get container
4. Create SSE ReadableStream
5. Call `executeChronicleGeneration(deps, input, emit, abortSignal)`
6. Return Response

```typescript
import { NextResponse } from "next/server";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { generateDraftSchema } from "@/application/validators/chronicle-entry";
import {
  executeChronicleGeneration,
  type ProgressEvent,
} from "@/application/use-cases/execute-chronicle-generation";

export const maxDuration = 3600;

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
  const parsed = generateDraftSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0].message },
      { status: 400 },
    );
  }

  const container = getContainer();
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const emit = (event: ProgressEvent) => {
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(event)}\n\n`),
        );
      };

      try {
        await executeChronicleGeneration(
          {
            chronicleEntryRepository: container.chronicleEntryRepository,
            knowledgeItemRepository: container.knowledgeItemRepository,
            municipalityRepository: container.municipalityRepository,
            aiGenerationRepository: container.aiGenerationRepository,
            chroniclePreparationRepository:
              container.chroniclePreparationRepository,
            municipalitySourceRepository:
              container.municipalitySourceRepository,
            userRepository: container.userRepository,
            aiService: container.aiService,
            chmuService: container.chmuService,
          },
          {
            municipalityId: session.user.municipalityId,
            userId: session.user.id,
            ...parsed.data,
          },
          emit,
          request.signal,
        );
      } catch (error) {
        // Use case handles its own cleanup; route just closes the stream
        if (!(error instanceof DOMException && error.name === "AbortError")) {
          emit({
            error:
              error instanceof Error ? error.message : "Generování selhalo",
          });
        }
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
```

**Note:** The only infrastructure import remaining is `auth` — this is the accepted pattern across all routes.

- [ ] **Step 2: Verify TypeScript compiles**

Run: `npx tsc --noEmit`
Expected: 0 errors

- [ ] **Step 3: Verify tests pass**

Run: `npx vitest run`
Expected: 70/70 pass

- [ ] **Step 4: Verify build**

Run: `npx next build`
Expected: Build succeeds, all routes generated

- [ ] **Step 5: Commit**

```bash
git add src/app/api/chronicle/generate/route.ts
git commit -m "refactor: rewrite generate route as thin HTTP adapter over use case"
```

---

### Task 4: Fix the sections route violation

**Files:**

- Create: `src/application/use-cases/resolve-chronicle-sections.ts`
- Modify: `src/app/api/chronicle/sections/route.ts`

- [ ] **Step 1: Create resolve-chronicle-sections use case**

```typescript
// src/application/use-cases/resolve-chronicle-sections.ts
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import { resolveSections } from "@/infrastructure/ai/prompts/chronicle-draft";

interface ResolveSectionsDeps {
  municipalityRepository: MunicipalityRepository;
}

export async function resolveChroniclesSections(
  deps: ResolveSectionsDeps,
  municipalityId: string,
) {
  const municipality =
    await deps.municipalityRepository.findById(municipalityId);
  return resolveSections(municipality?.chronicleStyleText ?? undefined);
}
```

- [ ] **Step 2: Update sections route**

```typescript
// src/app/api/chronicle/sections/route.ts
import { NextResponse } from "next/server";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { resolveChroniclesSections } from "@/application/use-cases/resolve-chronicle-sections";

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
  const sections = await resolveChroniclesSections(
    { municipalityRepository: container.municipalityRepository },
    session.user.municipalityId,
  );
  return NextResponse.json(sections);
}
```

- [ ] **Step 3: Verify build + tests**

Run: `npx tsc --noEmit && npx vitest run`
Expected: 0 TS errors, 70/70 tests

- [ ] **Step 4: Commit**

```bash
git add src/application/use-cases/resolve-chronicle-sections.ts src/app/api/chronicle/sections/route.ts
git commit -m "refactor: extract resolveSections into application use case"
```

---

### Task 5: Verify architecture compliance

- [ ] **Step 1: Grep for infrastructure imports in app layer**

Run: `grep -rn '@/infrastructure' src/app/ --include='*.ts' --include='*.tsx' | grep -v '/auth/' | grep -v '.test.'`

Expected: Only `@/infrastructure/auth/auth` imports remain (the accepted auth pattern). No more imports of `provider-registry`, `prompts/chronicle-draft`, or `model-profiles`.

- [ ] **Step 2: Run full test suite + build**

Run: `npx tsc --noEmit && npx vitest run && npx next build`
Expected: All pass.

- [ ] **Step 3: Commit if any straggling fixes were needed**

---

## Error handling contract

The use case (`executeChronicleGeneration`) handles:

- **AbortError**: Cleanup (mark entry not-generating, save partial cache), then re-throws so the route knows the client disconnected.
- **Business errors**: Emits `{ error: message }` via `emit()` before throwing, so the SSE client gets the error.
- **Entry status**: Sets `generatingStatus: "generating"` at start, clears it on success, sets `"failed"` on error.

The route handles:

- **AbortError**: Silently close stream (client is gone).
- **Other errors**: Emit error event (if use case didn't already), close stream.
