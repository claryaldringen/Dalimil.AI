# Public data at write time – Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Materials (podklady) are only what the user gave. Public data is
downloaded when the writer, the planner or the second reader needs it, and
is never stored. The municipality website stays as a cache of extracts.

**Architecture:**

- New module `src/application/public-data/`:
  - readers that return entries instead of saving items;
  - a loader that fetches the sources that apply, in parallel, with a
    timeout, one retry and a 24 h in-memory cache;
  - one formatter, shared by the writing prefix, chat search and MCP.
- The writing prefix gets three blocks: `OD UŽIVATELE`, `WEB OBCE` and
  `VEŘEJNÁ DATA`.
- The chat, MCP and the municipality page stop downloading or listing
  public data as materials.
- A script deletes the stored `api` items.

**Tech Stack:** Next.js 16, TypeScript strict, Vitest, Drizzle/PostgreSQL
(schema by `db:push`; there are no migration files), Vercel AI SDK 6.

**Spec:** `docs/plans/2026-12-10-public-data-at-write-time-design.md`

## Global Constraints

- **Language:** all user-facing text is in Czech. Use the en dash "–" (U+2013), never "—". Code, comments and commit messages are in English. Every commit ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Layers:** `domain` imports nothing; `application` imports `domain` (follow the existing imports, add no new layer breaks); `infrastructure` implements `domain` interfaces.
- **Tests:** no real network and no paid model call. Fake the services (`chmuService`, `budgetService`, `populationService`, `munipolisService`) and `fetch`.
- **Shared cache:** the writer, the planner and the second reader send the identical system message and the identical first (cached) user part. `src/infrastructure/ai/__tests__/ai-service-impl*.test.ts` pins this and must stay green.
- **Wording:** Dalimil never says "podklady" or "materiály" to the user (`WORKFLOW_RULES.talkAboutTheYear`).
- **Loading:**
  - the cache holds a source for `PUBLIC_DATA_CACHE_MS = 24 * 60 * 60 * 1000`;
  - each attempt has a timeout of `PUBLIC_SOURCE_TIMEOUT_MS = 45_000`;
  - a failed attempt is retried exactly once;
  - Munipolis applies only when `|year − current year| ≤ 2`.
- **Website memory** (`website_documents` → `config.read`):
  - entries are `{ url, year, hash, checkedAt }`;
  - already-read documents are checked again at most once per municipality and year, every `DOCUMENT_RECHECK_MS = 24 * 60 * 60 * 1000`.
- **Origins:**
  - user's materials are `upload`, `external`, `manual`, `question` and `web`;
  - the website is `crawl`;
  - `api` is no longer read anywhere.

## Review Focus

1. **Missing codes:** a municipality without IČO, ČSÚ code or Munipolis slug does not fail a write. Those sources are listed as not applicable, with a Czech reason, and are never fetched. Test in Task 2.
2. **Hanging source:** a source that never answers is given up after the timeout and one retry. The other sources are still used. Test in Task 2.
3. **Rewrites in a row:** a second `writeSection` within 24 h downloads nothing again. Test in Task 2, pinned at the loader.
4. **Abort while loading:** `writeChronicle` aborted during public data loading writes no chapter and starts no review. Test in Task 3.
5. **Old memory entries:** a document remembered as a bare URL string (before hashes) is not re-read by the model. It gets its hash at the next check. Test in Task 6.
6. **Searching public data:** a search for "rozpočet" in the chat finds the budget from public data, now that it is not stored. Test in Task 4.

---

### Task 1: Readers that return public data instead of saving it

**Files:**

- Create: `src/application/public-data/types.ts`.
- Modify:
  - `src/application/use-cases/fetch-wikipedia-events.ts`;
  - `fetch-weather.ts`;
  - `fetch-election-results.ts`;
  - `fetch-population.ts`;
  - `fetch-munipolis.ts`;
  - `chronicle-sources.ts` (the budget part and the move of `PUBLIC_SOURCES` and `PUBLIC_SOURCE_LABELS`, re-exported from the old place).
- Test: `src/application/public-data/__tests__/readers.test.ts`.

**Interfaces:**

- Produces, in `types.ts`:
  - `PUBLIC_SOURCES`, `PublicSource` and `PUBLIC_SOURCE_LABELS` (moved unchanged);
  - `interface PublicDataEntry { source: PublicSource; title: string; content: string; type: KnowledgeItemType; category: string | null; date: Date | null; dateEnd: Date | null; sourceUrl: string | null; tags: string[] }`.
- Produces, next to each fetcher:
  - `readWikipediaEvents(year: number): Promise<PublicDataEntry[]>`;
  - `readWeather(deps: { chmuService; municipalitySourceRepository }, municipality: Municipality, year: number): Promise<PublicDataEntry[]>`;
  - `readElectionResults(deps: { municipalitySourceRepository }, municipality: Municipality, year: number): Promise<PublicDataEntry[]>`;
  - `readBudget(deps: { budgetService }, municipality: Municipality, year: number): Promise<PublicDataEntry[]>`;
  - `readPopulation(deps: { populationService }, municipality: Municipality, year: number): Promise<PublicDataEntry[]>`;
  - `readMunipolis(deps: { munipolisService }, municipality: Municipality, year: number): Promise<PublicDataEntry[]>`.
- Deps the readers do not use can be dropped from that reader's deps type.
- Each reader returns what its fetcher would save today, with the same `title`, `content`, `type`, `category`, `date`, `sourceUrl` and `tags`.
- Readers never touch `knowledgeItemRepository` or `userRepository`.
- `readWeather` may still pick and remember the ČHMÚ station: that is configuration.
- `readBudget` asks `budgetService.fetchBudgetsForIcos([municipality.ico], year)`.
- `readPopulation` uses the single-municipality call that `fetchPopulation` uses.
- `readMunipolis` keeps only the posts dated in `year`.
- The old `fetch*` functions keep their signatures for now: they call the reader, then dedupe and save as before. Nothing outside these files changes in this task.

- [ ] **Step 1: Write the failing tests.** One per reader, with fake services. Each asserts:
  - the entries' `content` and `category` equal what the fetcher's test or code saves today. Wikipedia gives `national` and `world` entries with tags `["wikipedie","republika"]` or `["wikipedie","svet"]`. Weather gives one entry per month with category `pocasi`. Budget gives one entry titled `Rozpočet obce 2024 – souhrn` with `type: "statistic"`. The title changes from the em dash to the en dash; update any test that pins the old title.
  - no repository `create`, `createMany` or `findByContentHash` is called;
  - `readMunipolis` drops a post dated in another year.
- [ ] **Step 2:** Run `npx vitest run src/application/public-data`. Expected: FAIL (the modules do not exist).
- [ ] **Step 3:** Implement `types.ts` and the six readers. Extract the parsing and formatting from each fetcher. The fetcher then calls its reader.
- [ ] **Step 4:** Run `npx vitest run src/application/public-data src/application/use-cases`. Expected: PASS. The existing fetcher tests (`chronicle-sources`, `fetch-weather`, `public-data-status`) still pass unchanged.
- [ ] **Step 5:** Commit: "Read public data without saving it".

### Task 2: The public data loader

**Files:**

- Create: `src/application/public-data/load-public-data.ts`.
- Test: `src/application/public-data/__tests__/load-public-data.test.ts`.

**Interfaces:**

- Consumes the readers from Task 1, and `hasElectionsIn` from `fetch-election-results.ts`.
- Produces:
  - `interface PublicSourceStatus { source: PublicSource; label: string; applies: boolean; reason?: string }`;
  - `publicSourcesFor(m: Pick<Municipality, "ico" | "cisObce" | "munipolisSlug">, year: number, now?: Date): PublicSourceStatus[]`, in `PUBLIC_SOURCES` order. Reasons, verbatim:
    - budget without `ico`: `chybí IČO obce`;
    - population without `cisObce`: `chybí kód obce ČSÚ`;
    - elections when `!hasElectionsIn(year)`: `v roce ${year} nebyly volby`;
    - munipolis without slug: `obec nemá profil na Munipolis`;
    - munipolis out of ±2 years: `Munipolis dává jen nejnovější hlášení`;
    - wikipedia and weather always apply.
  - `interface PublicData { year: number; entries: PublicDataEntry[]; failed: { source: PublicSource; label: string; error: string }[]; notApplicable: PublicSourceStatus[] }`;
  - `type LoadPublicDataDeps = { chmuService; budgetService; populationService; munipolisService; municipalitySourceRepository }`, typed from the domain;
  - `loadPublicData(deps: LoadPublicDataDeps, input: { municipality: Municipality; year: number; abortSignal?: AbortSignal }): Promise<PublicData>`. It never throws on a source failure, but rethrows the caller's abort;
  - `formatPublicData(data: PublicData): string`. One block per applicable source:
    - `## ${label}` followed by the entries, formatted by `formatMaterialItem` from `materials.ts` over `publicDataAsItems`;
    - a source that returned nothing gives `## ${label}: pro rok ${year} nic`;
    - a failed source gives `## ${label}: teď se nepodařilo stáhnout (${error})`;
    - with no applicable source, the result is `(žádná veřejná data)`.
  - `publicDataAsItems(data: PublicData): KnowledgeItem[]`: synthetic items with `id` `public:${source}:${index}`, `sourceType: "api"`, `metadata: { year }`, and the remaining required fields given neutral values;
  - `clearPublicDataCache(): void`, for tests.
- The cache is a module-level `Map` keyed by `${source}:${municipality.id}:${year}`. It holds successful results only, for `PUBLIC_DATA_CACHE_MS`.
- Errors reach the user through `failed[].error`. Long errors are shortened like today's `shortError`.

- [ ] **Step 1: Write the failing tests:**
  - `publicSourcesFor`: each reason above for a municipality missing that code; Munipolis is not applicable for `year = now.year − 3`; elections are not applicable for 2023 and applicable for 2024.
  - `loadPublicData` runs only the applicable readers. Assert through fake services that the budget service is never called without an IČO.
  - A reader that rejects twice ends in `failed` with its label. The other sources' entries are present. The reader was called exactly twice.
  - A reader that never resolves is given up. Use fake timers and advance by `2 * PUBLIC_SOURCE_TIMEOUT_MS`. It is in `failed`, and the others are in `entries`.
  - A second `loadPublicData` for the same municipality and year within 24 h calls no service. After advancing 24 h + 1 ms, it calls them again.
  - An aborted `abortSignal` rejects with the abort reason.
  - `formatPublicData` gives the three block forms above, in `PUBLIC_SOURCES` order.
- [ ] **Step 2:** Run `npx vitest run src/application/public-data`. Expected: FAIL.
- [ ] **Step 3:** Implement `load-public-data.ts`.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit: "Load the year's public data when it is needed".

### Task 3: The writer, planner and second reader get three blocks

**Files:**

- Modify:
  - `src/application/chronicle/materials.ts`;
  - `src/application/chronicle/writing-context.ts`;
  - `src/domain/services/ai-service.ts` (`WritingPrefix`);
  - `src/infrastructure/ai/prompts/chronicle-writer.ts`;
  - `src/application/chronicle/write-chronicle.ts`, `write-section.ts` and `plan-chronicle.ts`.
- Tests:
  - `src/application/chronicle/__tests__/{materials,write-chronicle,plan-chronicle}.test.ts`;
  - the `draftSection` tests, wherever `grep -rln draftSection src --include=*.test.ts` finds them (today in `src/application/chat/__tests__/chronicle-chat-tools.test.ts`);
  - `src/infrastructure/ai/prompts/__tests__/chronicle-writer.test.ts`;
  - `src/infrastructure/ai/__tests__/ai-service-impl*.test.ts`.

**Interfaces:**

- Consumes `loadPublicData`, `formatPublicData`, `PublicData` and `LoadPublicDataDeps` (Task 2).
- Produces:
  - in `materials.ts`, `MATERIAL_ORIGINS = ["upload", "external", "manual", "question", "web"]` and `WEBSITE_ORIGINS = ["crawl"]`;
  - `loadYearMaterials(...)` returns only items whose origin is in `MATERIAL_ORIGINS`, same signature;
  - new `loadYearWebsite(deps, municipalityId, year): Promise<KnowledgeItem[]>`, which applies the same year rule to `WEBSITE_ORIGINS`;
  - `WritingPrefix = { guide: string; materials: string; website: string; municipalityContext: string | null; publicData: string }`;
  - `loadWritingContext(deps: WritingContextDeps, entryId, municipalityId, publicData: PublicData)`. The materials budget is split: `MATERIALS_BUDGET_CHARS` (240 000) gives 160 000 to the user's materials and 80 000 to the website, and `materialsNote` joins both notes;
  - `writeChronicle`, `draftSection` and `planChronicle` deps add `LoadPublicDataDeps`;
  - their results add `failedSources: string[]`, the labels of `publicData.failed`.
- The cached user part of `prefixMessages` is, in this order:
  - `OD UŽIVATELE:\n${materials}`;
  - `\n\nWEB OBCE:\n${website || "(nic)"}`;
  - the existing `O OBCI` block;
  - `\n\nVEŘEJNÁ DATA:\n${publicData}`.
- `WRITER_SYSTEM` says: use only facts from these sources (what the user gave, the municipality's website, the public data) and from the user.
- The plan task (`buildPlanMessages`) adds: a public source that could not be downloaded is never a question for the user.
- `writeChronicle` calls `loadPublicData` once, before the first chapter, with the run's `abortSignal`, and reuses it for every chapter and review. `draftSection` and `planChronicle` call it per call.

- [ ] **Step 1: Write the failing tests:**
  - `loadYearMaterials` drops `api` and `crawl` items; `loadYearWebsite` returns `crawl` items of the year only;
  - `buildChapterMessages`, `buildPlanMessages` and `buildReviewMessages` have a cached first part that contains `OD UŽIVATELE:`, `WEB OBCE:` and `VEŘEJNÁ DATA:` in that order, and no `PODKLADY:`;
  - the plan task text contains `never a question for the user`;
  - `writeChronicle` with two chapters calls the loader's services once. Count a fake service's calls, after `clearPublicDataCache()`;
  - `writeChronicle` aborted while `loadPublicData` is pending rejects or ends aborted with no `replaceSection` and no `reviewChapter` call;
  - a failed source appears in `failedSources` of `writeChronicle`, `draftSection` and `planChronicle`;
  - the existing shared-prefix HTTP test still passes.
- [ ] **Step 2:** Run `npx vitest run src/application/chronicle src/infrastructure/ai`. Expected: FAIL on the new tests.
- [ ] **Step 3:** Implement. Pass `ctx.container` (or `buildSourcesDeps`-style deps) where the three use cases are called. `tool-deps.ts` shows how the container is turned into deps.
- [ ] **Step 4:** Run `npx vitest run` and `npx tsc --noEmit`. Expected: PASS, clean.
- [ ] **Step 5:** Commit: "Give the writer the user's materials, the website and fresh public data".

### Task 4: Dalimil's chat without stored public data

**Files:**

- Modify:
  - `src/application/chat/chronicle-chat-tools.ts`;
  - `src/application/use-cases/run-chronicle-chat.ts`;
  - `src/infrastructure/ai/prompts/chronicle-chat-system.ts`;
  - `src/application/chat/to-model-messages.ts`;
  - `src/lib/activity.ts` and `src/lib/chronicle-chat.ts`, only if they name `fetchPublicData`.
- Tests:
  - `src/application/chat/__tests__/{chronicle-chat-tools,to-model-messages}.test.ts`;
  - `src/infrastructure/ai/prompts/__tests__/chronicle-chat-system.test.ts`;
  - `src/application/use-cases/__tests__/run-chronicle-chat.test.ts`;
  - the workspace tests that list tool names.

**Interfaces:**

- Consumes `loadPublicData`, `publicSourcesFor` and `publicDataAsItems` (Task 2), `loadYearWebsite` (Task 3), and `failedSources` from the write and plan results (Task 3).
- Changes:
  - **`fetchPublicData` is removed.**
  - **`searchMaterials`** searches `loadYearMaterials`, `loadYearWebsite` and `publicDataAsItems(await loadPublicData(...))`, so it uses the cache. With `events`, it lists `publicDataAsItems` entries of category `national` or `world`. Description: "Searches everything the writer sees for the year: what the user gave, the municipality's website and the public data (events, weather, elections, population, budget) …". Keep the rest of the guidance.
  - **`getSources`** returns:
    - `{ materials: { total, byOrigin } }` for the user's materials;
    - `website: { items: number }`;
    - `publicData: { label: string; applies: boolean; reason?: string }[]` from `publicSourcesFor`.

    Description: it does not download; the writer gets the applicable sources "if the source responds".

  - **`writeChronicle`, `writeSection` and `planChronicle`** call `waitForContextDiscovery` before writing or planning (the codes and the station come from it). They return `failedSources` when it is not empty. Their descriptions append the shared constant `FAILED_SOURCES`: "When `failedSources` is not empty, say in one sentence which chapter stayed without data because the source is not responding now, and offer to try again later with offerChoices; never ask the user for what a public source gives."
  - **System prompt:** `missingPublicData` is replaced by `unavailablePublicData?: string[]`, made of `${label}: ${reason}` for the sources that do not apply because of a missing IČO or ČSÚ code. The line reads `Public data the writer cannot get: …` and is omitted when the list is empty. `run-chronicle-chat.ts` builds it from `publicSourcesFor`.
  - **`CHRONICLE_CREATED_TEXT`** becomes "[The chronicle has just been created. Start it: read the municipality's website and this year's documents on it, then say what you know about the year and what not, and go on.]".
  - **`removeFacts`** description: drop "or public data".

- [ ] **Step 1: Write the failing tests:**
  - the tools object has no `fetchPublicData`;
  - `searchMaterials({ query: "rozpočet" })` returns a hit whose content comes from a fake budget service;
  - `searchMaterials({ events: "world" })` lists the fake Wikipedia world entries;
  - `getSources` lists the budget as `applies: false, reason: "chybí IČO obce"` for a municipality without an IČO, and never calls a public service;
  - the `writeSection` output has `failedSources` when the weather reader fails;
  - `writeChronicle`, `writeSection` and `planChronicle` descriptions contain `FAILED_SOURCES`;
  - the system prompt contains `Public data the writer cannot get: Rozpočet obce (Monitor státní pokladny): chybí IČO obce`, and does not contain `not downloaded yet`;
  - `CHRONICLE_CREATED_TEXT` does not contain `public data`;
  - the existing test "says every shared rule in the prompt or where the tool is used" still passes.
- [ ] **Step 2:** Run `npx vitest run src/application/chat src/infrastructure/ai/prompts src/application/use-cases/__tests__/run-chronicle-chat.test.ts`. Expected: FAIL on the new tests.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npx vitest run` and `npx tsc --noEmit`. Expected: PASS, clean.
- [ ] **Step 5:** Commit: "Let Dalimil search fresh public data instead of downloading it".

### Task 5: Claude Code (MCP) reads all three, downloads nothing

**Files:**

- Modify:
  - `src/application/mcp/reading-tools.ts` (`read_materials`);
  - `src/application/mcp/writing-tools.ts` (remove `fetch_public_data`);
  - `src/infrastructure/ai/prompts/chronicle-workflow.ts` (`CHRONICLE_WORKFLOW`).
- Tests:
  - `src/application/mcp/__tests__/{reading-tools,writing-tools}.test.ts`;
  - `src/app/api/mcp/__tests__/route.test.ts`;
  - `src/infrastructure/ai/prompts/__tests__/chronicle-chat-system.test.ts` (it pins `CHRONICLE_WORKFLOW` rules).

**Interfaces:**

- **`read_materials` pages:**
  - It pages over one list: the user's materials, then the website items, then `publicDataAsItems(loadPublicData(...))`.
  - Each item's line already names its origin (`ORIGIN_LABELS`; `api` shows "veřejná data").
  - Page 1 adds `failedPublicSources: string[]` when not empty.
  - Description: drop "±2 years". It reads what the user gave, the municipality's website and the year's public data.
- **`fetch_public_data`** is gone.
- **`CHRONICLE_WORKFLOW` step 2:** no `fetch_public_data`. It is "Read all materials with read_materials – every page, until page equals pages; they include the year's public data." The rest of the step stays.

- [ ] **Step 1: Write the failing tests:**
  - the tool list has no `fetch_public_data`;
  - `read_materials` pages contain an item from a fake Wikipedia reader, and a website item, after the user's items;
  - `CHRONICLE_WORKFLOW` does not contain `fetch_public_data`.
- [ ] **Step 2:** Run `npx vitest run src/application/mcp src/app/api/mcp src/infrastructure/ai/prompts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npx vitest run` and `npx tsc --noEmit`. Expected: PASS, clean.
- [ ] **Step 5:** Commit: "Read public data in Claude Code instead of downloading it".

### Task 6: The website documents memory by year, with a hash

**Files:**

- Modify:
  - `src/application/chat/read-website-documents-tool.ts`;
  - `src/application/use-cases/website-documents.ts` (`readWebsiteDocument` returns the hash of the downloaded bytes);
  - the knowledge item repository, only if a delete by `sourceUrl`, origin and year is missing.
- Tests:
  - `src/application/chat/__tests__/read-website-documents-tool.test.ts`;
  - `src/application/use-cases/__tests__/website-documents.test.ts`.

**Interfaces:**

- **Memory:** `config.read` holds `{ url: string; year: number; hash: string | null; checkedAt: string }[]`.
  - A legacy entry, a bare string, counts as `{ url, year: <the call's year>, hash: null, checkedAt: "1970-01-01T00:00:00.000Z" }`.
  - `config.checkedAt: Record<string, string>` holds the last recheck per year.
- **`readWebsiteDocument`** returns `{ ok: true; items: number; hash: string } | { ok: false; error: string }`. The hash is SHA-256 of the file bytes.
- **Recheck,** on the first call for a year after `DOCUMENT_RECHECK_MS` since `config.checkedAt[year]`:
  - download every remembered document of that year and hash it;
  - same hash: no model call;
  - `hash: null`: store the hash, with no model call;
  - changed hash: delete the `crawl` items with that `sourceUrl` whose `metadata.year` is that year (or that are dated in it), then read the document again.

  Rechecked documents count toward `MAX_DOCUMENTS_PER_CALL` only when they are read again.

- **Unread** is now decided by the `(url, year)` pairs in memory, not by URL alone. The fallback "already has crawl items with that `sourceUrl`" stays, limited to items of that year.

- [ ] **Step 1: Write the failing tests:**
  - a document remembered for 2024 is unread for 2025;
  - a recheck with an unchanged hash calls no processor;
  - a changed hash deletes only that URL's items of that year and reads it again; an item of the same URL from another year stays;
  - a legacy string entry gets a hash and is not read by the processor;
  - a second call on the same day does not download remembered documents.
- [ ] **Step 2:** Run `npx vitest run src/application/chat/__tests__/read-website-documents-tool.test.ts src/application/use-cases/__tests__/website-documents.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npx vitest run` and `npx tsc --noEmit`. Expected: PASS, clean.
- [ ] **Step 5:** Commit: "Remember website documents per year and read a changed one again".

### Task 7: The municipality page: two tabs of materials, sources as a status

**Files:**

- Modify:
  - `src/components/municipality/materials.tsx`;
  - `municipality-data.tsx`;
  - `src/app/(dashboard)/municipalities/[id]/page.tsx`;
  - `src/app/api/municipalities/[id]/public-data/route.ts`;
  - `src/app/api/municipalities/[id]/knowledge-items/route.ts`;
  - `src/application/use-cases/public-data-status.ts`.
- Delete: `src/components/municipality/materials-public.tsx`.
- Reuse in the data section: the status and crawl start of `materials-website.tsx`; delete the list part.
- Tests:
  - `src/components/municipality/__tests__/{materials,municipality-page}.test.tsx`;
  - `src/app/api/municipalities/[id]/__tests__/materials-routes.test.ts`;
  - `src/application/use-cases/__tests__/public-data-status.test.ts`.

**Interfaces:**

- **`Materials`** has two tabs, `{ id: "files", label: "Soubory a odkazy" }` and `{ id: "facts", label: "Fakta" }`. The search and the year filter stay.
- **`GET /api/municipalities/[id]/public-data?year=`** returns `{ sources: PublicSourceStatus[] }` from `publicSourcesFor`, with no download. `POST` is removed.
- **`publicDataStatus`** is replaced by `publicSourcesFor`. Delete `public-data-status.ts` and its test, or reduce it to a call of `publicSourcesFor`, whichever leaves no dead code.
- **`MunicipalityData`** gets two blocks:
  - "Veřejná data pro psaní": one line per source with its label, and `– ${reason}` when it does not apply;
  - "Web obce": `Přečteno ${pages} stránek a ${documents} dokumentů, naposledy ${date}`, with the existing button that starts reading the website again (`POST …/crawl`).
- **`knowledge-items` route:** `sourceTypes` accepts only the material origins.

- [ ] **Step 1: Write the failing tests:**
  - `Materials` renders exactly the tabs "Soubory a odkazy" and "Fakta";
  - the public-data `GET` returns `applies: false` with `chybí IČO obce` for a municipality without an IČO, and calls no service;
  - `POST` gives 405;
  - the data section shows `Rozpočet obce (Monitor státní pokladny) – chybí IČO obce` and the website status line.
- [ ] **Step 2:** Run `npx vitest run src/components/municipality "src/app/api/municipalities"`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npx vitest run`, `npx tsc --noEmit` and `yarn lint`. Expected: PASS, clean.
- [ ] **Step 5:** Commit: "Show only the user's materials and the sources as a status".

### Task 8: Remove storing, delete stored public data, update the docs

**Files:**

- Delete:
  - `src/app/api/cron/{weather,hydro,news,munipolis}/route.ts`;
  - `src/application/use-cases/fetch-hydro.ts` and `fetch-news.ts`, with their exports in `use-cases/index.ts`;
  - `src/infrastructure/ai/agent-tools/{fetch-budget,fetch-weather,fetch-wikipedia-events,fetch-election-results}-tool.ts`, with their exports in `agent-tools/index.ts`;
  - any adapter that only those files import. Check with `grep`.
- Modify:
  - `src/application/use-cases/chronicle-sources.ts`: remove `fetchPublicSources`, `findMissingPublicSources`, `publicSourceOf`, `filterItemsForYear`, `FetchResult` and the saving `fetchBudget`; keep `sourceHref` if Task 7 uses it;
  - the five `fetch*.ts` use cases: remove the saving wrappers, so only the readers stay;
  - `src/application/chronicle/tool-deps.ts`: `buildSourcesDeps` becomes the `LoadPublicDataDeps` builder;
  - `src/application/use-cases/discover-municipality-context.ts`: stop creating knowledge items; keep `municipality.context`, the codes and the meteo station row;
  - `CLAUDE.md`: the lines the spec names;
  - `docs/plans/2026-12-10-materials-as-chronicler-notes-design.md`: one line at the top pointing to the new design.
- Create:
  - `src/scripts/remove-stored-public-data.ts`;
  - `package.json` script `"db:remove-public-data": "npx tsx src/scripts/remove-stored-public-data.ts"`.
- Tests: update or delete the tests of removed code. Add `src/application/use-cases/__tests__/discover-municipality-context.test.ts` if none exists.

**Interfaces:**

- The script deletes every `knowledge_items` row with `source_type = 'api'` and prints the count. It does nothing else.
- Out of scope: the hydro station picker on the municipality page (`chmu-stations.tsx`, `chmu-config` route) stays. Record it in the final report as a follow-up.

- [ ] **Step 1: Write the failing tests:**
  - context discovery creates no knowledge item: the fake repository's `createMany` is never called;
  - `grep -rn "fetchPublicSources\|findMissingPublicSources\|sourceType: \"api\"" src --include=*.ts | grep -v __tests__` prints nothing except `publicDataAsItems`. Run it as a step check, not a unit test.
- [ ] **Step 2:** Run `npx vitest run src/application/use-cases`. Expected: FAIL on the new test.
- [ ] **Step 3:** Implement the removals, the script and the docs.
- [ ] **Step 4:** Run `npx vitest run`, `npx tsc --noEmit` and `yarn lint`. Expected: PASS, clean. Run the grep check from Step 1. Expected: no other hit.
- [ ] **Step 5:** Commit: "Stop storing public data and remove what stored it".

### Task 9: Live check (controller, not a subagent)

- [ ] **Step 1:** Merge the branch into master.
  1. Restart the dev server: `ANTHROPIC_API_KEY= OPENAI_API_KEY= SIMULATE_MODELS=1 yarn dev`.
  2. Run `yarn db:remove-public-data` on the local database.
  3. Push.
- [ ] **Step 2:** In Račice 2024, ask Dalimil "Napiš prosím znovu kapitolu Počasí". Answer the simulated requests as in `docs/dev/simulated-models.md`.
- [ ] **Step 3:** Check the writer's request (`.dev-model/done/<id>.request.json`):
  - its cached part has `OD UŽIVATELE:`, `WEB OBCE:` and `VEŘEJNÁ DATA:` with monthly weather;
  - `knowledge_items` has no `api` row after the write;
  - the municipality page shows two material tabs and the sources' status.
- [ ] **Step 4:** Report to Martin what was written. Point out that real download times show only on the first run, without the cache.
