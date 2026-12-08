# In-app chronicle workflow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Dalimil in the app follows Martin's workflow (municipality and year → materials → older chronicle as template → plan for this year → writing on request → changes) and writes the chronicle from all materials chapter by chapter; the old curator pipeline goes.

**Architecture:** A shared "writing context" (all year materials within a budget, the guide, the template) feeds two model calls on the municipality's writing model: a planning call (extra chapters + missing information) and a chapter writer (one call per chapter, materials marked for prompt caching). The chronicle chat (Haiku) gets a new system prompt built from the workflow rules shared with the MCP instructions, and new tools around these use cases. The old pipeline (`execute-chronicle-generation`, curator, rules-based coverage, model profiles, `chronicle_preparations`) is deleted.

**Tech Stack:** Next.js 16 App Router, React 19, AI SDK 6 (`ai` 6.0.x, `@ai-sdk/anthropic` 3.x – cache breakpoints via `providerOptions.anthropic.cacheControl`), zod 4, Drizzle + Postgres 17, Vitest (`MockLanguageModelV3` from `ai/test`).

**Spec:** `docs/plans/2026-12-08-chronicle-workflow-design.md` (sections "The workflow in detail", "Shared core", "In-app"). Plan 1 (`docs/plans/2026-12-08-claude-code-plan.md`) is implemented; its shared core (`src/application/chronicle/materials.ts`, `template.ts`, `src/lib/chronicle-outline.ts`, `src/infrastructure/ai/prompts/chronicle-guide.ts`, `chronicle-workflow.ts`) is what this plan builds on.

## Global Constraints

- Work on `master`, commit per task, `git push origin master`; never force-push. Commit messages in English, ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Code, comments and model prompts in English; everything the user sees in Czech, formal "vy"; Czech text uses the en dash "–" with spaces, never "—".
- Models (`src/lib/constants.ts`, `src/lib/ai-models.ts`): the chat runs on `CHAT_MODEL_ID` (Haiku); planning and writing on `resolveWritingModelId(municipality.aiModelId)`; reading an older chronicle on `HELPER_MODEL_ID` (as `/api/municipality/style-reference` does today).
- **No paid model calls** while building or testing: every test uses fakes or `MockLanguageModelV3`; the app is run end to end only on simulated models (Task 0, answered by subagents on Martin's Claude Code subscription, which he allowed). A run on the real API key needs Martin's consent.
- "Write the chronicle" fills the chapters that have no text yet; a chapter that already has text is rewritten only when the user names it (spec, workflow step 5).
- The AI changes the chronicle text only when the user asked; writing the agreed outline counts as asked (spec, anti-goals).
- An older chronicle is never a material for this year (spec, anti-goals).
- Materials are never dropped silently: when they do not fit, the writer is told what was shortened (spec, anti-goals).
- Saving text must not overwrite changes made elsewhere meanwhile: every save re-reads the current text and replaces only its own chapter.
- Schema changes go by `db:push` against the local dev DB only (no live data); no migrations.
- Verification per task: `npx tsc --noEmit`, `yarn lint` (0 errors), `yarn test` (all green). Send long output to a file and read its tail.

## Review Focus

- The user (or Claude Code) edits another chapter while the app is writing → those edits stay; only the chapter being written is replaced. Test: Task 3 `keeps edits made elsewhere while writing`.
- The model's chapter output is not a clean chapter (text before the heading, different case of the heading, a second `#` chapter, or no text at all) → it is saved as one chapter under the requested heading, or the chapter stays empty and is reported. Tests: Task 3 `normalizes the model output to one chapter under the requested heading`, `leaves a chapter empty when the model writes no text`.
- The user says a file is the older chronicle while it is still being processed, or the file has no readable text → a clear Czech refusal, no template saved, no materials deleted. Tests: Task 5 `refuses while the file is still processing`, `refuses a file without readable text`.
- Writing stops midway (the user closes the tab, the network drops) → chapters already written stay, no half-written chapter is saved, no further model calls. Test: Task 3 `stops when aborted and saves no partial chapter`.
- A chronicle with hand-written text but no `#` chapters → "write" first lays the template chapters out under that text and keeps it. Test: Task 3 `applies the template chapters to a text without chapters`.

---

### Task 0: Simulated models for development

Every model call of the app goes through `registry.languageModel(id)` (`src/infrastructure/ai/provider-registry.ts`). With `SIMULATE_MODELS=1` outside production, the registry hands out a simulated model instead: it writes each request to a file and waits for the answer file. During development the answer is written by a Claude Code subagent on the matching model (Haiku for the chat and helper calls, Sonnet for writing), so the app can be run end to end on Martin's subscription without spending the API key (Martin's suggestion, 2026-12-08).

**Files:**

- Create: `src/infrastructure/ai/simulated-model.ts`, `docs/dev/simulated-models.md`
- Modify: `src/infrastructure/ai/provider-registry.ts`, `src/lib/env.ts` (`SIMULATE_MODELS: z.enum(["0", "1"]).optional()`), `.gitignore` (`/.dev-model/`), `CLAUDE.md` (one line under "Vývoj")
- Test: `src/infrastructure/ai/__tests__/simulated-model.test.ts`

**Interfaces:**

- Produces:
  ```ts
  export const SIMULATED_MODEL_DIR = ".dev-model"; // requests/, responses/, files/, done/
  export interface SimulatedRequest {
    id: string;
    modelId: string;
    createdAt: string;
    prompt: unknown; // LanguageModelV3Prompt as given; file parts' data replaced by { path } under files/
    tools: { name: string; description?: string; inputSchema: unknown }[];
    toolChoice: unknown;
    responseFormat: unknown; // { type: "json", schema } for structured output
    maxOutputTokens?: number;
  }
  export interface SimulatedResponse {
    text?: string;
    toolCalls?: { toolName: string; input: unknown }[];
  }
  export function createSimulatedModel(
    modelId: string,
    options?: { dir?: string; pollMs?: number; timeoutMs?: number },
  ): LanguageModelV3;
  export function shouldSimulateModels(env: {
    SIMULATE_MODELS?: string;
    NODE_ENV?: string;
  }): boolean; // "1" and NODE_ENV !== "production"
  ```

Behaviour: `doGenerate` writes `requests/<id>.json` atomically (temp file + rename), polls `responses/<id>.json` every `pollMs` (default 500) up to `timeoutMs` (default 15 min), then moves both files to `done/` and returns a text part (when `text`) and one `tool-call` part per `toolCalls` item (`toolCallId` `call_<id>_<n>`, `input` as a JSON string); finish reason tool-calls when there are tool calls, otherwise stop; zero usage. `doStream` returns the same as one stream (stream-start, one text delta, the tool calls, finish). An aborted call removes its request file and rejects with the abort error; a timeout rejects with `Simulated model ${modelId} did not answer within ${timeoutMs} ms.`; a response that is not valid JSON rejects naming the file. In `provider-registry.ts`, when `shouldSimulateModels(process.env)` is true, register a provider under `anthropic` and under `openai` whose `languageModel(id)` returns `createSimulatedModel("<provider>:<id>")`: the real providers are then never asked.

`docs/dev/simulated-models.md` holds how to run it (`ANTHROPIC_API_KEY= OPENAI_API_KEY= SIMULATE_MODELS=1 yarn dev`, so no real call is even possible) and the brief for the answering subagent, verbatim:

> You stand in for the language model `<modelId>` that the Dalimil app is calling during development. Read `<dir>/requests/<id>.json`: it holds exactly what the API would get – `prompt` (system, user, assistant and tool messages in order), `tools` (name, description and JSON schema of each tool's input), `toolChoice` and `responseFormat`. Answer exactly as that model would at this point of the conversation: follow the system prompt, use only what is in the request (attached files are listed under `path` – read them; read nothing else, no code, no web), and keep the length the model would write. To call tools, put them in `toolCalls` with an input that matches the tool's schema; their results come in a later request. When `responseFormat.type` is `json`, `text` must be only JSON matching the schema. Write `{"text": "…", "toolCalls": [{"toolName": "…", "input": {…}}]}` to `<dir>/responses/<id>.json.tmp`, rename it to `<id>.json`, and stop.

The responder is the session that runs the dev server: it watches `requests/` and starts one fresh subagent per request with this brief, on Haiku for `claude-haiku*` ids, on Sonnet for `claude-sonnet*` and OpenAI ids, on Opus for `claude-opus*`.

- [ ] **Step 1: Write the failing tests** (temp dir per test; a helper `answer(dir, response)` waits for the first file in `requests/` and writes the response for it)

```ts
it("writes the request and returns the text answer", async () => {
  const model = createSimulatedModel("anthropic:claude-haiku-x", {
    dir,
    pollMs: 10,
  });
  const done = generateText({ model, system: "Jsi Dalimil.", prompt: "Ahoj" });
  const req = await answer(dir, { text: "Dobrý den." });
  expect(req.modelId).toBe("anthropic:claude-haiku-x");
  expect(JSON.stringify(req.prompt)).toContain("Jsi Dalimil.");
  expect((await done).text).toBe("Dobrý den.");
  expect(readdirSync(join(dir, "done"))).toHaveLength(2);
});

it("answers with tool calls the app then runs", async () => {
  const saveFacts = tool({
    description: "Saves facts",
    inputSchema: z.object({ fact: z.string() }),
    execute: async () => ({ ok: true }),
  });
  const done = generateText({
    model,
    tools: { saveFacts },
    prompt: "Ulož fakt",
  });
  const req = await answer(dir, {
    toolCalls: [{ toolName: "saveFacts", input: { fact: "Nová škola" } }],
  });
  expect(req.tools.map((t) => t.name)).toEqual(["saveFacts"]);
  const result = await done;
  expect(result.toolCalls[0]).toMatchObject({
    toolName: "saveFacts",
    input: { fact: "Nová škola" },
  });
});

it("streams the answer", async () => {
  const result = streamText({ model, prompt: "Ahoj" });
  await answer(dir, { text: "Dobrý den." });
  expect(await result.text).toBe("Dobrý den.");
});

it("answers a structured request with JSON", async () => {
  const done = generateText({
    model,
    prompt: "Plán",
    output: Output.object({ schema: z.object({ n: z.number() }) }),
  });
  const req = await answer(dir, { text: '{"n": 3}' });
  expect(req.responseFormat).toMatchObject({ type: "json" });
  expect((await done).output).toEqual({ n: 3 });
});

it("saves attached files for the answering model", async () => {
  const bytes = new Uint8Array([1, 2, 3]);
  const done = generateText({
    model,
    messages: [
      {
        role: "user",
        content: [{ type: "file", data: bytes, mediaType: "image/png" }],
      },
    ],
  });
  const req = await answer(dir, { text: "Obrázek." });
  const path = JSON.stringify(req.prompt).match(/"path":"([^"]+)"/)![1];
  expect(new Uint8Array(readFileSync(path))).toEqual(bytes);
  await done;
});

it("stops waiting when aborted", async () => {
  const controller = new AbortController();
  const done = generateText({
    model,
    prompt: "Ahoj",
    abortSignal: controller.signal,
    maxRetries: 0,
  });
  await waitForRequest(dir);
  controller.abort();
  await expect(done).rejects.toThrow();
  expect(readdirSync(join(dir, "requests"))).toEqual([]);
});

it("gives up after the timeout", async () => {
  const quick = createSimulatedModel("anthropic:claude-haiku-x", {
    dir,
    pollMs: 5,
    timeoutMs: 50,
  });
  await expect(
    generateText({ model: quick, prompt: "Ahoj", maxRetries: 0 }),
  ).rejects.toThrow("did not answer within 50 ms");
});

it("simulates only when asked and never in production", () => {
  expect(
    shouldSimulateModels({ SIMULATE_MODELS: "1", NODE_ENV: "development" }),
  ).toBe(true);
  expect(
    shouldSimulateModels({ SIMULATE_MODELS: "1", NODE_ENV: "production" }),
  ).toBe(false);
  expect(shouldSimulateModels({ NODE_ENV: "development" })).toBe(false);
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `yarn test src/infrastructure/ai/__tests__/simulated-model.test.ts`
Expected: FAIL – module `simulated-model` not found.

- [ ] **Step 3: Implement `simulated-model.ts`, the registry switch, the env entry, `.gitignore`, `docs/dev/simulated-models.md` and the CLAUDE.md line**

- [ ] **Step 4: Run the tests to verify they pass**

Run: `yarn test src/infrastructure/ai`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/infrastructure/ai src/lib/env.ts .gitignore docs/dev CLAUDE.md
git commit -m "feat: simulated models for development – answered from files instead of the API"
```

---

### Task 1: Materials within a budget

**Files:**

- Modify: `src/application/chronicle/materials.ts`
- Test: `src/application/chronicle/__tests__/materials.test.ts` (add to the existing file)

**Interfaces:**

- Produces:

  ```ts
  export const MATERIALS_BUDGET_CHARS = 240_000;
  export const MIN_ITEM_CHARS = 300;
  export function formatMaterialItem(
    item: KnowledgeItem,
    maxChars?: number,
  ): string; // default MATERIAL_ITEM_MAX_CHARS
  export interface MaterialsForModel {
    text: string; // all items, formatted, joined by "\n\n"; "(no materials)" when empty
    total: number; // number of items
    shortened: number; // items whose content was cut
    itemLimit: number; // per-item content cap that was used
    note: string | null; // for the model; null when nothing was cut
  }
  export function materialsForModel(
    items: KnowledgeItem[],
    budgetChars?: number,
  ): MaterialsForModel;
  ```

- [ ] **Step 1: Write the failing tests**

```ts
describe("materialsForModel", () => {
  it("keeps every item whole when under the budget", () => {
    const items = [item("a", "x".repeat(100)), item("b", "y".repeat(100))];
    const m = materialsForModel(items, 10_000);
    expect(m.shortened).toBe(0);
    expect(m.note).toBeNull();
    expect(m.text).toContain("[a]");
    expect(m.text).toContain("[b]");
    expect(m.text).toContain("y".repeat(100));
  });

  it("shortens long items instead of dropping any when over the budget", () => {
    const items = Array.from({ length: 30 }, (_, i) =>
      item(`i${i}`, "z".repeat(5000)),
    );
    const m = materialsForModel(items, 60_000);
    for (let i = 0; i < 30; i++) expect(m.text).toContain(`[i${i}]`);
    expect(m.text.length).toBeLessThanOrEqual(60_000);
    expect(m.shortened).toBe(30);
    expect(m.note).toContain("30 of 30");
    expect(m.note).toContain(String(m.itemLimit));
  });

  it("never drops items even when the minimum length does not fit", () => {
    const items = Array.from({ length: 500 }, (_, i) =>
      item(`n${i}`, "w".repeat(1000)),
    );
    const m = materialsForModel(items, 10_000);
    for (let i = 0; i < 500; i++) expect(m.text).toContain(`[n${i}]`);
    expect(m.itemLimit).toBe(MIN_ITEM_CHARS);
  });

  it("counts items cut by the per-item cap", () => {
    const m = materialsForModel(
      [item("long", "q".repeat(MATERIAL_ITEM_MAX_CHARS + 1000))],
      1_000_000,
    );
    expect(m.shortened).toBe(1);
    expect(m.note).toContain("1 of 1");
  });
});
```

(`item(id, content)` is a local helper building a `KnowledgeItem` with a date in 2025; reuse the file's existing fixture helper if it has one.)

- [ ] **Step 2: Run them to verify they fail**

Run: `yarn test src/application/chronicle/__tests__/materials.test.ts`
Expected: FAIL – `materialsForModel` is not exported.

- [ ] **Step 3: Implement `materialsForModel` in `materials.ts`**

Binary-search the largest integer cap in `[MIN_ITEM_CHARS, MATERIAL_ITEM_MAX_CHARS]` whose joined text fits `budgetChars`; if even `MIN_ITEM_CHARS` does not fit, use it anyway and keep every item. `formatMaterialItem` takes the cap as its new optional second parameter (MCP paging keeps calling it without one). Note text: `Note: ${shortened} of ${total} materials were shortened to ${itemLimit} characters (marked "[zkráceno]"). Do not guess what was cut.`

- [ ] **Step 4: Run the tests to verify they pass**

Run: `yarn test src/application/chronicle/__tests__/materials.test.ts`
Expected: PASS (existing paging tests too).

- [ ] **Step 5: Commit**

```bash
git add src/application/chronicle/materials.ts src/application/chronicle/__tests__/materials.test.ts
git commit -m "feat: all year materials for a model within a budget, shortened not dropped"
```

---

### Task 2: Chapter-writing and planning model calls

**Files:**

- Create: `src/infrastructure/ai/prompts/chronicle-writer.ts`
- Modify: `src/domain/services/ai-service.ts`, `src/infrastructure/ai/ai-service-impl.ts`
- Test: `src/infrastructure/ai/prompts/__tests__/chronicle-writer.test.ts`, `src/infrastructure/ai/__tests__/ai-service-impl.test.ts` (create if missing)

**Interfaces:**

- Produces (domain, `ai-service.ts`):
  ```ts
  export interface WritingPrefix {
    guide: string;                       // buildChronicleGuide(...)
    materials: string;                   // MaterialsForModel.text + "\n\n" + note (when not null)
    municipalityContext: string | null;
  }
  export interface WriteChapterInput extends WritingPrefix {
    outline: string[];       // e.g. ["# Úvod", "## Volby", "# Školství"]
    currentText: string;     // the whole chronicle text right now
    chapter: string;         // heading to write, without "#"
    instructions?: string;   // the user's wishes, Czech
  }
  export interface PlanChronicleInput extends WritingPrefix { outline: string[] }
  export interface ChroniclePlan {
    extraChapters: { name: string; reason: string; after: string | null }[];
    missing: { chapter: string; questions: string[] }[];
  }
  // AiService gains:
  streamChapter(modelId: string, input: WriteChapterInput, abortSignal?: AbortSignal):
    { textStream: AsyncIterable<string>; finalResult: Promise<GenerateDraftResult> };
  planChronicle(modelId: string, input: PlanChronicleInput, abortSignal?: AbortSignal): Promise<ChroniclePlan>;
  ```
- Produces (infrastructure, `chronicle-writer.ts`):
  ```ts
  export function buildChapterMessages(
    input: WriteChapterInput,
  ): ModelMessage[];
  export function buildPlanMessages(input: PlanChronicleInput): ModelMessage[];
  export const chroniclePlanSchema: z.ZodType<ChroniclePlan>; // extraChapters max 8, missing max 20, questions max 5 each, strings max 300
  ```

Message layout (both builders): `[system: WRITER_SYSTEM + "\n\n" + guide]`, then one user message whose **first part** is the materials (`"PODKLADY:\n" + materials` plus `"\n\nO OBCI:\n" + municipalityContext` when present) carrying `providerOptions: { anthropic: { cacheControl: { type: "ephemeral" } } }`, and whose second part is the task. Chapter task: the outline, the current text, then `Write the chapter "# ${chapter}" with its subchapters (## …). Output only Markdown that starts with "# ${chapter}". Follow the guide; use only facts from the materials; leave out what has no material.` plus `User's wishes: …` when given. Plan task: the outline, then: propose up to 8 extra chapters for what was special about this year (name, reason, after which chapter) and per chapter the information that is missing, as short questions the chronicler can answer. `WRITER_SYSTEM` says: you write the official chronicle of a Czech municipality; follow the guide exactly; never invent facts.

- [ ] **Step 1: Write the failing tests**

```ts
// chronicle-writer.test.ts
const prefix = {
  guide: "GUIDE",
  materials: "[a] 2025-03-01 | event | …",
  municipalityContext: "Obec u řeky.",
};

it("marks the materials for prompt caching and puts the task after them", () => {
  const msgs = buildChapterMessages({
    ...prefix,
    outline: ["# Úvod"],
    currentText: "# Úvod",
    chapter: "Úvod",
  });
  expect(msgs[0]).toMatchObject({ role: "system" });
  expect(msgs[0].content).toContain("GUIDE");
  const parts = msgs[1].content as Array<{
    type: "text";
    text: string;
    providerOptions?: unknown;
  }>;
  expect(parts[0].text).toContain("[a] 2025-03-01");
  expect(parts[0].text).toContain("Obec u řeky.");
  expect(parts[0].providerOptions).toEqual({
    anthropic: { cacheControl: { type: "ephemeral" } },
  });
  expect(parts[1].text).toContain('"# Úvod"');
  expect(parts[1].text).not.toContain("[a] 2025-03-01");
});

it("keeps the cached prefix identical across chapters and the plan", () => {
  const a = buildChapterMessages({
    ...prefix,
    outline: ["# Úvod"],
    currentText: "x",
    chapter: "Úvod",
  });
  const b = buildChapterMessages({
    ...prefix,
    outline: ["# Úvod", "# Školství"],
    currentText: "y",
    chapter: "Školství",
  });
  const p = buildPlanMessages({ ...prefix, outline: ["# Úvod"] });
  for (const other of [b, p]) {
    expect(other[0]).toEqual(a[0]);
    expect((other[1].content as unknown[])[0]).toEqual(
      (a[1].content as unknown[])[0],
    );
  }
});

it("passes the user's wishes to the chapter task", () => {
  const msgs = buildChapterMessages({
    ...prefix,
    outline: [],
    currentText: "",
    chapter: "Úvod",
    instructions: "Kratší.",
  });
  expect(JSON.stringify(msgs[1].content)).toContain("Kratší.");
});
```

```ts
// ai-service-impl.test.ts – registry mocked as in run-chronicle-chat.test.ts
it("streamChapter sends the cache breakpoint to the model", async () => {
  // MockLanguageModelV3 whose doStream records options.prompt and streams "# Úvod\n\nText."
  const { finalResult } = new AiServiceImpl().streamChapter("mock:model", {
    ...prefix,
    outline: [],
    currentText: "",
    chapter: "Úvod",
  });
  expect((await finalResult).content).toBe("# Úvod\n\nText.");
  const user = recordedPrompt.find((m) => m.role === "user");
  expect(user.content[0].providerOptions).toEqual({
    anthropic: { cacheControl: { type: "ephemeral" } },
  });
});

it("planChronicle returns the model's plan", async () => {
  // doGenerate returns JSON {"extraChapters":[{"name":"Povodeň","reason":"Září 2025","after":"Úvod"}],"missing":[{"chapter":"Školství","questions":["Kolik dětí nastoupilo do 1. třídy?"]}]}
  const plan = await new AiServiceImpl().planChronicle("mock:model", {
    ...prefix,
    outline: ["# Úvod"],
  });
  expect(plan.extraChapters[0].name).toBe("Povodeň");
  expect(plan.missing[0].questions).toHaveLength(1);
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `yarn test src/infrastructure/ai/prompts/__tests__/chronicle-writer.test.ts src/infrastructure/ai/__tests__/ai-service-impl.test.ts`
Expected: FAIL – module `chronicle-writer` not found / `streamChapter` is not a function.

- [ ] **Step 3: Implement the builders and the two `AiServiceImpl` methods**

`streamChapter`: `streamText({ model: registry.languageModel(modelId), messages: buildChapterMessages(input), maxOutputTokens: 8192, abortSignal })`, same `finalResult` shape as `streamSectionDraft`; no prompt logging (the materials are large). `planChronicle`: `generateText({ …, messages: buildPlanMessages(input), output: Output.object({ schema: chroniclePlanSchema }), abortSignal })` and return `output`. Update every fake `AiService` the type checker flags (tests' fake containers) with `vi.fn()` stubs.

- [ ] **Step 4: Run the tests to verify they pass**

Run: same command as Step 2.
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/domain/services/ai-service.ts src/infrastructure/ai src/application src/app
git commit -m "feat: chapter writer and planning calls with the materials cached"
```

---

### Task 3: Write the chronicle chapter by chapter

**Files:**

- Create: `src/application/chronicle/writing-context.ts`, `src/application/chronicle/write-chronicle.ts`
- Modify: `src/application/chronicle/template.ts`, `src/lib/chronicle-outline.ts`
- Test: `src/application/chronicle/__tests__/write-chronicle.test.ts`, `src/lib/__tests__/chronicle-outline.test.ts`, `src/application/chronicle/__tests__/template.test.ts`

**Interfaces:**

- Consumes: `materialsForModel`, `loadYearMaterials` (Task 1, materials.ts); `AiService.streamChapter`, `WritingPrefix` (Task 2); `buildChronicleGuide` (`chronicle-guide.ts`); `applyOutline`, `OutlineChapter` (`chronicle-outline.ts`); `replaceSection`, `listSections`, `normalizeHeading` (`markdown-sections.ts`); `resolveWritingModelId` (`src/lib/ai-models.ts`); `ChronicleEvent` (`src/lib/chronicle-chat.ts`).
- Produces:
  ```ts
  // chronicle-outline.ts
  export function listChapters(
    markdown: string,
  ): { heading: string; hasText: boolean }[]; // level-1 chapters in order
  // template.ts
  export function templateChapters(styleText: string | null): OutlineChapter[]; // from resolveSections, names only
  // writing-context.ts
  export interface WritingContextDeps {
    chronicleEntryRepository;
    knowledgeItemRepository;
    municipalityRepository;
    budgetChars?: number;
  }
  export interface WritingContext {
    entry: ChronicleEntry;
    municipality: Municipality;
    modelId: string;
    prefix: WritingPrefix;
    materialsNote: string | null;
  }
  export async function loadWritingContext(
    deps: WritingContextDeps,
    entryId: string,
    municipalityId: string,
  ): Promise<WritingContext>; // NotFoundError for another municipality's chronicle
  // write-chronicle.ts
  export interface WriteChronicleInput {
    entryId: string;
    municipalityId: string;
    chapters?: string[];
    instructions?: string;
    abortSignal: AbortSignal;
  }
  export interface WriteChronicleResult {
    written: string[];
    empty: string[];
    skippedWithText: string[];
    failed: { chapter: string; error: string }[];
    aborted: boolean;
    materialsNote: string | null;
  }
  export function normalizeChapter(
    output: string,
    heading: string,
  ): string | null;
  export async function writeChronicle(
    deps: WritingContextDeps & { aiService: AiService },
    input: WriteChronicleInput,
    emit: (event: ChronicleEvent) => void,
  ): Promise<WriteChronicleResult>;
  ```

Behaviour of `writeChronicle`, in order:

1. `loadWritingContext`. If the text has no level-1 chapter, `applyOutline(content, templateChapters(styleText))`, save it and emit `content-updated` (hand-written text stays as the preamble).
2. Chapters to write: `input.chapters` matched to the text's chapters by `normalizeHeading` (one that is not in the text → `failed` with `Kapitola „X“ v textu není – nejdřív ji přidejte do osnovy.`); without `input.chapters`, every chapter whose `hasText` is false, and the others go to `skippedWithText`.
3. Emit `generation-started` (`sectionIds: input.chapters ?? null`). For each chapter in text order: stop if `abortSignal.aborted`; emit `generation-step` (`label: Píšu kapitolu „${heading}“`, `totalSteps`); re-read the entry; call `streamChapter` with the same `prefix`, the current outline and text; forward chunks as `generation-text`; on an error that is not an abort, try once more, then record it in `failed` and go on. `normalizeChapter` the result: `null` → `empty`; otherwise re-read the entry once more, `replaceSection` (append when missing), save, emit `content-updated`.
4. Emit `generation-finished` (`ok` when nothing failed and not aborted; `error` lists the failed chapters or says `Psaní bylo přerušeno.`).

`normalizeChapter`: drop everything before the first heading line; make that line `# ${heading}`; turn any later level-1 heading into level 2; return `null` when no non-heading text remains.

- [ ] **Step 1: Write the failing tests**

```ts
// chronicle-outline.test.ts
it("lists chapters with whether they have text", () => {
  expect(
    listChapters(
      "Úvodní řádek\n\n# Úvod\n\nText\n\n# Školství\n\n## Mateřská škola\n\n# Různé\n",
    ),
  ).toEqual([
    { heading: "Úvod", hasText: true },
    { heading: "Školství", hasText: false },
    { heading: "Různé", hasText: false },
  ]);
  expect(listChapters("# A\n\n## B\n\nText v podkapitole")).toEqual([
    { heading: "A", hasText: true },
  ]);
});

// template.test.ts
it("templateChapters lists the default chapters without a template", () => {
  const chapters = templateChapters(null);
  expect(chapters).toHaveLength(DEFAULT_CHRONICLE_SECTIONS.length);
  expect(chapters[0]).toEqual({
    heading: DEFAULT_CHRONICLE_SECTIONS[0].name,
    children: DEFAULT_CHRONICLE_SECTIONS[0].children?.map((c) => ({
      heading: c.name,
    })),
  });
});
```

```ts
// write-chronicle.test.ts – fake repositories hold `entry.content`; fake aiService.streamChapter
// returns outputs from a per-chapter script (string, Error, or a function run before resolving).
it("writes only chapters without text, in order", async () => {
  const { deps, entry, calls } = setup(
    "# Úvod\n\nHotový text.\n\n# Školství\n\n# Různé\n",
    { Školství: "# Školství\n\nŠkola.", Různé: "# Různé\n\nJiné." },
  );
  const r = await writeChronicle(deps, input(), noop);
  expect(calls.map((c) => c.chapter)).toEqual(["Školství", "Různé"]);
  expect(r.skippedWithText).toEqual(["Úvod"]);
  expect(entry.content).toContain("Hotový text.");
  expect(entry.content).toContain("Škola.");
});

it("rewrites a chapter with text when the user names it", async () => {
  const { deps, entry, calls } = setup("# Úvod\n\nStarý.\n\n# Různé\n", {
    Úvod: "# Úvod\n\nNový.",
  });
  await writeChronicle(deps, input({ chapters: ["úvod"] }), noop);
  expect(calls.map((c) => c.chapter)).toEqual(["Úvod"]);
  expect(entry.content).toContain("Nový.");
  expect(entry.content).not.toContain("Starý.");
});

it("passes all materials and the same guide to every chapter", async () => {
  // knowledge items a1, a2 (2025) and old1 (2019, outside the ±2-year filter)
  const { deps, calls } = setup(
    "# A\n\n# B\n",
    { A: "# A\n\nx", B: "# B\n\ny" },
    items,
  );
  await writeChronicle(deps, input(), noop);
  expect(calls[0].materials).toBe(calls[1].materials);
  expect(calls[0].guide).toBe(calls[1].guide);
  expect(calls[0].materials).toContain("[a1]");
  expect(calls[0].materials).toContain("[a2]");
  expect(calls[0].materials).not.toContain("[old1]");
});

it("retries a failed chapter once and goes on with the next", async () => {
  const { deps, entry } = setup("# A\n\n# B\n\n# C\n", {
    A: [new Error("x"), "# A\n\nAA"],
    B: [new Error("y"), new Error("z")],
    C: "# C\n\nCC",
  });
  const r = await writeChronicle(deps, input(), noop);
  expect(r.written).toEqual(["A", "C"]);
  expect(r.failed).toEqual([{ chapter: "B", error: "z" }]);
  expect(entry.content).toContain("AA");
  expect(entry.content).toContain("CC");
});

it("keeps edits made elsewhere while writing", async () => {
  const { deps, entry } = setup("# A\n\n# B\n\n# C\n\nRuční text.", {
    A: "# A\n\nAA",
    B: () => {
      entry.content = entry.content.replace("Ruční text.", "Ručně upraveno.");
      return "# B\n\nBB";
    },
  });
  await writeChronicle(deps, input({ chapters: ["A", "B"] }), noop);
  expect(entry.content).toContain("Ručně upraveno.");
  expect(entry.content).toContain("AA");
  expect(entry.content).toContain("BB");
});

it("stops when aborted and saves no partial chapter", async () => {
  const controller = new AbortController();
  const { deps, entry, calls } = setup("# A\n\n# B\n", {
    A: () => {
      controller.abort();
      throw Object.assign(new Error("aborted"), { name: "AbortError" });
    },
    B: "# B\n\nBB",
  });
  const r = await writeChronicle(
    deps,
    input({ abortSignal: controller.signal }),
    noop,
  );
  expect(calls).toHaveLength(1);
  expect(r.aborted).toBe(true);
  expect(entry.content).toBe("# A\n\n# B\n");
});

it("applies the template chapters to a text without chapters", async () => {
  const { deps, entry, calls } = setup("Ručně psaný úvod.", {}); // unscripted chapters return "" (left empty)
  await writeChronicle(deps, input(), noop);
  expect(entry.content.startsWith("Ručně psaný úvod.")).toBe(true);
  expect(entry.content).toContain(`# ${DEFAULT_CHRONICLE_SECTIONS[0].name}`);
  expect(calls[0].chapter).toBe(DEFAULT_CHRONICLE_SECTIONS[0].name);
});

it("normalizes the model output to one chapter under the requested heading", () => {
  expect(
    normalizeChapter(
      "Zde je kapitola:\n\n# úvod\n\nText.\n\n# Další\n\nX",
      "Úvod",
    ),
  ).toBe("# Úvod\n\nText.\n\n## Další\n\nX");
});

it("leaves a chapter empty when the model writes no text", async () => {
  const { deps, entry } = setup("# A\n", { A: "# A\n\n" });
  const r = await writeChronicle(deps, input(), noop);
  expect(r.empty).toEqual(["A"]);
  expect(entry.content).toBe("# A\n");
});

it("tells the result what was shortened", async () => {
  // 100 items of 5 000 chars each, deps.budgetChars = 50_000
  const r = await writeChronicle(deps, input(), noop);
  expect(r.materialsNote).toMatch(/^Note: \d+ of 100 materials were shortened/);
});

it("refuses another municipality's chronicle", async () => {
  await expect(
    writeChronicle(deps, input({ municipalityId: "other" }), noop),
  ).rejects.toThrow(NotFoundError);
});
```

`WritingContextDeps` has an optional `budgetChars` (default `MATERIALS_BUDGET_CHARS`) so the "shortened" test needs no module mock.

- [ ] **Step 2: Run them to verify they fail**

Run: `yarn test src/application/chronicle src/lib/__tests__/chronicle-outline.test.ts`
Expected: FAIL – `listChapters`, `templateChapters`, `writeChronicle` not exported / module missing.

- [ ] **Step 3: Implement `listChapters`, `templateChapters`, `loadWritingContext`, `normalizeChapter`, `writeChronicle`**

`listChapters` reuses the parser already in `chronicle-outline.ts` (`parse` + `hasText`). `loadWritingContext` builds the guide with `buildChronicleGuide({ municipalityName, year, styleText })`, the materials with `materialsForModel(await loadYearMaterials(...))` and `municipalityContext` from `municipality.context?.summary ?? null`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: same command as Step 2.
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/application/chronicle src/lib/chronicle-outline.ts src/lib/__tests__/chronicle-outline.test.ts
git commit -m "feat: write the chronicle chapter by chapter from all materials"
```

---

### Task 4: Plan this year

**Files:**

- Create: `src/application/chronicle/plan-chronicle.ts`
- Test: `src/application/chronicle/__tests__/plan-chronicle.test.ts`

**Interfaces:**

- Consumes: `loadWritingContext`, `WritingContextDeps` (Task 3); `AiService.planChronicle`, `ChroniclePlan` (Task 2).
- Produces:

  ```ts
  export async function planChronicle(
    deps: WritingContextDeps & { aiService: AiService },
    input: {
      entryId: string;
      municipalityId: string;
      abortSignal?: AbortSignal;
    },
  ): Promise<ChroniclePlan & { materialsNote: string | null }>;
  ```

- [ ] **Step 1: Write the failing tests**

```ts
it("asks the writing model with all materials and the current outline", async () => {
  // municipality.aiModelId = "anthropic:claude-sonnet-x"; text "# Úvod\n\n# Různé"; items a1 (2025)
  await planChronicle(deps, { entryId: "e1", municipalityId: "m1" });
  const [modelId, call] = deps.aiService.planChronicle.mock.calls[0];
  expect(modelId).toBe(resolveWritingModelId("anthropic:claude-sonnet-x"));
  expect(call.outline).toEqual(["# Úvod", "# Různé"]);
  expect(call.materials).toContain("[a1]");
});

it("returns the model's plan with the materials note", async () => {
  deps.aiService.planChronicle.mockResolvedValue({
    extraChapters: [{ name: "Povodeň", reason: "Září", after: "Úvod" }],
    missing: [],
  });
  const plan = await planChronicle(deps, {
    entryId: "e1",
    municipalityId: "m1",
  });
  expect(plan.extraChapters[0].name).toBe("Povodeň");
  expect(plan.materialsNote).toBeNull();
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `yarn test src/application/chronicle/__tests__/plan-chronicle.test.ts`
Expected: FAIL – module not found.

- [ ] **Step 3: Implement `planChronicle`** (outline = `listSections(content)` rendered as `"#".repeat(level) + " " + heading`, as `run-chronicle-chat.ts` does today).

- [ ] **Step 4: Run the tests to verify they pass**

Run: same command as Step 2.
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/application/chronicle/plan-chronicle.ts src/application/chronicle/__tests__/plan-chronicle.test.ts
git commit -m "feat: plan the year – extra chapters and missing information"
```

---

### Task 5: Older chronicle → template

**Files:**

- Create: `src/application/chronicle/template-from-source.ts`
- Modify: `src/application/chronicle/template.ts`, `src/application/mcp/writing-tools.ts` (save_template uses the shared save), `src/domain/services/crawler-service.ts`, `src/infrastructure/scraping/crawler-service-impl.ts`
- Test: `src/application/chronicle/__tests__/template-from-source.test.ts`, `src/application/chronicle/__tests__/template.test.ts`, `src/infrastructure/scraping/__tests__/crawler-service-impl.test.ts`; existing `src/application/mcp/__tests__/writing-tools.test.ts` stays green

**Interfaces:**

- Produces:
  ```ts
  // template.ts
  export async function saveMunicipalityTemplate(
    deps: { municipalityRepository: MunicipalityRepository },
    municipalityId: string, styleText: string, replaceExisting: boolean,
  ): Promise<{ ok: true; template: TemplateDescription } | { ok: false; reason: "template-exists" }>;
  // each caller words the refusal itself (MCP keeps today's text naming `replaceExisting: true`)
  export function summarizeStyle(styleText: string | null): string; // "Tón: …; Osoba: …; Čas: …" from the profile's style fields, "" for none
  // crawler-service.ts
  fetchFile(url: string): Promise<{ buffer: Buffer; mimeType: string } | null>;
  // template-from-source.ts
  export type TemplateSource = { uploadId: string } | { url: string };
  export async function createTemplateFromSource(
    deps: Pick<Container, "uploadRepository" | "knowledgeItemRepository" | "municipalityRepository" | "fileStorageService" | "documentExtractorService" | "styleProfileService" | "crawlerService">,
    input: { municipalityId: string; source: TemplateSource; replaceExisting: boolean },
  ): Promise<
    | { ok: true; template: TemplateDescription; style: string; removedMaterials: number }
    | { ok: false; error: string }
  >;
  ```

`createTemplateFromSource`, in order, refusing with a Czech message before any model call:

- template exists and not `replaceExisting` → `Obec už vzor má. Zeptejte se uživatele, jestli ho nahradit.` (checked first, so no model call is spent);
- upload: not this municipality's → `Soubor nenalezen.`; `status === "processing"` → `Soubor se ještě zpracovává. Počkejte, až bude hotový.`; text = `upload.extractedText`, else extract from the stored bytes; HTML via `extractHtml`, PDF bytes for the outline;
- url: `fetchFile` → `null` → `Odkaz se nepodařilo stáhnout.`; unsupported type (`documentExtractorService.supportsMimeType`) → `Na odkazu není dokument, ze kterého by šlo číst.`;
- empty text → `V souboru není čitelný text.`;
- then `styleProfileService.extractStyleProfile(HELPER_MODEL_ID, text, undefined, html, pdfBuffer)`, `saveMunicipalityTemplate`, and for an upload delete its materials (`findByMunicipality(municipalityId, { sourceType: "upload" })` filtered by `sourceId === uploadId`, then `delete` each).

`fetchFile` goes through the existing SSRF-safe `fetchPublic` (private addresses refused on every redirect), refuses bodies over `MAX_FILE_BYTES = 30 * 1024 * 1024` (by `content-length` and while reading), and returns the `content-type` without parameters.

- [ ] **Step 1: Write the failing tests**

```ts
// template-from-source.test.ts
it("turns an uploaded older chronicle into the template and removes its materials", async () => {
  // upload u1 (completed, extractedText "Kronika 2019 …"), items k1,k2 from u1 and k3 from upload u2
  const r = await createTemplateFromSource(deps, {
    municipalityId: "m1",
    source: { uploadId: "u1" },
    replaceExisting: false,
  });
  expect(r).toMatchObject({ ok: true, removedMaterials: 2 });
  expect(
    deps.knowledgeItemRepository.delete.mock.calls.map((c) => c[0]).sort(),
  ).toEqual(["k1", "k2"]);
  expect(deps.styleProfileService.extractStyleProfile).toHaveBeenCalledWith(
    HELPER_MODEL_ID,
    "Kronika 2019 …",
    undefined,
    null,
    null,
  );
  expect(deps.municipalityRepository.update).toHaveBeenCalledWith("m1", {
    chronicleStyleText: PROFILE_JSON,
  });
});

it("refuses while the file is still processing", async () => {
  const r = await createTemplateFromSource(deps, {
    municipalityId: "m1",
    source: { uploadId: "uProcessing" },
    replaceExisting: false,
  });
  expect(r).toEqual({
    ok: false,
    error: "Soubor se ještě zpracovává. Počkejte, až bude hotový.",
  });
  expect(deps.styleProfileService.extractStyleProfile).not.toHaveBeenCalled();
  expect(deps.knowledgeItemRepository.delete).not.toHaveBeenCalled();
});

it("refuses a file without readable text", async () => {
  /* extractedText "" and extractText → "  " */
});
it("refuses to replace an existing template without replaceExisting", async () => {
  /* no model call */
});
it("refuses a file of another municipality", async () => {
  /* "Soubor nenalezen." */
});
it("reads an older chronicle from a link", async () => {
  // crawlerService.fetchFile → { buffer, mimeType: "application/pdf" }
  // expect extractText(buffer, "application/pdf") and extractStyleProfile(..., pdfBuffer === buffer)
});

// template.test.ts
it("summarizeStyle names the style fields", () => {
  expect(
    summarizeStyle(
      JSON.stringify({ style: { tone: "věcný", person: "třetí osoba" } }),
    ),
  ).toBe("Tón: věcný; Osoba: třetí osoba");
  expect(summarizeStyle(null)).toBe("");
});
it("saveMunicipalityTemplate refuses to overwrite without replaceExisting", async () => {
  /* { ok: false, reason: "template-exists" }, no update */
});

// crawler-service-impl.test.ts
it("fetchFile refuses a private address without fetching", async () => {
  /* http://169.254.169.254/x → null, fetch not called */
});
it("fetchFile refuses a file over the size limit", async () => {
  /* content-length 40 MB → null */
});
it("fetchFile returns the bytes and the type without parameters", async () => {
  /* "application/pdf; charset=binary" → "application/pdf" */
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `yarn test src/application/chronicle src/infrastructure/scraping`
Expected: FAIL – missing exports / `fetchFile` is not a function.

- [ ] **Step 3: Implement** `saveMunicipalityTemplate`, `summarizeStyle`, `fetchFile`, `createTemplateFromSource`; make MCP `save_template` call `saveMunicipalityTemplate` (its error text for an existing template stays as it is today).

- [ ] **Step 4: Run the tests to verify they pass**

Run: `yarn test src/application src/infrastructure/scraping`
Expected: PASS, including the unchanged MCP writing-tools tests.

- [ ] **Step 5: Commit**

```bash
git add src/application src/domain/services/crawler-service.ts src/infrastructure/scraping
git commit -m "feat: older chronicle from a chat file or a link becomes the template"
```

---

### Task 6: Workflow rules shared by the app and MCP; new in-app system prompt

**Files:**

- Modify: `src/infrastructure/ai/prompts/chronicle-workflow.ts`, `src/infrastructure/ai/prompts/chronicle-chat-system.ts`
- Test: `src/infrastructure/ai/prompts/__tests__/chronicle-chat-system.test.ts` (create); existing MCP instruction tests stay green

**Interfaces:**

- Consumes: `TemplateDescription` (`template.ts`).
- Produces:
  ```ts
  // chronicle-workflow.ts
  export const WORKFLOW_RULES: {
    olderChronicleIsNoMaterial: string;
    extraChaptersThisYearOnly: string;
    writeOnlyWhenAsked: string;
    fillEmptyChapters: string;
    onlyTrueFacts: string;
  };
  // CHRONICLE_WORKFLOW and buildMcpInstructions keep their exports and are composed from WORKFLOW_RULES.
  // chronicle-chat-system.ts
  export interface ChronicleChatPromptInput {
    municipalityName: string;
    year: number;
    period: string | null;
    template: TemplateDescription;
    style: string; // summarizeStyle(...)
    outline: string[];
    municipalitySummary?: string | null;
  }
  export function buildChronicleChatSystemPrompt(
    input: ChronicleChatPromptInput,
  ): string;
  ```

`WORKFLOW_RULES` are the sentences both prompts must say identically (lifted from today's `CHRONICLE_WORKFLOW` steps 2–5). The in-app prompt keeps today's "Language and tone", "Truthfulness" and attachments guidance, and replaces "How to help" with the workflow, naming the app's tools:

1. The chronicle (municipality and year) is already chosen.
2. At the start of a conversation about an empty chronicle: `fetchPublicData` without asking, then `getSources`, then say in two sentences what is there.
3. If `template.isDefault`: ask for an older chronicle (attach a file, or give a link) and call `useOlderChronicle`; show the chapters and the style in a few lines; changes the user asks for "for all years" → `saveTemplate`, "for this year only" → `setChapters`. Otherwise keep the template; replace it only on request.
4. `planChronicle`, present the extra chapters with their reasons, ask one question at a time, `saveFacts` each answer, `setChapters` once the chapters are agreed.
5. `writeChronicle` only when asked; say it takes a few minutes and is visible on the right; afterwards report written, empty (no materials), failed and skipped chapters in plain words; a named chapter → `writeChronicle` with `chapters`.
6. Edits → `writeSection` (as today).
   Sections "Template" (chapter names with subchapters, or "The municipality has no template yet – the default chapters apply.", plus the style line) and "Current state" (outline or "The chronicle is still empty.") end the prompt. The raw style JSON excerpt (`STYLE_EXCERPT_LIMIT`) goes.

- [ ] **Step 1: Write the failing tests**

```ts
const base = {
  municipalityName: "Testov",
  year: 2025,
  period: null,
  style: "Tón: věcný",
  outline: [],
  municipalitySummary: null,
};

it("says every shared workflow rule, as the MCP instructions do", () => {
  const app = buildChronicleChatSystemPrompt({
    ...base,
    template: describeTemplate(null),
  });
  for (const rule of Object.values(WORKFLOW_RULES)) {
    expect(app).toContain(rule);
    expect(CHRONICLE_WORKFLOW).toContain(rule);
  }
});

it("asks for an older chronicle when the municipality has no template", () => {
  const app = buildChronicleChatSystemPrompt({
    ...base,
    template: describeTemplate(null),
  });
  expect(app).toContain("no template yet");
  expect(app).toContain("useOlderChronicle");
});

it("lists the template chapters, the style and the current outline", () => {
  const styleText = templateToStyleText({
    chapters: [
      ch("Úvod"),
      ch("Školství", ["Mateřská škola"]),
      ch("Kultura"),
      ch("Různé"),
    ],
    style: { tone: "věcný" },
  });
  const app = buildChronicleChatSystemPrompt({
    ...base,
    template: describeTemplate(styleText),
    outline: ["# Úvod"],
  });
  expect(app).toContain("Mateřská škola");
  expect(app).toContain("Tón: věcný");
  expect(app).toContain("# Úvod");
  expect(app).not.toContain("no template yet");
});

it("names no tool of the old pipeline", () => {
  expect(
    buildChronicleChatSystemPrompt({
      ...base,
      template: describeTemplate(null),
    }),
  ).not.toContain("generateChronicle");
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `yarn test src/infrastructure/ai/prompts src/application/mcp`
Expected: FAIL – `WORKFLOW_RULES` not exported; the prompt input shape differs.

- [ ] **Step 3: Implement** `WORKFLOW_RULES`, recompose `CHRONICLE_WORKFLOW` from it, rewrite `buildChronicleChatSystemPrompt`. In `run-chronicle-chat.ts`, pass `template: describeTemplate(styleText)` and `style: summarizeStyle(styleText)` (the tools change in Task 7).

- [ ] **Step 4: Run the tests to verify they pass**

Run: `yarn test src/infrastructure/ai/prompts src/application/mcp src/application/use-cases/__tests__/run-chronicle-chat.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/infrastructure/ai/prompts src/application/use-cases/run-chronicle-chat.ts
git commit -m "feat: in-app Dalimil follows the chronicle workflow shared with Claude Code"
```

---

### Task 7: Chat tools for the workflow

**Files:**

- Modify: `src/application/chat/chronicle-chat-tools.ts`, `src/application/use-cases/run-chronicle-chat.ts`, `src/lib/chronicle-chat.ts` (`CHAT_TOOL_LABELS`), `src/lib/chronicle-outline.ts` (shared outline schema), `src/application/mcp/writing-tools.ts` (uses it), `CLAUDE.md`
- Test: `src/application/chat/__tests__/chronicle-chat-tools.test.ts`, `src/application/use-cases/__tests__/run-chronicle-chat.test.ts`

**Interfaces:**

- Consumes: `writeChronicle` (Task 3), `planChronicle` (Task 4), `createTemplateFromSource`, `saveMunicipalityTemplate` (Task 5), `templateInputSchema`, `templateToStyleText`, `applyOutline`.
- Produces:
  ```ts
  // chronicle-outline.ts – moved here from writing-tools.ts, unchanged
  export const outlineInputSchema: z.ZodType<OutlineChapter[]>;
  // materials.ts
  export const ORIGIN_LABELS: Record<KnowledgeSourceType, string>; // now exported
  // chronicle-chat-tools.ts – tool set of the chronicle chat:
  // getSources, fetchPublicData, saveFacts, extractFromUrl, readChronicle, readUpload, writeSection (unchanged)
  // + useOlderChronicle, saveTemplate, planChronicle, setChapters, writeChronicle; generateChronicle removed
  ```

Tools:

- `getSources {}` → `{ ok, materials: { total, byOrigin: Record<string, number> }, missingPublicSources: {id,label}[] }` (counts from `loadYearMaterials`; the rules-based per-chapter coverage goes).
- `useOlderChronicle { uploadId?: string; url?: string; replaceExisting: boolean }` (exactly one of the two, zod `refine`) → `createTemplateFromSource`; on success returns chapter names (with children) and `style`.
- `saveTemplate { template: templateInputSchema; replaceExisting: boolean }` → `saveMunicipalityTemplate(templateToStyleText(template))`.
- `planChronicle {}` → `planChronicle(...)` with the tool's `abortSignal`.
- `setChapters { outline: outlineInputSchema }` → re-read the text, `applyOutline`, save, emit `content-updated`; returns `{ ok, keptWithText }`.
- `writeChronicle { chapters?: string[] (max 40); instructions?: string (max 1000) }` → `writeChronicle(..., emit)` with the tool's `abortSignal`; returns the `WriteChronicleResult`.
- Labels (`CHAT_TOOL_LABELS`): `useOlderChronicle` „Čtu starší kroniku…“ / „Vzor kroniky uložen“; `saveTemplate` „Ukládám vzor kroniky…“ / „Vzor kroniky uložen“; `planChronicle` „Promýšlím kapitoly na tento rok…“ / „Návrh kapitol hotový“; `setChapters` „Upravuji kapitoly…“ / „Kapitoly upraveny“; `writeChronicle` „Píšu kroniku…“ / „Kronika napsána“; `generateChronicle` removed.

- [ ] **Step 1: Write the failing tests** (in `chronicle-chat-tools.test.ts`, extend `setup()` with the new deps as fakes)

```ts
it("writeChronicle writes the empty chapters and reports them", async () => {
  // content "# Úvod\n\nHotovo.\n\n# Různé\n", aiService.streamChapter → "# Různé\n\nJiné."
  const r = await tools.writeChronicle.execute!({}, opts);
  expect(r).toMatchObject({ written: ["Různé"], skippedWithText: ["Úvod"] });
  expect(events).toContainEqual(
    expect.objectContaining({ kind: "generation-finished", ok: true }),
  );
});

it("setChapters lays out the agreed chapters and keeps text", async () => {
  const r = await tools.setChapters.execute!(
    {
      outline: [
        { heading: "Úvod" },
        { heading: "Povodeň" },
        { heading: "Různé" },
      ],
    },
    opts,
  );
  expect(r).toMatchObject({ ok: true });
  expect(entry.content).toContain("# Povodeň");
  expect(entry.content).toContain("Starý úvod.");
});

it("useOlderChronicle needs exactly one of a file or a link", () => {
  expect(
    tools.useOlderChronicle.inputSchema.safeParse({ replaceExisting: false })
      .success,
  ).toBe(false);
  expect(
    tools.useOlderChronicle.inputSchema.safeParse({
      uploadId: "u1",
      url: "https://x.cz/k.pdf",
      replaceExisting: false,
    }).success,
  ).toBe(false);
});

it("getSources counts the year's materials by origin", async () => {
  // items: 2 crawl, 1 api in 2025
  expect(await tools.getSources.execute!({}, opts)).toMatchObject({
    ok: true,
    materials: { total: 3, byOrigin: { "web obce": 2, "veřejná data": 1 } },
  });
});

it("offers no generateChronicle tool", () => {
  expect(Object.keys(tools)).not.toContain("generateChronicle");
});
```

(`byOrigin` keys are the Czech origin labels from `ORIGIN_LABELS`.)

- [ ] **Step 2: Run them to verify they fail**

Run: `yarn test src/application/chat/__tests__/chronicle-chat-tools.test.ts`
Expected: FAIL – unknown tools.

- [ ] **Step 3: Implement the tools**, move the outline schema, update the labels, and update the chronicle-chat bullet in `CLAUDE.md` (the chat follows the workflow; writing = `writeChronicle` in `src/application/chronicle/write-chronicle.ts`, chapter by chapter from all materials; template from an older chronicle via `useOlderChronicle`).

- [ ] **Step 4: Run the tests to verify they pass**

Run: `yarn test src/application src/lib`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/application src/lib CLAUDE.md
git commit -m "feat: chronicle chat tools for template, plan, chapters and writing"
```

---

### Task 8: Remove the old pipeline

**Files:**

- Delete: `src/application/use-cases/execute-chronicle-generation.ts`, `prepare-chronicle-generation.ts`, `generate-chronicle-draft.ts`, `resolve-chronicle-sections.ts`; `src/app/api/chronicle/generate/` and `src/app/api/chronicle/sections/` (no client calls them – check with `grep -rn "api/chronicle/generate\|api/chronicle/sections" src` first); `src/infrastructure/ai/model-profiles.ts`; `src/infrastructure/ai/agent-tools/get-section-coverage-tool.ts`, `analyze-crawled-data-tool.ts`; their tests.
- Modify: `src/application/use-cases/index.ts`, `src/application/use-cases/chronicle-sources.ts` (drop `computeSectionCoverage`, `SectionCoverageRow`), `src/infrastructure/ai/prompts/chronicle-draft.ts` and `src/domain/services/ai-service.ts` / `ai-service-impl.ts` (drop what has no importer left), `src/application/validators/chronicle-entry.ts` (`generateDraftSchema` if unused), `src/infrastructure/ai/agent-tools/index.ts`.

Rule for `chronicle-draft.ts` and the AI service: after the deletions, remove every export with no importer outside its own tests (`grep -rn "<name>" src`); expected to go: `buildChronicleDraftPrompt`, `mapItemsToSections`, the curator/cleaning/validation builders and parsers, `computeItemsHash`, `buildSectionPlaceholder`, `CURATOR_BATCH_SIZE`, and `generateDraft`/`streamDraft`/`streamDraftWithUsage` if unused. Expected to stay: `StyleProfile`, `formatStructuredProfile`, `ChronicleSection`, `DEFAULT_CHRONICLE_SECTIONS`, `resolveSections`, `buildSectionDraftPrompt` (`writeSection`), the public-data prompts that fetch use cases import, and `streamSectionDraft`. Unused `itemRules`/`renderAs`/`groupBy` fields of `default-sections.json` stay (harmless data; `resolveSections` reads the file).

- [ ] **Step 1: Delete and trim**, then run `npx tsc --noEmit`
      Expected: no errors (fix every reference the compiler names; no behaviour changes beyond removal).

- [ ] **Step 2: Run the whole suite and lint**

Run: `yarn test > $SCRATCH/t8.txt 2>&1; tail -15 $SCRATCH/t8.txt; yarn lint 2>&1 | tail -5`
Expected: all tests pass (fewer files than before – deleted tests); lint 0 errors.

- [ ] **Step 3: Confirm nothing points at the pipeline**

Run: `grep -rn "executeChronicleGeneration\|computeSectionCoverage\|getModelProfile\|curat" src | grep -v __tests__`
Expected: no output (a comment mentioning "curated" in `materials.ts` is fine – reword it if it names the removed pipeline as current).

- [ ] **Step 4: Commit**

```bash
git add -A src
git commit -m "chore: remove the curator pipeline, rules-based coverage and model profiles"
```

---

### Task 9: Drop chronicle preparations

**Files:**

- Delete: `src/application/chronicle/preparation.ts`, `src/infrastructure/database/schema/chronicle-preparations.ts`, `src/infrastructure/database/repositories/chronicle-preparation-repository-impl.ts`, `src/domain/repositories/chronicle-preparation-repository.ts`, `src/domain/entities/chronicle-preparation.ts` (and their tests).
- Modify: `src/infrastructure/database/schema/chronicle-entries.ts` and `index.ts` (drop `preparation_id`), `src/domain/entities` (`ChronicleEntry.preparationId`), `src/container/index.ts`, `src/application/chronicle/tool-deps.ts` (no `preparationId`), `src/infrastructure/ai/agent-tools/index.ts` (`ToolContext` without `preparationId` and `chroniclePreparationRepository`), `src/application/chat/chronicle-chat-tools.ts`, `src/application/use-cases/run-chronicle-chat.ts`, `src/application/mcp/writing-tools.ts`, `src/application/use-cases/create-chronicle.ts`, the design doc status line.

- [ ] **Step 1: Remove the code**, then `npx tsc --noEmit`
      Expected: no errors.

- [ ] **Step 2: Push the schema to the local dev DB**

Run: `(set -a; . ./.env.local; set +a; npx drizzle-kit push --force --verbose < /dev/null) 2>&1 | tail -20`
Expected: drops `chronicle_entries.preparation_id` and table `chronicle_preparations`; nothing else. If it proposes any other change, stop and rule on it.

- [ ] **Step 3: Run the whole suite and lint**

Run: `yarn test > $SCRATCH/t9.txt 2>&1; tail -15 $SCRATCH/t9.txt; yarn lint 2>&1 | tail -5; npx tsc --noEmit`
Expected: all green, lint 0 errors.

- [ ] **Step 4: Smoke-check the app without a model call**

With the running dev server (`http://localhost:3007`, do not restart it), log in as `test@example.com` / `password123`, open `/chronicle/d4bb4313-bd8d-4e85-96af-5eff451dbf18`: the page renders, the conversation shows its messages, no server error in the dev log. Do not send a chat message (it calls the API).

- [ ] **Step 5: Update the design doc status and commit**

Status line in `docs/plans/2026-12-08-chronicle-workflow-design.md`: "Plan 2 (in-app workflow, `2026-12-08-in-app-workflow-plan.md`) implemented on <date>; real runs of the planner and writer wait for Martin's consent."

```bash
git add -A src docs
git commit -m "chore: drop chronicle preparations – nothing reads the curator cache any more"
```

---

### Task 10: End-to-end run on simulated models

No code; the executor runs the app the way Martin will and fixes what breaks (each fix test-first, in the task that owns the code, committed separately).

- [ ] **Step 1: Restart the dev server with simulated models**

Stop the running dev server and start it again as `ANTHROPIC_API_KEY= OPENAI_API_KEY= SIMULATE_MODELS=1 yarn dev` (port 3007). Start a Monitor on `.dev-model/requests/` and answer every request with a fresh subagent as `docs/dev/simulated-models.md` says.

- [ ] **Step 2: Walk the workflow in the browser** (`test@example.com` / `password123`), on a new chronicle of the test municipality for 2024, so the existing 2025 chronicle stays as it is:
  1. The kickoff downloads public data and says what is there.
  2. Dalimil asks for an older chronicle; attach a short older chronicle (a 2–3 page PDF or DOCX of a real municipal chronicle from the web, or one written for the test) → chapters and style are shown, the file's materials are gone from "Podklady".
  3. Ask for the plan → extra chapters with reasons, one question; answer it → a fact is saved; agree → the chapters appear on the right.
  4. "Napiš kroniku" → chapters are written one by one on the right, the conversation reports written / empty chapters.
  5. "Přepiš kapitolu Úvod kratší" → only Úvod changes.
     Expected: every step works; nothing reached the real API (the server has no keys).

- [ ] **Step 3: Clean up**

Delete the test chronicle and its messages, the template set in step 2 (`chronicleStyleText` back to what it was), the uploaded file and its materials, and `.dev-model/`; restart the dev server as plain `yarn dev`. Record in the ledger what was run and what was fixed.

---

## After the plan (needs Martin)

- A run on the real API key (Haiku chat, planner and writer) before the app goes live: the simulated models are other Claude models behind a file exchange, so tool-use habits, prompt caching and costs are not tested by Task 10.
