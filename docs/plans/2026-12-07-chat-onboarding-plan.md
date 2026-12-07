# Chat Onboarding and Attachments Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** New users set up their municipality by talking to Dalimil (Haiku) in
the workspace's middle panel, files can be attached in any chat, and the app
runs only on API models (no Ollama).

**Architecture:** A second conversation, the setup chat, follows the chronicle
chat pattern (use case → `createUIMessageStream` + `streamText` with tools,
transient data parts for UI events, conversation persisted every turn). It is
stored per user and moved into the first chronicle. Geolocation is a
client-side tool (`onToolCall` + `addToolOutput`); creating the municipality
is a tool with `needsApproval` (`addToolApprovalResponse`). Attachments reuse
the upload pipeline; messages carry only upload references, which become short
notes for the model through `convertToModelMessages({ convertDataPart })`.

**Tech Stack:** Next.js 16 App Router, React 19, AI SDK 6.0.111 (`ai`,
`@ai-sdk/react`, `@ai-sdk/anthropic`), Drizzle + Postgres 17, Auth.js v5 (JWT),
Vitest + Testing Library (jsdom), Tailwind 4 / shadcn.

**Spec:** `docs/plans/2026-12-07-chat-onboarding-design.md` (builds on
`docs/plans/2026-12-07-chat-workspace-design.md`). Read both.

## Global Constraints

- Conversation model `anthropic:claude-haiku-5-5`; default writing model
  `anthropic:claude-sonnet-5-5`; background helper tasks
  `anthropic:claude-haiku-5-5`.
- No Ollama anywhere. Stored `ollama:*` model ids count as unset.
- User-facing text in Czech, formal "vy". In Czech use the en dash "–" with
  spaces, never "—". Code, comments, commits and docs in English.
- Clean Architecture: `domain` imports nothing; `application` imports `domain`
  and `lib`; `infrastructure` implements `domain` interfaces; `app` composes
  through `getContainer()`. Nothing in `application` imports `next/*`.
- The model never receives file contents through the message history.
  Assistant content sent by the client is never trusted.
- No paid model calls in automated tests: `MockLanguageModelV3` from `ai/test`
  and `vi.mock("@/infrastructure/ai/provider-registry", …)` as in
  `src/application/use-cases/__tests__/run-chronicle-chat.test.ts`.
- A run with the real model happens only after Martin approves it.
- Schema changes: `yarn db:push` against the local DB `dalimil_ai`.
- Every task ends green: `yarn vitest run <its test files>`, `npx tsc --noEmit`,
  `yarn lint` (0 errors), `npx prettier --check` on the touched files.

## Review Focus

1. **Location fails** (permission denied, timeout, no geolocation API, plain
   http origin): `requestLocation` must still resolve with an error output so
   the turn continues and Dalimil asks for the name. Test in Task 13
   (`getBrowserLocation`).
2. **Reload while the confirmation card is pending:** the stored
   `approval-requested` part must still accept the response after reload.
   Test in Task 4 (merge accepts an approval response for a stored request)
   and Task 12 (approval turn runs from stored history).
3. **A forged assistant message from the client** (edited text, output for a
   server tool, unknown approval id) changes nothing. Test in Task 4.
4. **Setup history inside a chronicle:** the moved conversation contains tool
   parts of setup tools the chronicle chat does not have; converting it must
   not break the chronicle chat. Test in Task 5.
5. **Browsers send an empty or generic MIME type** for HEIC and some office
   files: the type comes from the extension. Test in Task 6.

---

### Task 1: Model roles

**Files:**

- Modify: `src/lib/constants.ts`
- Replace: `src/lib/default-ai-model.ts` → `src/lib/ai-models.ts`;
  `src/lib/__tests__/default-ai-model.test.ts` → `src/lib/__tests__/ai-models.test.ts`
- Modify (conversation model): `src/application/use-cases/run-chronicle-chat.ts`
- Modify (writing model): `src/application/use-cases/prepare-chronicle-generation.ts`,
  `src/application/use-cases/generate-chronicle-draft.ts`
- Modify (helper model): `src/application/use-cases/execute-crawl.ts`,
  `discover-municipality-context.ts`, `fetch-news.ts`, `process-upload.ts`,
  `src/app/api/municipality/style-reference/route.ts`
- Modify: `src/app/api/ai/status/route.ts`, `src/app/api/municipality/route.ts`,
  `src/app/(dashboard)/municipality/page.tsx`
- Test: `src/lib/__tests__/ai-models.test.ts`,
  `src/application/use-cases/__tests__/run-chronicle-chat.test.ts`

**Interfaces:**

- Produces, in `src/lib/constants.ts`: `CHAT_MODEL_ID = "anthropic:claude-haiku-5-5"`,
  `HELPER_MODEL_ID = "anthropic:claude-haiku-5-5"`,
  `DEFAULT_WRITING_MODEL_ID = "anthropic:claude-sonnet-5-5"`.
  `DEFAULT_AI_MODEL_ID` is removed.
- Produces, in `src/lib/ai-models.ts`:
  `resolveWritingModelId(aiModelId: string | null | undefined): string` and
  `isAiConfigured(vars?: Record<string, string | undefined>): boolean`
  (true when `ANTHROPIC_API_KEY` is non-blank). Both default to `process.env`
  where relevant.

- [ ] **Step 1: Write the failing tests**

`ai-models.test.ts`:

- `resolveWritingModelId(null)`, `("")` and `("ollama:qwen2.5:14b")` all return
  `"anthropic:claude-sonnet-5-5"`.
- `resolveWritingModelId("anthropic:claude-opus-5-5")` and `("openai:gpt-4o")`
  return their input.
- `isAiConfigured({ ANTHROPIC_API_KEY: "sk-ant" })` is `true`;
  `({ ANTHROPIC_API_KEY: " " })` and `({ OPENAI_API_KEY: "sk" })` are `false`.

`run-chronicle-chat.test.ts`: make the mocked `registry.languageModel` a
`vi.fn(() => model)` and assert it was called with
`"anthropic:claude-haiku-5-5"` although the municipality's `aiModelId` is
`"mock:model"`.

- [ ] **Step 2: Run them to verify they fail**

Run: `yarn vitest run src/lib/__tests__/ai-models.test.ts src/application/use-cases/__tests__/run-chronicle-chat.test.ts`
Expected: FAIL (module `../ai-models` not found; model id mismatch).

- [ ] **Step 3: Implement**

Write `ai-models.ts` and the constants. Replace every
`municipality.aiModelId ?? getDefaultAiModelId()`: writing use cases call
`resolveWritingModelId(municipality.aiModelId)`, helper tasks use
`HELPER_MODEL_ID`, and `runChronicleChat` uses `CHAT_MODEL_ID`. In
`/api/ai/status`, `configured` is `isAiConfigured()`. `/api/municipality` GET
returns `defaultAiModelId: DEFAULT_WRITING_MODEL_ID`.

Set `AI_MODEL_OPTIONS` to exactly:

```ts
[
  {
    value: "anthropic:claude-sonnet-5-5",
    label: "Claude Sonnet 5.5 (doporučeno)",
  },
  {
    value: "anthropic:claude-opus-5-5",
    label: "Claude Opus 5.5 (nejkvalitnější, dražší)",
  },
  {
    value: "anthropic:claude-haiku-5-5",
    label: "Claude Haiku 5.5 (nejlevnější)",
  },
  { value: "openai:gpt-4o", label: "GPT-4o" },
  { value: "openai:gpt-4o-mini", label: "GPT-4o Mini (ekonomický)" },
];
```

In the municipality settings, relabel the select "Model pro psaní textu
kroniky". A stored id that is not in the options (e.g. `ollama:*`) shows the
default.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the command from Step 2, then `yarn test`.
Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -m "feat: split AI models into conversation, writing and helper roles"`

---

### Task 2: Remove Ollama

**Files:**

- Modify: `src/infrastructure/ai/provider-registry.ts` (only `anthropic`, `openai`)
- Modify: `package.json`, `yarn.lock` (`yarn remove @ai-sdk/openai-compatible`; it
  is only imported by the registry)
- Modify: `src/lib/env.ts` (drop `AI_CONCURRENCY_OLLAMA` and its mapping)
- Modify: `src/infrastructure/ai/model-profiles.ts` (`OLLAMA_PROFILE` →
  `CONSERVATIVE_PROFILE`, still the default for unknown providers;
  `ProviderKey = "anthropic" | "openai"`)
- Modify: `src/infrastructure/ai/__tests__/model-profiles.test.ts`
- Modify: `src/scripts/set-style-reference.ts` (fallback → `resolveWritingModelId`)
- Modify comments: `execute-chronicle-generation.ts:522`,
  `context-discovery-service-impl.ts:83`, `src/app/api/chronicle/generate/route.ts:10`
- Modify: `.env.example`, `CLAUDE.md`

- [ ] **Step 1: Update `model-profiles.test.ts`**

An `"ollama:anything"` id now gets the conservative default profile, the same
as `"unknown:model"`.

- [ ] **Step 2: Run it to verify it fails**

Run: `yarn vitest run src/infrastructure/ai/__tests__/model-profiles.test.ts`
Expected: FAIL.

- [ ] **Step 3: Remove Ollama from the files listed above**

Then clean the local data:
`psql -h localhost -U postgres -d dalimil_ai -c "UPDATE municipalities SET ai_model_id = NULL WHERE ai_model_id LIKE 'ollama:%';"`

- [ ] **Step 4: Verify**

Run: `grep -rni "ollama" src .env.example CLAUDE.md`
Expected: no output.
Run: `yarn test && npx tsc --noEmit`
Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -m "chore: remove Ollama support"`

---

### Task 3: `writeSection` writes with the writing model

**Files:**

- Modify: `src/application/chat/chronicle-chat-tools.ts`
- Modify: `src/application/use-cases/run-chronicle-chat.ts` (fills the new context fields)
- Modify: `src/infrastructure/ai/prompts/chronicle-chat-system.ts` (the
  `writeSection` guidance: pass instructions and facts, not finished text)
- Test: `src/application/chat/__tests__/chronicle-chat-tools.test.ts`

**Interfaces:**

- Consumes: `AiService.streamSectionDraft(modelId, input: GenerateSectionInput)`
  (`src/domain/services/ai-service.ts`), `resolveWritingModelId` (Task 1).
- Produces: `ChronicleChatToolContext` gains `writingModelId: string`,
  `municipalityName: string`, `styleReference?: string`,
  `municipalityContext?: string | null`. The `writeSection` input becomes
  `{ heading: string; instructions: string; facts?: string[] }` and its output
  stays `{ ok: true; action: "replaced" | "appended" } | { ok: false; error: string }`.

- [ ] **Step 1: Rewrite the `writeSection` tests**

The fake container gets
`aiService.streamSectionDraft: vi.fn(() => ({ textStream: (async function* () {})(), finalResult: Promise.resolve({ content, tokensUsed: 0, model: "m", durationMs: 0 }) }))`.

- `asks the writing model and replaces one section`: the fake returns
  `"# Úvod\n\nNový úvod."`. Call with `{ heading: "Úvod", instructions: "Zmiň výročí", facts: ["700 let obce"] }`.
  Assert `streamSectionDraft` was called with `"anthropic:claude-sonnet-5-5"`
  and an input where `sectionName === "Úvod"`, `instructions` contains both
  `"Zmiň výročí"` and `"Starý úvod."`, and `items[0].title === "700 let obce"`.
  The content contains `"Nový úvod."`, not `"Starý úvod."`, and still has
  `"# Různé\n\nNic dalšího."`. A `content-updated` event was written.
- `appends a section that does not exist yet`: the fake returns `"Pouť."`
  (no heading). Result `{ ok: true, action: "appended" }`, and the content ends
  with `"# Kultura\n\nPouť."`.
- `leaves the chronicle unchanged when the writing model fails`:
  `finalResult` rejects. Result `ok: false`, content unchanged, no event.

- [ ] **Step 2: Run them to verify they fail**

Run: `yarn vitest run src/application/chat/__tests__/chronicle-chat-tools.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

The current section text (`getSection`) goes into `instructions` under
"Current text of the section:". Facts map to
`{ title: fact, content: null, type: "fact", date: null, category: null }`.
When the generated text has no heading line, prefix `# ${heading}`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the command from Step 2.
Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -m "feat: chronicle sections are written by the municipality's writing model"`

---

### Task 4: Merging messages sent by the client

**Files:**

- Create: `src/application/chat/merge-incoming-message.ts`
- Modify: `src/application/use-cases/run-chronicle-chat.ts`,
  `src/app/api/chronicle/entries/[id]/chat/route.ts`
- Test: `src/application/chat/__tests__/merge-incoming-message.test.ts`

**Interfaces:**

- Produces:
  ```ts
  export class InvalidChatMessageError extends ValidationError {}
  export function mergeIncomingMessage<M extends UIMessage>(
    history: M[],
    incoming: M,
    options: { clientTools: readonly string[] },
  ): M[];
  ```
- Rules: a user message is appended, or, when its id exists, replaces that
  message and drops everything after it. An assistant message must match a
  stored message by id (else `InvalidChatMessageError`). From it the server
  takes only (a) for stored parts `tool-<name>` with `name` in `clientTools`
  and state `input-available`: the incoming part when its state is
  `output-available` or `output-error`; (b) for stored parts in state
  `approval-requested`: the incoming part when its state is
  `approval-responded` and `approval.id` matches. Everything else comes from
  the stored message.

- [ ] **Step 1: Write the failing tests**

- `appends a new user message`
- `replaces an edited user message and drops what followed`
- `takes a client tool output for a stored call`: stored
  `{ type: "tool-requestLocation", toolCallId: "c1", state: "input-available", input: {} }`,
  incoming the same part with `state: "output-available", output: { lat: 49.4, lon: 15.2, accuracy: 30 }`,
  `clientTools: ["requestLocation"]`. The result part equals the incoming one.
- `takes an approval response for a stored request`: stored
  `state: "approval-requested", approval: { id: "a1" }`; incoming
  `state: "approval-responded", approval: { id: "a1", approved: true }`. The
  result has `approved: true`.
- `ignores everything else the client changed`: the incoming assistant message
  changes a text part to `"Hacked"`, gives an output to a server tool part
  (`tool-confirmMunicipality`, `input-available`) and answers an approval with
  `id: "zzz"`. The result equals the stored message.
- `rejects an assistant message that is not in the history`: throws
  `InvalidChatMessageError`.

- [ ] **Step 2: Run them to verify they fail**

Run: `yarn vitest run src/application/chat/__tests__/merge-incoming-message.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement and use it in the chronicle chat**

`runChronicleChat` calls `mergeIncomingMessage(history, input.message, { clientTools: [] })`.
The route's body schema allows `role: "user" | "assistant"` and maps
`InvalidChatMessageError` to 400 `"Neplatná zpráva"`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the command from Step 2 plus `yarn vitest run src/application/use-cases/__tests__/run-chronicle-chat.test.ts`.
Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -m "feat: accept tool outputs and approvals from the chat client safely"`

---

### Task 5: Model input built from chat messages

**Files:**

- Create: `src/lib/chat-parts.ts` (shared client/server types)
- Create: `src/application/chat/to-model-messages.ts`
- Create: `src/application/chat/describe-uploads.ts`
- Modify: `src/lib/chronicle-chat.ts`, `src/application/use-cases/run-chronicle-chat.ts`
- Test: `src/application/chat/__tests__/to-model-messages.test.ts`,
  `src/application/chat/__tests__/describe-uploads.test.ts`

**Interfaces:**

- Produces, in `src/lib/chat-parts.ts`:
  ```ts
  export type ChatTrigger =
    | { kind: "kickoff" }
    | { kind: "uploads-processed"; uploadIds: string[] };
  export interface AttachmentRef {
    uploadId: string;
    fileName: string;
    mimeType: string;
    fileSize: number;
  }
  export type ChatDataParts = {
    trigger: ChatTrigger;
    attachments: { files: AttachmentRef[] };
  };
  export function isHiddenMessage(message: UIMessage): boolean; // user message whose parts are all data-trigger
  ```
  `ChronicleUIMessage` becomes `UIMessage<never, { chronicle: ChronicleEvent } & ChatDataParts>`.
- Produces:
  ```ts
  export function createUploadDescriber(
    deps: { uploadRepository: Pick<UploadRepository, "findById"> },
    municipalityId: string | null,
  ): (uploadIds: string[]) => Promise<Map<string, string>>;
  export async function toModelMessages(
    messages: UIMessage[],
    options: {
      tools: ToolSet;
      describeUploads: (ids: string[]) => Promise<Map<string, string>>;
    },
  ): Promise<ModelMessage[]>;
  ```
- Notes (English, for the model): `Attachment "<fileName>" (upload <id>): <state>`
  where state is `still being processed` | `processed, <n> knowledge items created`
  (plus `, document type: <documentType>` when set) |
  `could not be read (<errorMessage>)` | `not available`. An upload of another
  municipality, or with `municipalityId === null`, is `not available`.
- Trigger text: kickoff → `[The user has just opened Dalimil. Greet them and begin.]`;
  uploads-processed → `[These files have finished processing:]` followed by
  their notes.
- Conversion: `convertToModelMessages(filtered, { tools, convertDataPart, ignoreIncompleteToolCalls: true })`,
  after removing tool parts whose tool name is not in `tools`. Other data parts
  convert to nothing.

- [ ] **Step 1: Write the failing tests**

- `turns attachment references into notes`: a user message with a text part
  and a `data-attachments` part of two files; the model user message contains
  both notes and the text.
- `turns a kickoff trigger into an instruction`.
- `drops tool parts of tools this chat does not have`: an assistant message
  with a `tool-confirmMunicipality` output part and a text part, converted
  with only the chronicle tools. No tool call or result is in the output and
  the text is kept.
- `describe-uploads.test.ts`: completed (`itemsCreated: 14`,
  `documentType: "zpravodaj"`), processing, failed, and another
  municipality's upload map to the four notes above.

- [ ] **Step 2: Run them to verify they fail**

Run: `yarn vitest run src/application/chat/__tests__/to-model-messages.test.ts src/application/chat/__tests__/describe-uploads.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement and use it in `runChronicleChat`**

Build the tools inside `execute`, then
`await toModelMessages(messages, { tools, describeUploads })`, then
`streamText`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: the command from Step 2, then `yarn test`.
Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -m "feat: build model input from chat messages with attachment notes"`

---

### Task 6: More file formats

**Files:**

- Modify: `src/application/validators/upload.ts`
- Modify: `src/infrastructure/document/document-extractor-service-impl.ts`
- Modify: `src/app/api/uploads/route.ts`, `src/components/upload/upload-card.tsx`
  (`accept` list)
- Modify: `package.json` (`yarn add officeparser heic-convert`, plus
  `@types/heic-convert` if published)
- Test: `src/application/validators/upload.test.ts` (create if missing)

**Interfaces:**

- Produces: `ALLOWED_MIME_TYPES` plus `"image/heic"`, `"image/heif"`,
  `"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"`,
  `"application/vnd.oasis.opendocument.spreadsheet"`,
  `"application/vnd.oasis.opendocument.text"`,
  `"application/vnd.openxmlformats-officedocument.presentationml.presentation"`.
- Produces: `resolveMimeType(fileName: string, browserType: string): string`.
  It uses the extension when `browserType` is `""` or
  `"application/octet-stream"`, otherwise `browserType`.
- Produces: `UNSUPPORTED_FORMAT_MESSAGE`, used as the enum error, exactly:
  `"Tento typ souboru neumím přečíst. Nahrajte prosím PDF, Word (DOCX), Excel (XLSX), OpenDocument (ODT, ODS), PowerPoint (PPTX), text (TXT, CSV) nebo obrázek (JPG, PNG, WEBP, HEIC). Starší soubory .doc uložte jako PDF nebo DOCX."`
- Produces: `ACCEPT_ATTRIBUTE`, the extension list for `<input accept>`, used
  by the upload card and the chat (Task 8).

- [ ] **Step 1: Write the failing tests**

- `resolveMimeType("IMG_0001.HEIC", "")` → `"image/heic"`.
- `resolveMimeType("tabulka.xlsx", "application/octet-stream")` → the xlsx MIME.
- `resolveMimeType("zapis.pdf", "application/pdf")` → `"application/pdf"`.
- `uploadFileSchema` rejects `mimeType: "application/msword"` with
  `UNSUPPORTED_FORMAT_MESSAGE`.
- `DocumentExtractorServiceImpl.supportsMimeType` is true for all six new types.

- [ ] **Step 2: Run them to verify they fail**

Run: `yarn vitest run src/application/validators/upload.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

HEIC/HEIF is converted to JPEG with `heic-convert`, then goes through the
existing image path. XLSX/ODS/ODT/PPTX use `officeparser` for text. The
upload route uses `resolveMimeType(file.name, file.type)`.

- [ ] **Step 4: Run the tests to verify they pass, then check by hand**

Run: the command from Step 2.
Expected: PASS.
Then upload one real `.xlsx` and one `.heic` on the Podklady page; both reach
"completed" with extracted text.

- [ ] **Step 5: Commit**

`git commit -m "feat: accept HEIC photos and office documents"`

---

### Task 7: `readUpload` tool

**Files:**

- Create: `src/lib/text-passages.ts`
- Create: `src/application/chat/read-upload-tool.ts`
- Modify: `src/application/chat/chronicle-chat-tools.ts` (adds `readUpload`),
  `src/lib/chronicle-chat.ts` (`CHAT_TOOL_LABELS.readUpload`:
  running "Čtu soubor…", done "Soubor přečten")
- Test: `src/lib/__tests__/text-passages.test.ts`,
  `src/application/chat/__tests__/read-upload-tool.test.ts`

**Interfaces:**

- Produces: `findPassages(text: string, query: string, maxChars: number): string`.
  Splits on blank lines and scores paragraphs by matched query terms (terms of
  3 or more characters, case- and diacritics-insensitive). Returns the best
  paragraphs in their original order, joined by `"\n\n…\n\n"`, within
  `maxChars`. With an empty query it returns the start of the text.
- Produces:
  `createReadUploadTool(deps: { uploadRepository: Pick<UploadRepository, "findById"> }, getMunicipalityId: () => string | null)`.
  It returns the AI SDK tool `readUpload({ uploadId: string, query?: string })` →
  `{ ok: true; fileName: string; text: string } | { ok: false; error: string }`,
  with `READ_UPLOAD_MAX_CHARS = 8000`.

- [ ] **Step 1: Write the failing tests**

- `findPassages`:
  - `"kanalizace"` finds the paragraph containing "Kanalizace";
  - `"zastupitelstvo rozpocet"` matches "Zastupitelstvo schválilo rozpočet";
  - the result never exceeds `maxChars`;
  - an empty query returns the first `maxChars`.
- `readUpload`:
  - another municipality's upload → `ok: false`;
  - a processing upload → `ok: false, error` mentions processing;
  - a completed upload with a query → `ok: true` and the matching passage.

- [ ] **Step 2: Run them to verify they fail**

Run: `yarn vitest run src/lib/__tests__/text-passages.test.ts src/application/chat/__tests__/read-upload-tool.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement and add the tool to the chronicle chat**

- [ ] **Step 4: Run the tests to verify they pass**

Run: the command from Step 2.
Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -m "feat: let Dalimil read attached files on demand"`

---

### Task 8: Attachments in the chat UI

**Files:**

- Create: `src/components/workspace/attachments.ts` (pure helpers)
- Create: `src/components/workspace/attachment-tile.tsx`
- Modify: `src/components/workspace/chat-panel.tsx`
- Test: `src/components/workspace/__tests__/attachments.test.ts`

**Interfaces:**

- Consumes: `ChatDataParts`, `AttachmentRef`, `isHiddenMessage` (Task 5);
  `ACCEPT_ATTRIBUTE` (Task 6); `POST /api/uploads` (FormData `file`) →
  `{ upload }`; `GET /api/uploads/[id]` → `{ upload }`.
- Produces: `pluralPodklady(n: number): string` (`1 podklad`, `2 podklady`,
  `5 podkladů`, `0 podkladů`).
- Produces:
  `uploadsReadyTrigger(messages: UIMessage[], statuses: Record<string, "processing" | "completed" | "failed">): string[] | null`.
  It returns the upload ids of the latest user message with attachments when
  none of them is processing and no later `uploads-processed` trigger covers
  them; otherwise `null`.
- Produces: the ChatPanel prop `uploadsEnabled: boolean`.

UI: a paperclip button (lucide `Paperclip`, `aria-label="Přiložit soubory"`);
a hidden `<input type="file" multiple accept={ACCEPT_ATTRIBUTE}>`; dropping
files onto the panel shows an overlay "Pusťte soubory sem". Each file uploads
right after it is attached. Tile states: "Nahrávám…", "Čtu…",
"Hotovo – {pluralPodklady(n)}", "Nepodařilo se přečíst" with the server error
as the tooltip. While a file is processing, the tile polls every 2 s.

Sending: `sendMessage({ role: "user", parts })`, where `parts` holds the text
(if any) plus `{ type: "data-attachments", data: { files } }`. A user message
renders its attachment tiles. Hidden messages do not render. When
`uploadsReadyTrigger` returns ids and the chat is `ready`, send
`{ role: "user", parts: [{ type: "data-trigger", data: { kind: "uploads-processed", uploadIds } }] }`
once. With `uploadsEnabled === false` the button is disabled with the title
"Soubory půjde přiložit, až potvrdíte obec."

- [ ] **Step 1: Write the failing tests**

- `pluralPodklady` for 0, 1, 2, 4, 5 and 22.
- `uploadsReadyTrigger`: returns the ids when both files are completed or
  failed; `null` while one is processing; `null` when a later trigger message
  already lists them.

- [ ] **Step 2: Run them to verify they fail**

Run: `yarn vitest run src/components/workspace/__tests__/attachments.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the helpers, the tile and the ChatPanel changes**

- [ ] **Step 4: Verify**

Run: the command from Step 2.
Expected: PASS.
In the browser (chronicle chat, no AI key needed): attach a PDF and an image
with the button and by drag and drop. The tiles go "Nahrávám…" → "Čtu…" →
done or failed, and the files appear on the Podklady page.

- [ ] **Step 5: Commit**

`git commit -m "feat: attach files in the chat"`

---

### Task 9: Setup conversation storage

**Files:**

- Create: `src/domain/entities/setup-message.ts`,
  `src/domain/repositories/setup-message-repository.ts` (export both from the
  index files)
- Create: `src/infrastructure/database/schema/setup-messages.ts` (export from
  the schema index)
- Create: `src/infrastructure/database/repositories/setup-message-repository-impl.ts`
- Modify: `src/container/index.ts` (`setupMessageRepository`)

**Interfaces:**

- Produces: table `setup_messages`: `id` text PK, `user_id` text FK → `users.id`
  on delete cascade, `role`, `position` int, `message` jsonb, `created_at`;
  index on `user_id`. Mirror `chronicle_messages`.
- Produces:

  ```ts
  interface SetupMessageRepository {
    findByUser(userId: string): Promise<SetupMessage[]>;
    saveConversation(
      userId: string,
      messages: Array<Pick<SetupMessage, "id" | "role" | "message">>,
    ): Promise<void>;
    deleteByUser(userId: string): Promise<void>;
  }
  ```

  `saveConversation` is a transaction (delete then insert with positions),
  like `ChronicleMessageRepositoryImpl`.

- [ ] **Step 1: Implement**

- [ ] **Step 2: Verify**

Run: `yarn db:push`, then `psql -h localhost -U postgres -d dalimil_ai -c "\d setup_messages"`.
Expected: the table with the FK and index. `npx tsc --noEmit` passes.

- [ ] **Step 3: Commit**

`git commit -m "feat: store the setup conversation per user"`

---

### Task 10: Location and ARES lookups

**Files:**

- Create: `src/domain/services/reverse-geocoding-service.ts` (export from the index)
- Create: `src/infrastructure/geocoding/nominatim-geocoding-service.ts`
- Modify: `src/domain/services/ares-service.ts`,
  `src/infrastructure/ares/ares-service-impl.ts`
- Modify: `src/container/index.ts` (`reverseGeocodingService`)
- Test: `src/infrastructure/geocoding/__tests__/nominatim-geocoding-service.test.ts`,
  `src/infrastructure/ares/__tests__/ares-service-impl.test.ts`

**Interfaces:**

- Produces:
  ```ts
  interface PlaceInfo {
    municipalityName: string;
    partName: string | null;
    district: string | null;
    region: string | null;
  }
  interface ReverseGeocodingService {
    findPlace(lat: number, lon: number): Promise<PlaceInfo | null>;
  }
  ```
- Produces:
  `AresService.findMunicipalityByIco(ico: string): Promise<AresSearchResult | null>`.
  It calls GET `${baseUrl}/ekonomicke-subjekty/${ico}`; a 404 or a legal form
  other than municipality (`pravniForma !== "801"`) returns `null`. The result
  maps like `searchMunicipalities`.
- Nominatim: GET
  `https://nominatim.openstreetmap.org/reverse?lat=…&lon=…&format=jsonv2&zoom=14&addressdetails=1&accept-language=cs`
  with `User-Agent: Dalimil.AI/1.0 (+https://dalimilai.cz)`.
  - Calls are at least 1 s apart (one module-level queue) with an 8 s timeout.
  - `municipalityName` is `address.municipality ?? city ?? town ?? village`.
  - `partName` is `village ?? suburb ?? hamlet` when it differs from
    `municipalityName`.
  - `district` is `state_district` without a leading "okres ".
  - `region` is `address.state`.
  - An HTTP error or no name gives `null`.

- [ ] **Step 1: Write the failing tests (mock `global.fetch`)**

- Nominatim:
  - a village inside a municipality maps to the municipality name with
    `partName` set and the district stripped of "okres ";
  - an HTTP 500 gives `null`;
  - two calls start at least 1000 ms apart (fake timers).
- ARES:
  - a municipality record maps to `AresSearchResult`;
  - 404 gives `null`;
  - `pravniForma: "112"` gives `null`.

- [ ] **Step 2: Run them to verify they fail**

Run: `yarn vitest run src/infrastructure/geocoding src/infrastructure/ares`
Expected: FAIL.

- [ ] **Step 3: Implement**

- [ ] **Step 4: Run the tests to verify they pass**

Run: the command from Step 2.
Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -m "feat: server-side reverse geocoding and ARES lookup by IČO"`

---

### Task 11: Setup chat tools

**Files:**

- Create: `src/lib/setup-chat.ts`
- Create: `src/application/chat/setup-chat-tools.ts`
- Create: `src/application/use-cases/start-municipality-background-work.ts`
  (moves the crawl and context-discovery calls out of
  `src/app/api/onboarding/complete/route.ts`)
- Test: `src/application/chat/__tests__/setup-chat-tools.test.ts`

**Interfaces:**

- Produces, in `src/lib/setup-chat.ts`:
  ```ts
  export type SetupEvent =
    | {
        kind: "municipality-confirmed";
        municipality: {
          name: string;
          district: string | null;
          region: string | null;
          ico: string;
        };
      }
    | { kind: "website-set"; websiteUrl: string }
    | { kind: "chronicle-created"; entryId: string };
  export type SetupUIMessage = UIMessage<
    never,
    { setup: SetupEvent } & ChatDataParts
  >;
  export const SETUP_CLIENT_TOOLS = ["requestLocation"] as const;
  export type LocationOutput =
    | { lat: number; lon: number; accuracy: number }
    | { error: "denied" | "unavailable" | "timeout" };
  export const SETUP_TOOL_LABELS: Record<
    string,
    { running: string; done: string }
  >;
  ```
- Produces:
  ```ts
  export interface SetupChatState {
    municipalityId: string | null;
    createdEntryId: string | null;
  }
  export interface SetupChatToolContext {
    userId: string;
    state: SetupChatState; // mutated by the tools within a turn
    container: Container;
    writer: UIMessageStreamWriter<SetupUIMessage>;
    scheduleBackground: (task: () => Promise<void>) => void; // `after` from the route
  }
  export function buildSetupChatTools(ctx: SetupChatToolContext): ToolSet;
  export async function startMunicipalityBackgroundWork(
    container: Container,
    municipalityId: string,
    userId: string,
    schedule: (task: () => Promise<void>) => void,
  ): Promise<void>;
  ```
- Tools (`{ ok: false, error }` on any failure; tools after confirmation
  return `ok: false, error: "municipality not confirmed yet"` without one):

  | Tool                         | Input                                                       | Output / effect                                                                                                                                                                                                                                                                                                     |
  | ---------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `requestLocation`            | `{}`                                                        | no `execute`; output `LocationOutput` from the client                                                                                                                                                                                                                                                               |
  | `findMunicipalityByLocation` | `{ lat, lon }`                                              | `{ ok, place, candidates }`: up to 5 ARES results for `place.municipalityName`, matching district first                                                                                                                                                                                                             |
  | `searchMunicipality`         | `{ name, district? }`                                       | `{ ok, candidates }`: up to 8, matching district first                                                                                                                                                                                                                                                              |
  | `confirmMunicipality`        | `{ ico, name, district }` (name/district only for the card) | `needsApproval: true`. Re-reads by IČO; `null` or a name that differs (normalized) from `name` → `ok: false`. Otherwise calls `completeOnboarding(…, state.municipalityId, { municipality, websiteUrl: null, selectedNews: [] })`, sets `state.municipalityId`, emits `municipality-confirmed`. No background work. |
  | `findWebsite`                | `{}`                                                        | `{ ok, websiteUrl: string \| null }`                                                                                                                                                                                                                                                                                |
  | `setWebsite`                 | `{ url }`                                                   | http/https and `!isPrivateUrl(url)`, saves `websiteUrl`, emits `website-set`                                                                                                                                                                                                                                        |
  | `createFirstChronicle`       | `{ year }` (1900…current year)                              | `createChronicle`, `startMunicipalityBackgroundWork`, sets `state.createdEntryId`, emits `chronicle-created`, returns `{ ok, entryId }`                                                                                                                                                                             |

  `readUpload` (Task 7) is included, bound to `state.municipalityId`.

- [ ] **Step 1: Write the failing tests (fake container)**

- `confirmMunicipality takes the data from ARES, not from the model`: the model
  passes `{ ico: "00248363", name: "Kaliště", district: "Pelhřimov" }` and ARES
  returns `"Obec Kaliště"`. `completeOnboarding` gets the ARES record, the
  event is emitted, `state.municipalityId` is set, and `scheduleBackground` is
  not called.
- `confirmMunicipality refuses an IČO that is not a municipality` (ARES `null`)
  and `refuses a name that does not match the IČO`: nothing is created.
- `confirming another municipality updates the same one`: with
  `state.municipalityId` set, `municipalityRepository.update` is called with
  `websiteUrl: null` and `create` is not called.
- `setWebsite refuses private and non-http addresses`:
  `"http://localhost:3000"` and `"ftp://obec.cz"` are refused;
  `"https://www.obec-kaliste.cz"` is saved and emits `website-set`.
- `tools that need a municipality refuse before confirmation`.
- `createFirstChronicle creates the chronicle and starts background work once`.
- `confirmMunicipality needs approval and requestLocation runs on the client`:
  `needsApproval === true` and `requestLocation.execute === undefined`.

- [ ] **Step 2: Run them to verify they fail**

Run: `yarn vitest run src/application/chat/__tests__/setup-chat-tools.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

- [ ] **Step 4: Run the tests to verify they pass**

Run: the command from Step 2.
Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -m "feat: setup chat tools"`

---

### Task 12: Setup chat use case and route

**Files:**

- Create: `src/infrastructure/ai/prompts/setup-chat-system.ts`
- Create: `src/application/use-cases/run-setup-chat.ts`
- Create: `src/app/api/setup/chat/route.ts`
- Modify: `src/lib/env.ts`, `.env.example` (optional `SUPPORT_EMAIL`)
- Test: `src/application/use-cases/__tests__/run-setup-chat.test.ts`,
  `src/infrastructure/ai/prompts/__tests__/setup-chat-system.test.ts`

**Interfaces:**

- Consumes: Tasks 1, 4, 5, 9 and 11.
- Produces:
  ```ts
  export class SetupClosedError extends DomainError {} // code "SETUP_CLOSED"
  export class SetupLimitError extends DomainError {} // code "SETUP_LIMIT"
  export class AiNotConfiguredError extends DomainError {} // code "AI_NOT_CONFIGURED"
  export const MAX_SETUP_USER_MESSAGES = 40; // hidden trigger messages do not count
  export const MAX_SETUP_STEPS = 8;
  export async function loadSetupConversation(
    container: Container,
    userId: string,
  ): Promise<SetupUIMessage[]>;
  export async function isSetupOpen(
    container: Container,
    user: { id: string; municipalityId: string | null },
  ): Promise<boolean>;
  export async function runSetupChat(
    container: Container,
    input: {
      userId: string;
      municipalityId: string | null;
      message: SetupUIMessage;
      abortSignal: AbortSignal;
      scheduleBackground: (task: () => Promise<void>) => void;
    },
  ): Promise<ReadableStream>;
  export function buildSetupChatSystemPrompt(input: {
    currentYear: number;
    municipality: {
      name: string;
      district: string | null;
      websiteUrl: string | null;
    } | null;
  }): string;
  ```
- `isSetupOpen`: true when the user has no municipality, or the municipality
  has no chronicle and the stored setup conversation is not empty.
- `runSetupChat`:
  - checks `isAiConfigured()` (else `AiNotConfiguredError`) and `isSetupOpen`
    (else `SetupClosedError`);
  - merges with `clientTools: SETUP_CLIENT_TOOLS`, then checks the cap (else
    `SetupLimitError`) and persists;
  - streams with `CHAT_MODEL_ID` and `stopWhen: stepCountIs(MAX_SETUP_STEPS)`;
  - `onFinish`: if `state.createdEntryId`, saves the final messages as that
    chronicle's conversation and calls `setupMessageRepository.deleteByUser`;
    otherwise saves them as the setup conversation.
- Route `POST /api/setup/chat`:
  - requires a session; body `{ message }` with `role` `"user" | "assistant"`;
  - `scheduleBackground = (t) => after(t)`;
  - errors:
    - `SetupClosedError` → 409 `"Nastavení obce už je hotové."`
    - `SetupLimitError` → 429 `"Rozhovor o nastavení obce je příliš dlouhý. Napište prosím na <SUPPORT_EMAIL>."`,
      or without it `"…Obraťte se prosím na správce aplikace."`
    - `AiNotConfiguredError` → 503 `"AI zatím není nastavená. Obraťte se prosím na správce aplikace."`
    - `InvalidChatMessageError` → 400.
- The system prompt (English instructions) requires:
  - replies in Czech with formal "vy", short, one question at a time, no
    technical words;
  - the first turn greets, says in one sentence what Dalimil does, explains
    that the location helps find the municipality, then calls
    `requestLocation`;
  - on a location error it asks for the municipality's name;
  - it never names a municipality that did not come from a tool result;
  - confirmation always goes through `confirmMunicipality` (the button); it
    never asks the user to type "ano";
  - after confirmation it calls `findWebsite` and asks the user to confirm or
    correct the website;
  - then it asks which year to start with (suggesting last year) and calls
    `createFirstChronicle`;
  - finally it says what comes next and offers to download public data, and
    starts nothing else;
  - when `municipality` is given, the prompt states it as already confirmed.

- [ ] **Step 1: Write the failing tests**

`run-setup-chat.test.ts` (`MockLanguageModelV3`, function `doStream` with its
own call counter as in the chronicle chat test):

- `starts with a hidden kickoff and saves the turn`: the incoming message is a
  kickoff trigger and the model replies with text. The model prompt contains
  `"opened Dalimil"`, and the stored setup conversation has 2 messages.
- `stops at the confirmation button and continues after approval`:
  - Turn 1: the model calls `confirmMunicipality`. The stored assistant
    message has a part in state `approval-requested`, and
    `completeOnboarding` was not called.
  - Turn 2: the incoming assistant message has that part `approval-responded`
    with `approved: true`. The tool runs (ARES re-read, municipality created)
    and a `data-setup` `municipality-confirmed` chunk is streamed.
- `moves the conversation into the first chronicle`: the model calls
  `createFirstChronicle`. Afterwards
  `chronicleMessageRepository.saveConversation` was called with the new entry
  id and `setupMessageRepository.deleteByUser` with the user id.
- `refuses when setup is closed` (the municipality has a chronicle) and
  `refuses past the message cap` (40 stored user messages).
- `refuses without an Anthropic key` (`ANTHROPIC_API_KEY` stubbed empty).

`setup-chat-system.test.ts`: the prompt names `requestLocation`,
`confirmMunicipality` and `createFirstChronicle`, contains the current year
minus one, and contains the municipality name when one is given.

- [ ] **Step 2: Run them to verify they fail**

Run: `yarn vitest run src/application/use-cases/__tests__/run-setup-chat.test.ts src/infrastructure/ai/prompts/__tests__/setup-chat-system.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the prompt, the use case and the route**

- [ ] **Step 4: Run the tests to verify they pass**

Run: the command from Step 2, then `yarn test`.
Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -m "feat: setup chat endpoint"`

---

### Task 13: Routing and setup mode

**Files:**

- Modify: `src/proxy.ts`
- Modify: `src/app/(dashboard)/layout.tsx`, `src/app/(dashboard)/page.tsx`
- Create: `src/app/(dashboard)/require-municipality.ts`; use it in
  `chronicle/[id]/page.tsx`, `events`, `municipality`, `admin`
- Modify: `src/components/workspace/app-sidebar.tsx` (`setupMode` prop)
- Modify: `src/components/workspace/chat-panel.tsx` (generic, see below),
  `src/components/workspace/chronicle-workspace.tsx`
- Create: `src/components/workspace/setup-workspace.tsx`,
  `src/components/workspace/municipality-card.tsx`,
  `src/components/workspace/browser-location.ts`
- Delete: `src/app/(onboarding)/`, `src/components/onboarding/`,
  `src/app/api/onboarding/`
- Test: `src/components/workspace/__tests__/browser-location.test.ts`

**Interfaces:**

- Consumes: Tasks 8, 11 and 12; `useSession().update` from `next-auth/react`.
- Produces: `requireMunicipalityId(): Promise<string>`. It calls
  `redirect("/login")` without a session and `redirect("/")` without a
  municipality.
- Produces: `getBrowserLocation(timeoutMs = 10000): Promise<LocationOutput>`.
  - Accuracy is rounded to whole meters.
  - Geolocation error code 1 gives `"denied"`, code 2 `"unavailable"` and
    code 3 `"timeout"`.
  - A missing `navigator.geolocation` gives `"unavailable"`.
  - Its own timer resolves `"timeout"`.
- Produces: ChatPanel props

  ```ts
  {
    api: string; initialMessages: UIMessage[]; uploadsEnabled: boolean;
    toolLabels: Record<string, { running: string; done: string }>;
    emptyState?: ReactNode; kickoff?: boolean;
    onData?: (part: { type: string; data: unknown }) => void;
    onTurnFinished?: () => void;
    onClientToolCall?: (toolName: string, input: unknown) => Promise<unknown>;
  }
  ```

  - With `kickoff` and no messages, it sends the kickoff trigger once on mount.
  - `sendAutomaticallyWhen` is complete-with-tool-calls OR
    complete-with-approval-responses.
  - `onToolCall` calls `onClientToolCall` and always `addToolOutput`, with
    `output-error` when it throws.
  - The approval card for `confirmMunicipality` shows "{name}, okres
    {district}" with the buttons "Ano, je to naše obec" (`approved: true`) and
    "Ne, jiná obec" (`approved: false`, reason
    `"The user says it is a different municipality."`). A failed turn shows the
    server's error text with a "Zkusit znovu" button (`regenerate()`).

Behavior:

- **Proxy:** without a session → `/login`; on `/login` or `/register` with a
  session → `/`; no `/onboarding` handling.
- **Layout:** loads the municipality and chronicles only when the user has a
  municipality.
- **`/`:** renders `SetupWorkspace` when `isSetupOpen`; otherwise as today.
- **`SetupWorkspace`:**
  - ChatPanel with `api="/api/setup/chat"`,
    `kickoff={initialMessages.length === 0}`,
    `onClientToolCall` → `getBrowserLocation()`,
    `uploadsEnabled={municipality !== null}`;
  - `municipality-confirmed` → update the card, `await update()`,
    `router.refresh()`;
  - `website-set` → update the card;
  - `chronicle-created` → remember the id; `onTurnFinished` → refresh the
    chronicle list and `router.push("/chronicle/" + id)`.
- **Mobile:** tabs "Rozhovor" / "Obec".
- **Sidebar with `setupMode`:**
  - no "Nová kronika" and no list;
  - the note "Kroniky se tu objeví, jakmile s Dalimilem nastavíte vaši obec.";
  - the menu has only "Odhlásit se".
- **`MunicipalityCard`:**
  - empty state "Dalimil potřebuje vědět, pro kterou obec budete kroniku psát.
    Pomůže mu vaše poloha, nebo mu obec napište.";
  - then name, "okres …, … kraj", web.

- [ ] **Step 1: Write the failing tests**

`browser-location.test.ts` (jsdom, mocked `navigator.geolocation`):

- success maps to `{ lat, lon, accuracy }`;
- error code 1 maps to `{ error: "denied" }`;
- a missing API maps to `{ error: "unavailable" }`;
- a call that never answers resolves `{ error: "timeout" }` after 10 s (fake
  timers).

- [ ] **Step 2: Run them to verify they fail**

Run: `yarn vitest run src/components/workspace/__tests__/browser-location.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement the routing, the components and the deletions**

`grep -rn "onboarding" src` afterwards lists only `complete-onboarding`, its
validator and the `onboardingCompleted` field.

- [ ] **Step 4: Verify**

Run: the command from Step 2, then `yarn test && npx tsc --noEmit && yarn lint`.
Expected: PASS.

In the browser, with no AI key, register a fresh user:

- Login lands on `/` in setup mode with the sidebar note and the empty card.
- The chat shows "AI zatím není nastavená…".
- `/events`, `/admin` and `/chronicle/x` redirect to `/`.
- An invited user still lands in the municipality's chronicles.

Delete the test users afterwards.

- [ ] **Step 5: Commit**

`git commit -m "feat: chat-led setup replaces the onboarding wizard"`

---

### Task 14: Final verification and docs

**Files:**

- Modify: `CLAUDE.md` (setup chat, model roles, attachments)
- Modify: `docs/plans/2026-12-07-chat-onboarding-design.md` (status line)

- [ ] **Step 1: Run the full checks**

Run: `yarn test && npx tsc --noEmit && yarn lint && npx prettier --check $(git diff --name-only --diff-filter=d $(git merge-base HEAD master) -- '*.ts' '*.tsx' '*.md')`
Expected: all pass; lint shows only the 3 pre-existing warnings.

- [ ] **Step 2: Ask Martin to approve one run with real Haiku**

The run needs `ANTHROPIC_API_KEY` in `.env.local`, which Martin provides.
Stop here until he says yes.

- [ ] **Step 3: Real run (Playwright MCP)**

1. Register a fresh user; Dalimil greets.
2. Deny the location; Dalimil asks for the name.
3. Type "Kaliště" and pick the Pelhřimov one; the card appears.
4. Reload; the card is still there. Confirm it.
5. Confirm the suggested website.
6. Year 2025: the app navigates to the chronicle and the conversation history
   is there.
7. Attach a PDF: the tiles finish and Dalimil sums up the file.

Delete the test data afterwards.

- [ ] **Step 4: Commit**

`git commit -m "docs: chat onboarding and attachments"`
