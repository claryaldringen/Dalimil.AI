# Materials as a Chronicler's Notes – Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The materials of a chronicle year hold only what a chronicler would note about that year, instead of everything any source contains.

**Architecture:**

- The helper model gets the chronicle year and a chronicler's rules instead of "extract everything".
- Items read for a year carry `metadata.year`.
- The year's materials (`loadYearMaterials`) keep only items of that year.
- The detection of missing public data keeps its wider window.

**Tech Stack:** TypeScript, Next.js 16, Vitest, AI SDK (`generateObject`), Drizzle.

**Spec:** `docs/plans/2026-12-10-materials-as-chronicler-notes-design.md`

## Global Constraints

- Code, comments and commits in English; the helper prompt in Czech; UI in Czech with "vy".
- Commit straight to master and push (`git push -q origin master`). Never force-push. Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- No paid AI calls. The Račice re-reading runs with `SIMULATE_MODELS=1` and empty API keys; subagents answer for the helper model.
- Edit server-imported files only when `.dev-model/requests` is empty. Check this in its own call; HMR kills a running chat turn.
- DB changes only on the local dev DB.
- Tests: `perl -e 'alarm 400; exec @ARGV' yarn test > /private/tmp/claude-503/s/838564414420/scratchpad/suite.log 2>&1`. Types: `npx tsc --noEmit 2>&1 | grep -v "^\.next\|^  "`.

## Review Focus

1. An item dated 31 Dec or 1 Jan belongs to its own year only, in the server's time zone too (Task 1 test).
2. An item with a date range over the new year (`dateEnd`) belongs to both years (Task 1 test).
3. The user's own undated facts (`manual`, `question`) stay in every year's materials. Old undated items without `metadata.year` leave (Task 1 test).
4. A file attached before the chronicle has a year (setup chat) is still read: dated items work, nothing gets a year (Task 3 test).
5. Reading a website document or a link again keeps `metadata.year`, while the caller adds its own metadata (Task 4 test).

---

### Task 1: The year's materials are only that year

**Files:**

- Modify: `src/application/chronicle/materials.ts`
- Test: `src/application/chronicle/__tests__/materials.test.ts`

**Interfaces:**

- Produces:
  - `isMaterialOfYear(item: Pick<KnowledgeItem, "date" | "dateEnd" | "sourceType" | "metadata">, year: number): boolean`
  - `loadYearMaterials` (same signature) now filters with it.
- `filterItemsForYear` in `chronicle-sources.ts` stays as it is. Only `findMissingPublicSources` uses it.

Ruling: `findMissingPublicSources` keeps the ±2-year window.

- **Why:** it detects whether public data was downloaded. A year without elections would otherwise report "elections missing" forever.
- **Cost if wrong:** public data of a neighbouring year can hide a real gap.

- [ ] **Step 1: Write the failing tests** in `materials.test.ts`, `describe("isMaterialOfYear")`:
  - "keeps an item dated within the year": `date: new Date(2024, 5, 4)` → `true` for 2024.
  - "leaves out other years":
    - `new Date(2026, 8, 29)` → `false` for 2024;
    - `new Date(2023, 11, 31)` → `false` for 2024.
  - "keeps the year's first and last day only in that year":
    - `new Date(2024, 0, 1)` and `new Date(2024, 11, 31)` → `true` for 2024;
    - `new Date(2024, 11, 31)` → `false` for 2025.
  - "keeps a range that reaches into the year": `date: new Date(2023, 11, 20), dateEnd: new Date(2024, 0, 6)` → `true` for 2023 and 2024, `false` for 2025.
  - "keeps an undated item read for the year": `date: null, metadata: { year: 2024 }` → `true` for 2024, `false` for 2025.
  - "leaves out undated items of no year":
    - `sourceType: "crawl", date: null, metadata: {}` → `false`;
    - `sourceType: "api", date: null, metadata: {}` → `false`.
  - "keeps the user's own undated facts": `sourceType: "manual"` and `"question"`, `date: null, metadata: {}` → `true`.
  - `loadYearMaterials` test "loads only the year's materials": a repository fake returning one 2024 item, one 2026 item and one undated crawl item → only the 2024 item comes back.
- [ ] **Step 2: Run** `npx vitest run src/application/chronicle/__tests__/materials.test.ts`.
      Expected: FAIL, `isMaterialOfYear` is not exported.
- [ ] **Step 3: Implement** `isMaterialOfYear` in `materials.ts`:
  - compare `getFullYear()` of `date` and of `dateEnd ?? date` with the year;
  - an undated item counts when `metadata.year === year` or `sourceType` is `"manual"` or `"question"`.

  `loadYearMaterials` filters with it instead of `filterItemsForYear`. Update the header comment ("All materials of a chronicle year").

- [ ] **Step 4: Run** the same file, then `src/application/chronicle` and `src/application/mcp`.
      Expected: PASS (fix older tests that relied on the ±2 window by giving their items the year).
- [ ] **Step 5: Commit** "Keep only the year's items in a chronicle's materials".

### Task 2: The helper writes a chronicler's notes

**Files:**

- Modify: `src/infrastructure/ai/prompts/process-document.ts`
- Test: `src/infrastructure/ai/prompts/__tests__/process-document.test.ts`

**Interfaces:**

- Produces: `buildDocumentProcessingPrompt(text, fileName, chunkIndex?, totalChunks?, municipalityName?, year?: number | null): string`

- [ ] **Step 1: Write the failing tests:**
  - "asks for a chronicler's notes about the year": with `year: 2024` and name "Račice" the prompt contains `"roku 2024"` and `"Račice"`. It contains neither `"VŠECHNY informace"` nor `"Neslučuj"`.
  - "keeps names, numbers and dates inside an item": contains `"jména, čísla, data"`.
  - "makes one item of a regulation": contains `"vyhláška"` and `"jedna položka"`.
  - "leaves out lists, contacts, opening hours and other years": contains `"kontakty"`, `"otevírací doby"` and `"jiných let"`.
  - "allows no items": contains `"žádnou položku"`.
  - "without a year it does not name one": with `year` omitted it does not contain `"roku "`.
- [ ] **Step 2: Run** `npx vitest run src/infrastructure/ai/prompts/__tests__/process-document.test.ts`.
      Expected: the new tests FAIL.
- [ ] **Step 3: Rewrite the prompt's intro and the "Jak extrahovat" rules** as a chronicler's notes:
  - With a year: "z dokumentu vypiš, co by si kronikář obce {name} poznamenal o roce {year}".
  - One item per thing that happened, keeping its names, numbers, dates and places.
  - A regulation, directive, budget measure or contract is one item: what, who approved it, when.
  - Leave out lists, directories, contacts, opening hours, general descriptions of the municipality and things from other years.
  - A weather month or a population month stays one item.
  - If the document holds nothing for the chronicle, return no item ("žádnou položku").

  Keep the type and category lists, the date and confidence rules, the municipality line and the chunk note.

- [ ] **Step 4: Run** the test file.
      Expected: PASS.
- [ ] **Step 5: Commit** "Ask the helper for a chronicler's notes about the year".

### Task 3: The processor knows the year; attached files pass it

**Files:**

- Modify: `src/domain/services/document-processor-service.ts`
- Modify: `src/infrastructure/ai/document-processor-service-impl.ts`
- Modify: `src/application/use-cases/process-upload.ts`
- Modify: `src/app/api/uploads/route.ts`
- Modify: `src/components/workspace/chat-panel.tsx`
- Modify: `src/components/workspace/chronicle-workspace.tsx`
- Test:
  - `src/infrastructure/ai/__tests__/document-processor-service-impl.test.ts`
  - `src/application/use-cases/__tests__/process-upload.test.ts`
  - `src/app/api/uploads/__tests__/*`
  - a chat-panel upload test

**Interfaces:**

- Consumes: `buildDocumentProcessingPrompt(..., year)` (Task 2).
- Produces:
  - `processDocument(modelId, text, fileName, municipalityId, uploadId, uploadedBy, options?: { year?: number | null; onProgress?: (current: number, total: number) => void })`. Items get `metadata: { fileName, year }` when a year is given, else `{ fileName }`.
  - `processUpload(deps, uploadId, year?: number | null)`.
  - The uploads POST reads an optional form field `year` (an integer 1000–2999, otherwise ignored).
  - `ChatPanel` gets the prop `uploadYear?: number | null` and appends `year` to the upload form. `ChronicleWorkspace` passes `entry.year`; the setup chat passes nothing.

- [ ] **Step 1: Write the failing tests:**
  - processor "tells the helper model the year": the prompt sent to the mocked `generateObject` contains `"roku 2024"`.
  - processor "marks the items with the year": `items[0].metadata` equals `{ fileName: "x.pdf", year: 2024 }`.
  - processor "reports progress through the options": `onProgress` is called with `(1, 1)`.
  - processUpload "reads a file for the chronicle year": `processDocument` is called with `options.year === 2024`.
  - processUpload "reads a file without a year before the chronicle has one": `options.year` is `null` or `undefined`.
  - route "passes the chronicle year to the processing": form `year=2024` → `processUpload` gets `2024`. A form with `year=abc` → `null`.
  - chat panel "sends the chronicle year with an attached file": with `uploadYear={2024}` the posted FormData has `year` = `"2024"`.
- [ ] **Step 2: Run** these test files.
      Expected: FAIL.
- [ ] **Step 3: Implement** the signatures above. Update every caller of `processDocument` to the options form; Task 4 passes the year for the chat readers.
- [ ] **Step 4: Run** these tests and `npx tsc --noEmit`.
      Expected: PASS, no type errors.
- [ ] **Step 5: Commit** "Read attached files for the chronicle year".

### Task 4: The chat's readers and saved facts carry the year

**Files:**

- Modify: `src/application/chronicle/chronicle-content.ts`
- Modify: `src/application/use-cases/website-documents.ts`
- Modify: `src/application/chronicle/read-linked-page.ts`
- Modify: `src/infrastructure/ai/agent-tools/extract-from-url-tool.ts`
- Modify: `src/infrastructure/ai/agent-tools/save-knowledge-items-tool.ts`
- Modify: `src/application/chat/read-website-documents-tool.ts`
- Modify: `src/application/chat/chronicle-chat-tools.ts` (useChronicleContent)
- Modify: `src/application/mcp/writing-tools.ts` (add_document)
- Test: the matching `__tests__` files

**Interfaces:**

- Consumes: `processDocument(..., { year })` (Task 3).
- Produces: a required `year: number` in the inputs of:
  - `useChronicleContent(deps, { ..., year })`;
  - `readWebsiteDocument(deps, { ..., year })`;
  - `readLinkedPage(deps, { ..., year })`.

  Callers pass `ctx.year` or `entry.year`.

- [ ] **Step 1: Write the failing tests:**
  - chronicle-content "reads the older chronicle's content for the chronicle year": `processDocument` options `year === 2024`.
  - website-documents "keeps the year when it adds the document's name": the saved items' metadata equals `{ fileName: <label>, year: 2024 }`.
  - read-linked-page "keeps the year when it adds the link": metadata has `year: 2024`, `extractedFrom` and `pageTitle`.
  - save-knowledge-items "marks saved facts with the chronicle year": `metadata: { year: <ctx.year> }`.
  - writing-tools add_document "marks the document with the chronicle's year": `metadata.year === entry.year`.
- [ ] **Step 2: Run** them.
      Expected: FAIL.
- [ ] **Step 3: Implement.**
  - The callers that set their own metadata spread the processor's first: `{ ...item.metadata, fileName: input.label }`.
  - `extract-from-url-tool` and the website-documents tool pass `ctx.year`.
- [ ] **Step 4: Run** the full suite and tsc.
      Expected: all PASS, tsc clean.
- [ ] **Step 5: Commit** "Mark what the chat reads and saves with the chronicle year", then update `CLAUDE.md`:
  - materials are a chronicler's notes of the year;
  - only the year's items count;
  - a pointer to the design doc.

  Commit the `CLAUDE.md` change with the same push.

### Task 5: Read Račice's materials again (local DB, not committed)

**Interfaces:** consumes `useChronicleContent`, `readWebsiteDocument` and `readLinkedPage` with `year: 2024` (Task 4).

- [ ] **Step 1:** Record the counts before:
  - per source, as in the conversation's query;
  - the year's materials: `loadYearMaterials(…, 2024).length` via a tsx script.
- [ ] **Step 2:** Check that `.dev-model/requests` is empty. Write `src/__x.mts`, which:
  1. calls `useChronicleContent` for upload `d5153492-e83f-4d42-8e78-c8f561d2dd87` with `use: false`, then `use: true`, `year: 2024`;
  2. for each distinct `source_url` of crawl items with `metadata->>'fileName'`, deletes those items and calls `readWebsiteDocument` with its label and `year: 2024`;
  3. calls `readLinkedPage` for the vodnistav.cz link (it replaces the link's items).

  Run it with `SIMULATE_MODELS=1 ANTHROPIC_API_KEY= OPENAI_API_KEY=` and answer every helper request with a Haiku subagent (standard brief).

- [ ] **Step 3:** Record the counts after. Remove `src/__x.mts`.
- [ ] **Step 4:** Report the before and after to Martin, with a few examples of the new items.
