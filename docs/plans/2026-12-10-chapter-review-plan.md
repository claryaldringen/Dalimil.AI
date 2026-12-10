# A Second Reader for Every Chapter – Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every chapter or section the app's writer produces is read by a second model, which fixes clear mistakes and returns questions that only the user can answer.

**Architecture:**

- A new `AiService.reviewChapter` returns exact passage replacements and questions (structured output). Its messages start like the writer's, so a Sonnet review reads the materials from the writer's cache.
- The use case `reviewChapter` reviews on Sonnet with a time limit, applies the fixes and reports progress.
- `writeSection` reviews before saving.
- `writeChronicle` reviews each chapter while the next one is written, and saves the fixes through the same lock as the chapters.

**Tech Stack:** TypeScript, Next.js 16, AI SDK (`generateText` + `Output.object`), Zod, Vitest.

**Spec:** `docs/plans/2026-12-10-chapter-review-design.md`

## Global Constraints

- Code, comments and commits in English; the reviewer prompt in English with Czech output; UI copy in Czech.
- The reviewer is always `anthropic:claude-sonnet-5-5`, whatever model writes.
- The reviewer's messages start exactly like the writer's:
  - the same system message;
  - the same cached materials part.

  Its role and rules come in the task part. It sends no thinking or effort settings (the writer sends none either).

- At most 10 findings per chapter: 7 fixes and 3 questions.
- A failed or timed-out review is not repeated (the AI SDK's own retries cover transient errors); the chapter stays as written. Writing never fails because of the review.
- Layer rules of `CLAUDE.md`: `domain/` imports nothing; `application/` uses `domain/` and `lib/`.
- Commit straight to master and push (`git push -q origin master`). Never force-push. Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- No paid AI calls. The live check runs with `SIMULATE_MODELS=1` and empty API keys; subagents answer for the models.
- While a dev server runs, edit server-imported files only when `.dev-model/requests` is empty. Check this in its own call; HMR kills a running chat turn.
- Tests: `perl -e 'alarm 400; exec @ARGV' yarn test > /private/tmp/claude-503/s/693816250973/scratchpad/suite.log 2>&1`. Types: `npx tsc --noEmit 2>&1 | grep -v "^\.next\|^  "`.

## Review Focus

1. The user edits a chapter in the editor while its review runs. The fixes apply only where their passage is still found exactly once; the user's edit stays (Task 4 test).
2. A fix whose passage includes the heading line would break `replaceSection`. It is skipped (Task 2 test).
3. The reviewer returns an empty passage, or a replacement equal to the passage. It is skipped (Task 2 test).
4. Writing is aborted while the last chapter's review runs. `generation-finished` comes without waiting for the review, and no fix is saved after the abort (Task 4 test).
5. `writeSection` for a heading that does not exist yet (appended). The reviewer gets the chronicle with the new section at its end (Task 3 test).

---

### Task 1: The reviewer call

**Files:**

- Modify: `src/domain/services/ai-service.ts`
- Modify: `src/infrastructure/ai/prompts/chronicle-writer.ts`
- Modify: `src/infrastructure/ai/ai-service-impl.ts`
- Test:
  - `src/infrastructure/ai/prompts/__tests__/chronicle-writer.test.ts`
  - `src/infrastructure/ai/__tests__/ai-service-impl.test.ts`

**Interfaces:**

- Produces, in `ai-service.ts`:

  ```ts
  export interface ReviewChapterInput extends WritingPrefix {
    /** Heading of the chapter or section, without "#". */
    chapter: string;
    /** Its text as written, Markdown with its heading. */
    chapterText: string;
    /** The whole chronicle with the new text in place. */
    chronicleText: string;
    /** The user's wishes for this writing, in Czech. */
    instructions?: string;
    /** Facts the user told: true by definition. */
    facts?: string[];
  }
  export interface ReviewFix {
    quote: string;
    replacement: string;
    reason: string;
  }
  export interface ReviewQuestion {
    quote: string;
    question: string;
  }
  export interface ChapterReview {
    fixes: ReviewFix[];
    questions: ReviewQuestion[];
  }
  ```

  The `AiService` method:

  ```ts
  reviewChapter(
    modelId: string,
    input: ReviewChapterInput,
    abortSignal?: AbortSignal,
  ): Promise<ChapterReview>;
  ```

- Produces, in `chronicle-writer.ts` (next to the writer, because it shares `prefixMessages`):
  - `buildReviewMessages(input: ReviewChapterInput): ModelMessage[]`;
  - `chapterReviewSchema: z.ZodType<ChapterReview>`. Limits: fixes ≤ 7, questions ≤ 3; `quote` ≤ 1500 chars, `replacement` ≤ 3000, `reason` and `question` ≤ 300.

`buildReviewMessages` returns `prefixMessages(input, task)`: the writer's system message and cached materials part, unchanged. The task part:

- starts with `You are now the second reader of this chronicle, not its writer.`;
- shows the whole chronicle, then the chapter to review;
- adds the user's wishes and facts when given.

Its rules (wording left to the builder, but the tested phrases are exact):

- Read the chapter as a careful reader. Find:
  - contradictions inside it and with the rest of the chronicle;
  - things that cannot be right;
  - awkward or unclear sentences;
  - Czech spelling, grammar and typography.
- The task contains `Do not check every claim against the materials.` The materials only tell a writer's mistake from a mistake in the source.
- A fix is only for what is clear. Each fix:
  - `quote` is an exact passage of the chapter, unique in it, never the heading line;
  - `replacement` is its corrected form;
  - `reason` is short Czech for the user.
- A question is for what only the user can know: something implausible that a source states the same way, or sources that disagree. It is in Czech and addresses the user with "vy".
- The user's facts and wishes are true: `Never change what the user's facts or wishes say.`
- Do not change the style the guide asks for. Nothing found → empty lists.

- [ ] **Step 1: Write the failing tests** in `chronicle-writer.test.ts`, `describe("buildReviewMessages")`. The input has the shared test prefix and:
  - `chapter: "Obecní záležitosti"`, a chapter text, a chronicle text;
  - `facts: ["Pavla Pichlerová byla zastupitelkou."]`;
  - `instructions: "Doplň zastupitele."`

  Tests:
  - "starts exactly like the writer, so the materials stay cached": the system message and the first user part deep-equal those of `buildChapterMessages` for the same prefix.
  - "gives the reviewer its role after the materials": the second user part starts with `"You are now the second reader of this chronicle, not its writer."`
  - "shows the chapter and the whole chronicle": the second part contains `chapterText` and `chronicleText`.
  - "keeps the user's facts and wishes": the second part contains:
    - the fact and the wishes;
    - `"Never change what the user's facts or wishes say."`
  - "does not check every claim against the materials": the second part contains `"Do not check every claim against the materials."`
  - "limits the findings": `chapterReviewSchema.safeParse` fails for 8 fixes and for 4 questions, and passes for `{ fixes: [], questions: [] }`.
  - In `ai-service-impl.test.ts`, "reviewChapter returns the model's review": a `MockLanguageModelV3` answers a review JSON. The result equals it; `responseFormat` has `type: "json"`.

- [ ] **Step 2: Run** both test files.
      Expected: FAIL.
- [ ] **Step 3: Implement:**
  - the types and the method in `ai-service.ts`;
  - the builder and the schema in `chronicle-writer.ts`;
  - `AiServiceImpl.reviewChapter`, like `planChronicle`: `generateText`, `Output.object({ schema: chapterReviewSchema })`, `abortSignal`. No thinking or effort options.

  Add `reviewChapter: vi.fn()` to any test fake typed as a full `AiService` that tsc flags.

- [ ] **Step 4: Run** both test files and tsc.
      Expected: PASS, no type errors.
- [ ] **Step 5: Commit** "Ask a second reader to review a chapter".

### Task 2: Review a chapter and apply its fixes

**Files:**

- Modify: `src/lib/constants.ts`
- Modify: `src/lib/ai-models.ts`
- Create: `src/application/chronicle/review-chapter.ts`
- Test:
  - `src/lib/__tests__/ai-models.test.ts`
  - create `src/application/chronicle/__tests__/review-chapter.test.ts`

**Interfaces:**

- Consumes: `AiService.reviewChapter`, `ReviewFix`, `WritingPrefix` (Task 1).
- Produces:
  - `REVIEW_MODEL_ID = "anthropic:claude-sonnet-5-5"` in `constants.ts`.
  - `reviewTimeoutMs(vars: Record<string, string | undefined> = process.env): number` in `ai-models.ts`. It returns `180_000`, or `960_000` when `SIMULATE_MODELS === "1"` and `NODE_ENV !== "production"`. Simulated answers take minutes; the simulated model waits up to 15.
  - In `review-chapter.ts`:

    ```ts
    export function applyReviewFixes(
      chapterText: string,
      fixes: ReviewFix[],
    ): { text: string; applied: ReviewFix[] };

    export interface ChapterReviewOutcome {
      chapter: string;
      reviewed: boolean;
      /** The chapter with the applied fixes (the writer's text when none). */
      text: string;
      /** The applied fixes, to apply again to a text edited meanwhile. */
      applied: ReviewFix[];
      /** Reasons of the applied fixes, in Czech. */
      fixes: string[];
      /** Questions for the user, in Czech. */
      questions: string[];
    }

    export async function reviewChapter(
      deps: { aiService: Pick<AiService, "reviewChapter"> },
      input: {
        prefix: WritingPrefix;
        chapter: string;
        chapterText: string;
        chronicleText: string;
        instructions?: string;
        facts?: string[];
        abortSignal?: AbortSignal;
        /** Default: reviewTimeoutMs(). */
        timeoutMs?: number;
        report?: (item: ActivityItem) => void;
      },
    ): Promise<ChapterReviewOutcome>;
    ```

`applyReviewFixes` applies the fixes in order on the text as it is after the previous ones. It skips a fix when:

- its `quote` is empty;
- its `quote` equals its `replacement`;
- its `quote` is not found exactly once;
- its `quote` overlaps the first line (the heading).

`reviewChapter` behaves as follows:

- It reports `{ label: "Kontrola: <chapter>", state: "running" }`.
- It calls `aiService.reviewChapter(REVIEW_MODEL_ID, …)` with `AbortSignal.any([abortSignal, AbortSignal.timeout(timeoutMs)])`.
- When the caller aborted, it throws the abort.
- On any other error or a timeout, it returns `reviewed: false` and `console.warn`s the chapter and the error. In that case `text` is `chapterText` and the lists are empty.
- At the end it reports the same label with:
  - `state: "done"` and `note`: the counts joined by ", " (`czechPlural(n, "oprava", "opravy", "oprav")` and `czechPlural(n, "otázka", "otázky", "otázek")`, a zero count left out), or `"bez připomínek"`;
  - or `state: "failed"` and `note: "nepodařilo se"`.

- [ ] **Step 1: Write the failing tests:**
  - `ai-models.test.ts`:
    - "gives a review three minutes": `{}` → `180_000`;
    - "waits for simulated answers": `{ SIMULATE_MODELS: "1" }` → `960_000`, and with `NODE_ENV: "production"` → `180_000`.
  - `applyReviewFixes`:
    - "replaces a passage found once": `"# K\n\nRozpočet 2024 schválen."` with `{ quote: "Rozpočet 2024", replacement: "Rozpočet 2025" }` → text `"# K\n\nRozpočet 2025 schválen."`, one applied.
    - "skips a passage that is missing or found twice";
    - "skips an empty passage and one that does not change";
    - "skips a fix that changes the heading line": quote `"# K\n\nRozpočet"` → text unchanged.
  - `reviewChapter` with a fake `aiService.reviewChapter`:
    - "has Sonnet review the chapter": the model is `"anthropic:claude-sonnet-5-5"`, and the call gets `chapter`, `chapterText`, `chronicleText`, `facts`, `instructions` and the prefix.
    - "returns the corrected chapter, the reasons and the questions".
    - "keeps the chapter when the review fails": the fake rejects → one call, `reviewed: false`, `text === chapterText`.
    - "gives up after the time limit": `timeoutMs: 10`, a fake that waits for its signal and rejects with it → `reviewed: false`.
    - "throws when the writing was aborted".
    - "reports the review":
      - running, then done with `"1 oprava, 1 otázka"`;
      - `"bez připomínek"` for an empty review;
      - failed with `"nepodařilo se"`.
- [ ] **Step 2: Run** both test files.
      Expected: FAIL.
- [ ] **Step 3: Implement** the constant, `reviewTimeoutMs` and `review-chapter.ts` as described.
- [ ] **Step 4: Run** both files.
      Expected: PASS.
- [ ] **Step 5: Commit** "Review a written chapter and apply the clear fixes".

### Task 3: `writeSection` is reviewed before it is saved

**Files:**

- Modify: `src/application/chronicle/write-section.ts`
- Modify: `src/application/chat/chronicle-chat-tools.ts` (the `writeSection` tool)
- Test: `src/application/chat/__tests__/chronicle-chat-tools.test.ts`

**Interfaces:**

- Consumes: `reviewChapter`, `ChapterReviewOutcome` (Task 2).
- Produces:
  - `draftSection(deps: WritingContextDeps & { aiService: Pick<AiService, "streamChapter" | "reviewChapter"> }, input: DraftSectionInput & { report?: (item: ActivityItem) => void }): Promise<{ text: string; review: ChapterReviewOutcome }>`.
  - The tool's output is `{ ok: true, action, text, reviewed, fixes, questions, activity }`; `text` is the corrected section.

`draftSection`:

1. After the writer, it builds the chronicle with the new section in place: `replaceSection(current, heading, section)`, or the section appended as the tool does.
2. It reviews with `chapterText` = the section, the user's `instructions` and `facts`, and the writing context's `prefix`.
3. It returns the review's `text`.

The tool:

- passes `report` from `createActivityReporter(ctx.writer, toolCallId)`;
- saves the corrected section;
- strips `activity` in `toModelOutput`, as `searchMaterials` does.

Append to its description:

> The new text is read by a second reader before it is saved: `fixes` lists what it corrected, `questions` what only the user can answer. Say in one sentence what was corrected, in the user's terms, then ask the first question – also when it is about something a source states implausibly. Say nothing about the reader when `reviewed` is false.

- [ ] **Step 1: Write the failing tests** (the setup's `aiService` gets `reviewChapter: vi.fn(async () => ({ fixes: [], questions: [] }))` by default; a test can override it):
  - "saves the section as the reviewer corrected it": the review returns a fix of `"Nový úvod."` → `"Nový úvod obce."` → the saved content and the returned `text` have the corrected sentence; `fixes` has the reason.
  - "returns the reviewer's questions".
  - "gives the reviewer the chronicle with the new section in place": `chronicleText` contains the new section and not `"Starý úvod."`.
  - "gives the reviewer a new section at the end of the chronicle": an unknown heading → `chronicleText` ends with the new section.
  - "gives the reviewer the user's facts and wishes".
  - "saves the writer's text when the review fails": the fake rejects → `reviewed: false`, the writer's text is saved.
  - "shows the review in the chat": a `data-activity` part with `label: "Kontrola: Úvod"` is written; the model output has no `activity`.
- [ ] **Step 2: Run** `npx vitest run src/application/chat/__tests__/chronicle-chat-tools.test.ts`.
      Expected: the new tests FAIL.
- [ ] **Step 3: Implement** `draftSection` and the tool.
- [ ] **Step 4: Run** the file and tsc.
      Expected: PASS, no type errors.
- [ ] **Step 5: Commit** "Review a rewritten section before saving it".

### Task 4: `writeChronicle` reviews each chapter while the next is written

**Files:**

- Modify: `src/lib/chronicle-chat.ts` (event)
- Modify: `src/components/workspace/generation-state.ts`
- Modify: `src/components/workspace/chronicle-workspace.tsx`
- Modify: `src/application/chronicle/write-chronicle.ts`
- Modify: `src/application/chat/chronicle-chat-tools.ts` (the `writeChronicle` tool)
- Modify: `CLAUDE.md`
- Test:
  - `src/application/chronicle/__tests__/write-chronicle.test.ts`
  - `src/components/workspace/__tests__/generation-state.test.ts`
  - `src/application/chat/__tests__/chronicle-chat-tools.test.ts`

**Interfaces:**

- Consumes: `reviewChapter`, `applyReviewFixes`, `ChapterReviewOutcome` (Task 2).
- Produces:
  - A new event: `| { kind: "content-revised"; content: string }`, documented as "Chronicle text corrected by the review while writing goes on; the live chapter stays."
  - `WriteChronicleInput.report?: (item: ActivityItem) => void`.
  - `WriteChronicleResult.reviews: { chapter: string; reviewed: boolean; fixes: string[]; questions: string[] }[]`, in the order of the chapters.
  - `deps.aiService` is `Pick<AiService, "streamChapter" | "reviewChapter">`.

`writeChronicle`:

1. After a chapter is saved, it starts `reviewChapter` without awaiting it:
   - the saved chapter as `chapterText`;
   - the text after the save as `chronicleText`;
   - `instructions`, `ctx.prefix`, `abortSignal`, `report`.
2. When a review returns applied fixes, under the lock:
   - re-read the text;
   - take the chapter with `getSection`;
   - apply `outcome.applied` with `applyReviewFixes`;
   - save with `replaceSection(…, { level: 1 })` and emit `content-revised`.

   Skip this when the writing was aborted or the chapter is gone.

3. Every content save (chapters and fixes) goes through one promise-chain lock, so no save overwrites another.
4. Before `generation-finished` it awaits all reviews (`Promise.allSettled`), unless aborted. On abort it does not wait.

The reducer:

- `content-revised` returns the state unchanged (the live chapter stays).

The workspace:

- handles `content-revised` like `content-updated` (sets the entry content, refreshes).

The tool:

- passes `report` from an activity reporter;
- returns `activity`;
- strips it in `toModelOutput`.

Append to its description:

> Each written chapter is read by a second reader: `reviews` lists per chapter what it corrected (`fixes`) and `questions` only the user can answer. Say in one sentence what was corrected, then ask the most important question – also when it is about something a source states implausibly – one at a time, at most three after writing the whole chronicle, and offer the rest.

`CLAUDE.md`, in the writing bullet: after the writer, Claude Sonnet reads each chapter or section afresh as a second reader. It fixes clear mistakes by exact replacements and returns questions for the user (`src/application/chronicle/review-chapter.ts`, design `docs/plans/2026-12-10-chapter-review-design.md`).

- [ ] **Step 1: Write the failing tests:**
  - `write-chronicle.test.ts` (the setup's `aiService` gets a scripted `reviewChapter`; empty review by default):
    - "reviews every written chapter": two empty chapters → two review calls. `chronicleText` of the first contains the first chapter's text; `reviews` has both chapters.
    - "applies a chapter's fixes and emits content-revised": the review of chapter A fixes `"Napsáno."` → `"Napsáno správně."`. The saved content has the fix, and a `content-revised` event carries it.
    - "writes the next chapter while the previous one is reviewed": the review of A resolves only after B's `streamChapter` was called (a deferred promise). Both chapters and A's fix end up in the text.
    - "keeps the user's edit made during the review": while A's review is pending, the test changes the entry content of A to `"# A\n\nNapsáno. Doplněno uživatelem."`. After the review, the text has both the user's addition and the fix.
    - "does not wait for reviews after an abort":
      - the review of the last chapter never resolves, and the test aborts;
      - `writeChronicle` returns with `aborted: true`;
      - `generation-finished` was emitted;
      - no `content-revised` follows.
    - "keeps writing when a review fails": the review rejects → the chapter stays, `reviewed: false`, `generation-finished` with `ok: true`.
  - `generation-state.test.ts`: "keeps the live chapter when the review corrects the text": after a step and some text, `content-revised` leaves `chapter` and `text` as they were.
  - `chronicle-chat-tools.test.ts`: "writeChronicle shows the reviews in the chat and keeps them from the model": a `data-activity` part with `"Kontrola: Úvod"` is written. The model output has `reviews` and no `activity`.
- [ ] **Step 2: Run** these three files.
      Expected: the new tests FAIL.
- [ ] **Step 3: Implement** the event, the reducer, the workspace case, `writeChronicle`, the tool and `CLAUDE.md`.
- [ ] **Step 4: Run** the full suite and tsc.
      Expected: all PASS, tsc clean.
- [ ] **Step 5: Commit** "Review each chapter of the chronicle while the next is written" (with `CLAUDE.md`) and push.

### Task 5: Try it on Račice (local DB, not committed)

**Interfaces:** consumes the whole feature.

- [ ] **Step 1:** Start `ANTHROPIC_API_KEY= OPENAI_API_KEY= SIMULATE_MODELS=1 yarn dev` and watch `.dev-model/requests`. Answer each request with a subagent on the matching model (Sonnet for `claude-sonnet*`, Haiku for `claude-haiku*`), using the standard brief from `docs/dev/simulated-models.md`.
- [ ] **Step 2:** In the browser, log in as `test@example.com` / `password123`. Open `/chronicle/cb37a1e1-2ae5-4ef5-a2c9-dc6baf639b73` and write "Napiš prosím znovu kapitolu Obecní záležitosti."
- [ ] **Step 3:** Check:
  - the chat shows "Kontrola: Obecní záležitosti";
  - the reviewer's request starts with the same system message and materials as the writer's;
  - the saved chapter has the fixes;
  - Dalimil says what was corrected and asks the first question. "Návrh rozpočtu obce Račice 2024" in December is a likely one.
- [ ] **Step 4:** Stop the server and the watch. Report to Martin:
  - the fixes;
  - the questions;
  - how long the review took;
  - that the cache hit (`cache_read_input_tokens`) can only be checked on the real API.
