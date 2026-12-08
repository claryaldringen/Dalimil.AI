# Shared Chronicle Core and Claude Code Integration – Implementation Plan (1 of 2)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A user with Claude Code (or another MCP client) works on a Dalimil chronicle on their own subscription, following the chronicle workflow, and the conversation lands in the app's chronicle chat.

**Architecture:** A stateless MCP endpoint (`/api/mcp`, personal access tokens) exposes the chronicle tools on top of a new shared core (materials for a year, municipality template, outline rules, guide and workflow text). A Claude Code plugin in this repo connects to it and pushes the conversation through command hooks to `/api/claude-code/hooks`; other clients push it with the `record_exchange` tool. The chronicle conversation storage becomes append-safe and the app shows pushed messages and protects text from silent overwrites.

**Tech Stack:** Next.js 16 route handlers, `@modelcontextprotocol/sdk` 1.32 (`McpServer` + `WebStandardStreamableHTTPServerTransport`, stateless), Drizzle + Postgres (`yarn db:push`), Vercel AI SDK 6 UI messages, Vitest + Testing Library, POSIX `sh` + `curl` + `sed` for hooks.

**Spec:** `docs/plans/2026-12-08-chronicle-workflow-design.md` (sections "Shared core", "Claude Code: …", "Conversation and text in the app"). Plan 2 (in-app workflow and writer) is written after this one is done.

## Global Constraints

- User-facing text in Czech (formal "vy"), code/comments/commits/docs in English; Czech en dash "–" with spaces, never "—".
- Work on `master`; commit after each task and push (`git push origin master`); never force-push. Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- No paid AI calls and no use of Martin's Claude subscription without his explicit consent; tests use fakes/mocks only.
- No live data: schema changes by `yarn db:push` against the dev DB; no migrations.
- Clean Architecture: `app → application → domain ← infrastructure`; new repositories get a domain interface, an infrastructure impl and a container entry.
- A token is a secret: stored as SHA-256 hash, shown once, never logged (not in `console.*`, not in errors).
- Nothing from a Claude Code session that has not opened a chronicle may leave the user's machine; the check is local in the hook script.
- Hooks rely only on `sh`, `curl`, `sed`; every hook exits 0 (never blocks Claude Code).
- MCP tools of the plugin are named `mcp__plugin_dalimil_dalimil__<tool>` (plugin `dalimil`, server `dalimil`); hook matchers use that form.
- Plugin user config keys: `token` (sensitive, required), `url` (required, no default); hooks read `CLAUDE_PLUGIN_OPTION_TOKEN` / `CLAUDE_PLUGIN_OPTION_URL` (verify the exact casing against code.claude.com/docs/en/plugins/manifest-reference when writing Task 14).
- Version stamp of a chronicle text = `contentVersion(content)` (Task 2), the same function on server and client.
- Liveness of a session binding: 2 hours without a Dalimil tool call (`LINK_TTL_MS = 2 * 60 * 60 * 1000`), and resume ends it.
- Run `npx tsc --noEmit`, `yarn lint`, `yarn test` before each commit; prettier via lint-staged.

## Review Focus

1. A Claude Code coding session with the plugin installed that never opened a chronicle: the hook script makes no network request at all (Task 14 shell test "no marker → no request").
2. An app tab with unsaved edits while Claude Code saved the chronicle: autosave stops with a Czech notice and the user's text is not lost (Task 2 component test "stops autosave on a version conflict").
3. A Claude Code push arriving while an in-app turn streams: the push survives the turn's final save (Task 1 test "keeps messages appended by others during a turn").
4. A token of a user from municipality A asking for a chronicle of municipality B, a revoked token, a malformed header: no data, 401/404 (Task 6 "revoked token resolves to null", Task 10 "foreign chronicle is not found", Task 10 route test "401 without a valid token").
5. `save_section` with a stale version after someone edited the text: refused with "read it again", text unchanged (Task 11 test "refuses a stale version").

---

### Task 1: Append-safe chronicle conversation storage

**Files:**

- Create: `src/application/chat/plan-message-save.ts`, `src/application/chat/__tests__/plan-message-save.test.ts`
- Modify: `src/domain/repositories/chronicle-message-repository.ts`, `src/infrastructure/database/repositories/chronicle-message-repository-impl.ts`, `src/application/use-cases/run-chronicle-chat.ts:98-170`, `src/application/use-cases/run-setup-chat.ts:183-195`, `src/application/use-cases/__tests__/run-chronicle-chat.test.ts`, `src/application/use-cases/__tests__/run-setup-chat.test.ts`

**Interfaces:**

- Produces: `planMessageSave(existing: Array<{ id: string; position: number }>, messages: Array<{ id: string }>, removeIds: string[]): { updates: string[]; inserts: Array<{ id: string; position: number }>; deletes: string[] }`
- Produces: `ChronicleMessageRepository.saveMessages(entryId: string, messages: Array<Pick<ChronicleMessage, "id" | "role" | "message">>, options?: { removeIds?: string[] }): Promise<void>` – replaces `saveConversation` (removed from this repository; `SetupMessageRepository` keeps its own).

- [ ] **Step 1: Write the failing tests** for `planMessageSave`:
  - "updates known ids in place": existing `[{a,0},{b,1}]`, messages `[a,b]` → `updates: [a,b]`, `inserts: []`.
  - "appends new ids after the highest position in the given order": existing `[{a,0},{x,1}]`, messages `[a,c,d]` → inserts `[{c,2},{d,3}]` (x is untouched – it was appended by someone else).
  - "deletes only the ids it is told to": removeIds `[b]` → `deletes: [b]`; ids neither in messages nor in removeIds are never deleted.
    And in `run-chronicle-chat.test.ts` "keeps messages appended by others during a turn": the fake repository gets a message `ext-1` appended between the turn's first save and `onFinish`; after the stream ends the stored ids contain `ext-1` and the assistant reply.
- [ ] **Step 2: Run** `yarn vitest run src/application/chat/__tests__/plan-message-save.test.ts src/application/use-cases/__tests__/run-chronicle-chat.test.ts` – Expected: FAIL (module not found / ext-1 missing).
- [ ] **Step 3: Implement** `planMessageSave` and `saveMessages` (one transaction: read `id, position` of the entry, apply the plan: update `role`+`message` for updates, insert with planned positions, delete `deletes`). In `runChronicleChat` the first save uses `removeIds` = ids of `history` missing from `messages` (a retried user message drops its old answer); `onFinish` saves `finalMessages` with `removeIds` = ids of `messages` missing from `finalMessages`. `runSetupChat` moves the setup conversation with `saveMessages(entryId, all)`. Update the fakes in both test files to implement `saveMessages` with `planMessageSave`.
- [ ] **Step 4: Run** the same command plus `yarn vitest run src/application/use-cases/__tests__/run-setup-chat.test.ts` – Expected: PASS.
- [ ] **Step 5: Commit** `fix: append chronicle messages instead of rewriting the conversation`.

### Task 2: Version stamp and no silent overwrite in the editor

**Files:**

- Create: `src/lib/content-version.ts`, `src/lib/__tests__/content-version.test.ts`, `src/components/workspace/__tests__/chronicle-document.test.tsx`
- Modify: `src/application/validators/chronicle-entry.ts:16-28`, `src/app/api/chronicle/entries/[id]/route.ts` (PATCH), `src/components/workspace/chronicle-document.tsx:66-180`

**Interfaces:**

- Produces: `contentVersion(content: string | null | undefined): string` – synchronous, pure JS (no `crypto.subtle`), stable across server and browser; `null`/`undefined` equal `""`. A 53-bit string hash (cyrb53) rendered in base 36 is enough – it detects change, it is not security.
- Produces: PATCH body field `baseVersion?: string`; on `content` + `baseVersion` mismatch → `409 { error: "Kronika se mezitím změnila.", entry }` and nothing is saved.

- [ ] **Step 1: Write failing tests**: `contentVersion("a") === contentVersion("a")`, `contentVersion("a") !== contentVersion("b")`, `contentVersion(null) === contentVersion("")`. Component tests (mock `fetch`): "sends the version of the last saved text" (PATCH body has `baseVersion: contentVersion(initial)`); "stops autosave on a version conflict" (409 → `role="alert"` with text "Kronika se mezitím změnila jinde, třeba v Claude Code. Vaše úpravy zatím nejsou uložené.", buttons "Načíst novou verzi" and "Zkopírovat moje úpravy", no further PATCH while typing); "reloads the text on focus when nothing is unsaved" (window `focus` → GET returns new content → shown); "keeps unsaved edits on focus" (draft differs → no GET applied).
- [ ] **Step 2: Run** `yarn vitest run src/lib/__tests__/content-version.test.ts src/components/workspace/__tests__/chronicle-document.test.tsx` – Expected: FAIL.
- [ ] **Step 3: Implement.** Validator: add `baseVersion: z.string().max(32).optional()`. Route: compare `contentVersion(existing.content)` before updating. `ChronicleDocument`: `patchEntry` sends `baseVersion` for content saves; a 409 sets a `conflict` state holding the server entry, which pauses autosave and renders the alert; "Načíst novou verzi" applies the server content via `onEntryChange` and clears the conflict; "Zkopírovat moje úpravy" writes the draft to the clipboard (`toast.success("Zkopírováno")`). On window `focus`, when `!editing || draft === lastSaved.current`, GET `/api/chronicle/entries/{id}` and apply a different `content` through `onEntryChange`.
- [ ] **Step 4: Run** the same command – Expected: PASS.
- [ ] **Step 5: Commit** `feat: never overwrite chronicle text changed elsewhere`.

### Task 3: Materials for a year

**Files:**

- Create: `src/application/chronicle/materials.ts`, `src/application/chronicle/__tests__/materials.test.ts`
- Modify: `src/domain/entities/knowledge-item.ts:9-14` (add `"external"` to `KnowledgeSourceType`), `src/infrastructure/database/schema/knowledge-items.ts:39-41` (enum)

**Interfaces:**

- Consumes: `filterItemsForYear` from `src/application/use-cases/chronicle-sources.ts`.
- Produces: `loadYearMaterials(deps: { knowledgeItemRepository: KnowledgeItemRepository }, municipalityId: string, year: number): Promise<KnowledgeItem[]>` – all items of the municipality filtered by `filterItemsForYear`, sorted by date (undated last).
- Produces: `formatMaterialItem(item: KnowledgeItem): string` – one block: `[<id>] <YYYY-MM-DD | bez data> | <type> | <category ?? "bez kategorie"> | <origin>` newline `<title>` newline `<content>`; content longer than `MATERIAL_ITEM_MAX_CHARS = 6000` is cut and ends with `… [zkráceno]`. Origin labels: crawl "web obce", upload "nahraný soubor", api "veřejná data", manual "od uživatele", question "odpověď uživatele", external "Claude Code".
- Produces: `paginateMaterials(items: KnowledgeItem[], page: number, pageChars = MATERIALS_PAGE_CHARS): { text: string; page: number; pages: number; total: number }` with `MATERIALS_PAGE_CHARS = 40_000`; pages are 1-based; an item is never split across pages; `page` beyond the end returns empty `text` and the real `pages`.

- [ ] **Step 1: Write failing tests**: year filter (2025 chronicle keeps 2023–2027 and undated, drops 2022); order by date; format line contains the date, type, origin label; long content cut with `… [zkráceno]`; pagination keeps whole items and counts pages; page 99 → empty text, correct `pages`.
- [ ] **Step 2: Run** `yarn vitest run src/application/chronicle/__tests__/materials.test.ts` – Expected: FAIL.
- [ ] **Step 3: Implement**, add the enum value, run `yarn db:push`.
- [ ] **Step 4: Run** the same command – Expected: PASS.
- [ ] **Step 5: Commit** `feat: materials of a chronicle year for models`.

### Task 4: Template, guide and workflow text

**Files:**

- Create: `src/application/chronicle/template.ts`, `src/application/chronicle/__tests__/template.test.ts`, `src/infrastructure/ai/prompts/chronicle-guide.ts`, `src/infrastructure/ai/prompts/chronicle-workflow.ts`, `src/infrastructure/ai/prompts/__tests__/chronicle-guide.test.ts`
- Modify: `src/infrastructure/ai/prompts/chronicle-draft.ts:11-28` (export `StyleProfile` and `formatStructuredProfile`)

**Interfaces:**

- Consumes: `resolveSections`, `formatStructuredProfile`, `ChronicleSection` from `chronicle-draft.ts`.
- Produces: `templateInputSchema` (zod): `{ chapters: TemplateChapterInput[] (min 4, max 30), style: { tone, person, tense, paragraphStyle, voice, czechFeatures: string (each max 500, optional), formality, detailLevel: int 1–5 optional } }`, `TemplateChapterInput = { name: string (1–120); description: string (max 1000); lengthGuidance?: string; typicalPhrases?: string[] (max 10); children?: TemplateChapterInput[] (one level) }`. The min of 4 chapters matches `MIN_PARSED_SECTIONS` in `resolveSections`.
- Produces: `templateToStyleText(input: TemplateInput): string` – `StyleProfile` JSON with `structure.sectionTree` and `style`; `resolveSections(templateToStyleText(x))` returns chapters with the same names in order.
- Produces: `describeTemplate(styleText: string | null): { isDefault: boolean; chapters: Array<{ name: string; description: string; children: Array<{ name: string; description: string }> }> }`.
- Produces: `buildChronicleGuide(input: { municipalityName: string; year: number; styleText: string | null }): string` – Czech guide: chapters with descriptions (template or defaults), style (`formatStructuredProfile` for JSON profiles, the raw text for a plain-text profile, the default style otherwise: "Formální kronikářský jazyk, minulý čas, třetí osoba, spisovná čeština, české datum (15. března 2025)."), rules (only facts from the materials or from the user; only year `<year>`; never invent names, numbers, dates; leave out what has no materials, no placeholders), format (`#` per chapter, `##` per subchapter, Markdown).
- Produces: `CHRONICLE_WORKFLOW: string` (English, for models) – the design's steps 1–6 for an agent that has the Dalimil tools, including: open the chronicle first; on an empty chronicle call `fetch_public_data` without asking; if `open_chronicle` says the template is default, ask for an older chronicle, derive chapters and style, show them, `save_template` after the user agrees; read all materials (`read_materials`, every page); propose extra chapters for this year and ask about thin chapters one question at a time, saving answers with `save_facts`; `set_chapters` with the agreed outline; write only when asked – fill chapters without text, rewrite a chapter with text only when the user names it or confirms; change text only when asked; save with the version from the last read.
- Produces: `buildMcpInstructions(options: { recordExchange: boolean }): string` – `CHRONICLE_WORKFLOW` + for `recordExchange: true` the rule "after every reply call record_exchange with the user's message and your reply, verbatim".

- [ ] **Step 1: Write failing tests**: schema rejects 3 chapters and accepts 4; `templateToStyleText` round-trips through `resolveSections` (names, order, children); `describeTemplate(null).isDefault === true` and lists "Úvod" first; a plain-text style profile has no chapters → `isDefault: true`; a saved template → `isDefault: false` with its chapters. Guide contains every chapter name, "2025", "nikdy nevymýšlej", and the template's tone; `buildMcpInstructions({recordExchange:true})` contains `record_exchange`, `false` does not.
- [ ] **Step 2: Run** `yarn vitest run src/application/chronicle/__tests__/template.test.ts src/infrastructure/ai/prompts/__tests__/chronicle-guide.test.ts` – Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command – Expected: PASS.
- [ ] **Step 5: Commit** `feat: chronicle template, guide and workflow text`.

### Task 5: Outline rules

**Files:**

- Create: `src/lib/chronicle-outline.ts`, `src/lib/__tests__/chronicle-outline.test.ts`

**Interfaces:**

- Consumes: `listSections`, `getSection` from `src/lib/markdown-sections.ts`.
- Produces: `interface OutlineChapter { heading: string; children?: OutlineChapter[] }`; `applyOutline(markdown: string, outline: OutlineChapter[]): { content: string; keptWithText: string[] }` – result has the outline's chapters in outline order (`#` chapters, `##` children); a chapter already in the text keeps its text (matched by heading, case-insensitive, trimmed); an empty heading not in the outline is removed; a chapter **with text** not in the outline is kept (after the outline chapters) and its heading is returned in `keptWithText`; text before the first heading is kept at the top.

- [ ] **Step 1: Write failing tests**: empty text + outline → headings only; existing "# Úvod" text survives and moves to outline position; empty "# Různé" not in outline disappears; "# Povodeň" with text not in outline stays and is reported; subchapters rendered as `##`; idempotent (`applyOutline(applyOutline(x,o).content,o)` equal).
- [ ] **Step 2: Run** `yarn vitest run src/lib/__tests__/chronicle-outline.test.ts` – Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** – Expected: PASS.
- [ ] **Step 5: Commit** `feat: write an agreed chapter outline into the chronicle`.

### Task 6: Personal access tokens

**Files:**

- Create: `src/domain/entities/api-token.ts`, `src/domain/repositories/api-token-repository.ts`, `src/infrastructure/database/schema/api-tokens.ts`, `src/infrastructure/database/repositories/api-token-repository-impl.ts`, `src/application/use-cases/api-tokens.ts`, `src/application/use-cases/__tests__/api-tokens.test.ts`, `src/app/api/_lib/bearer.ts`, `src/app/api/tokens/route.ts`, `src/app/api/tokens/[id]/route.ts`
- Modify: `src/domain/entities/index.ts`, `src/domain/repositories/index.ts`, `src/infrastructure/database/schema/index.ts`, `src/container/index.ts`

**Interfaces:**

- Produces: `ApiToken { id; userId; name; tokenHash; prefix; createdAt; lastUsedAt: Date | null; revokedAt: Date | null }`; `ApiTokenRepository { create(data: Omit<ApiToken,"id"|"createdAt"|"lastUsedAt"|"revokedAt">): Promise<ApiToken>; findByHash(hash: string): Promise<ApiToken | null>; listByUser(userId: string): Promise<ApiToken[]>; revoke(id: string, userId: string): Promise<boolean>; touch(id: string): Promise<void> }`; container key `apiTokenRepository`.
- Produces (use cases): `createApiToken(deps, { userId, name }): Promise<{ token: string; record: ApiToken }>` (token `dlm_` + base64url of 32 random bytes; `prefix` = first 12 chars; hash = SHA-256 hex via `node:crypto`); `listApiTokens(deps, userId)`; `revokeApiToken(deps, userId, id): Promise<boolean>`; `resolveApiToken(deps, token: string): Promise<{ tokenId: string; userId: string; municipalityId: string | null } | null>` (unknown, revoked or non-`dlm_` → null; touches `lastUsedAt` at most once a minute; reads the user from `userRepository`).
- Produces: `authenticateBearer(request: Request): Promise<{ tokenId: string; userId: string; municipalityId: string | null } | null>` in `src/app/api/_lib/bearer.ts` (reads `Authorization: Bearer …`).
- Routes (session auth like `src/app/api/chronicle/entries/[id]/route.ts`): `GET /api/tokens` → `{ tokens: [{ id, name, prefix, createdAt, lastUsedAt }] }` (never the hash); `POST /api/tokens { name }` (1–60 chars) → `{ token, id }`; `DELETE /api/tokens/{id}` → 204 or 404.

- [ ] **Step 1: Write failing tests** (fake repositories): "creates a token that resolves to its user"; "stores only the hash" (record.tokenHash ≠ token, equals sha256(token)); "revoked token resolves to null"; "unknown and malformed tokens resolve to null"; "another user cannot revoke the token".
- [ ] **Step 2: Run** `yarn vitest run src/application/use-cases/__tests__/api-tokens.test.ts` – Expected: FAIL.
- [ ] **Step 3: Implement** everything listed, run `yarn db:push`.
- [ ] **Step 4: Run** – Expected: PASS; `npx tsc --noEmit` clean.
- [ ] **Step 5: Commit** `feat: personal access tokens`.

### Task 7: Token page "Claude Code a další nástroje"

**Files:**

- Create: `src/app/(dashboard)/connect/page.tsx`, `src/app/(dashboard)/connect/layout.tsx` (calls `requireMunicipalityId()`), `src/components/connect/connect-tools.tsx`, `src/components/connect/__tests__/connect-tools.test.tsx`
- Modify: `src/components/workspace/app-sidebar.tsx:200-220` (menu item "Claude Code a další nástroje" → `/connect`)

**Interfaces:**

- Consumes: the `/api/tokens` routes (Task 6).
- Produces: `ConnectTools({ appUrl }: { appUrl: string })` – `appUrl` from the page (request origin via `headers()`).

Copy (Czech, fixed): heading "Claude Code a další nástroje"; intro "Na kronice můžete pracovat i z Claude Code nebo jiného nástroje s MCP. Práci pak platíte ze svého předplatného a rozhovor se ukládá sem do kroniky."; button "Vytvořit token"; after creation "Token se zobrazí jen teď. Uložte si ho." with a copy button; section "Claude Code (macOS, Linux)" with the commands `claude plugin marketplace add claryaldringen/Dalimil.AI` and `claude plugin install dalimil@dalimil` and the note "Plugin se zeptá na token a adresu aplikace: <appUrl>"; section "Jiné nástroje a Windows" with `claude mcp add --transport http dalimil <appUrl>/api/mcp --header "Authorization: Bearer <token>"` and "Adresa MCP: <appUrl>/api/mcp, hlavička Authorization: Bearer <token>"; list of tokens with name, created, last use ("ještě nepoužit") and "Zrušit".

- [ ] **Step 1: Write failing tests** (mock fetch): creating shows the token once and the commands with it; reload of the list does not show the token; "Zrušit" calls DELETE and removes the row.
- [ ] **Step 2: Run** `yarn vitest run src/components/connect/__tests__/connect-tools.test.tsx` – Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** – Expected: PASS.
- [ ] **Step 5: Commit** `feat: token page for Claude Code and other tools`.

### Task 8: External conversation core

**Files:**

- Create: `src/domain/entities/external-link.ts`, `src/domain/repositories/external-link-repository.ts`, `src/infrastructure/database/schema/external-links.ts`, `src/infrastructure/database/repositories/external-link-repository-impl.ts`, `src/application/chat/external-conversation.ts`, `src/application/chat/__tests__/external-conversation.test.ts`
- Modify: `src/lib/chronicle-chat.ts` (types), `src/domain/*/index.ts`, `src/infrastructure/database/schema/index.ts`, `src/container/index.ts`

**Interfaces:**

- Produces (types in `src/lib/chronicle-chat.ts`): `type ExternalSource = "claude-code" | "mcp"`; `interface ChronicleMessageMetadata { source?: ExternalSource }`; `ChronicleUIMessage = UIMessage<ChronicleMessageMetadata, { chronicle: ChronicleEvent; actions: { notes: string[] } } & ChatDataParts>`.
- Produces: `ExternalLink { id; tokenId; entryId; sessionId: string | null; cursorMessageId: string | null; lastActivityAt: Date; createdAt: Date }`; `ExternalLinkRepository { bindSession(tokenId, entryId, sessionId): Promise<ExternalLink>` (one link per token+session; rebinding moves it) `; findBySession(tokenId, sessionId): Promise<ExternalLink | null>; findGeneric(tokenId, entryId): Promise<ExternalLink | null>; upsertGeneric(tokenId, entryId): Promise<ExternalLink>; setCursor(id, messageId): Promise<void>; touchEntry(tokenId, entryId): Promise<void>; deleteSession(tokenId, sessionId): Promise<void> }`; container key `externalLinkRepository`; `LINK_TTL_MS` exported from `external-conversation.ts`; `isLinkLive(link, now = new Date()): boolean`.
- Produces (all in `external-conversation.ts`, storage through `saveMessages`):
  - `appendExternalUserText(container, { entryId, text, source }): Promise<string>` – new user message with `metadata.source`, returns its id.
  - `appendActionNote(container, { entryId, note, source }): Promise<void>` – if the last message is an assistant message of the same source whose last part is `data-actions`, append the note to it; else a new assistant message `{ parts: [{ type: "data-actions", data: { notes: [note] } }] }`.
  - `appendExternalReply(container, { entryId, text, source }): Promise<string>` – if the last message is an assistant message of the same source without a text part, add the text part to it; else a new assistant message; returns the id.
  - `unseenAppMessages(container, { entryId, afterMessageId }): Promise<{ text: string | null; lastMessageId: string | null }>` – messages after `afterMessageId` that have no `metadata.source` (written in the app), as `conversationAsText`; `text: null` when none.
  - `conversationAsText(messages: ChronicleUIMessage[], maxChars = 60_000): string` – oldest first, lines `Uživatel: …`, `Uživatel (Claude Code): …`, `Dalimil: …`, `Claude Code: …`, `[akce: note; note]`; hidden trigger messages skipped, attachments as `[příloha: <fileName>]`, tool parts as `[nástroj: <label>]` using `CHAT_TOOL_LABELS[name].done`; over `maxChars` the oldest lines are dropped and the text starts with `[Starší část rozhovoru vynechána.]`.

- [ ] **Step 1: Write failing tests** (fake repositories): user text stored with source; two notes in a row merge into one message; a reply after notes joins that message; a reply with no notes is a new message; `unseenAppMessages` returns only app messages after the cursor; `conversationAsText` labels and trimming note; `isLinkLive` false after 2 h.
- [ ] **Step 2: Run** `yarn vitest run src/application/chat/__tests__/external-conversation.test.ts` – Expected: FAIL.
- [ ] **Step 3: Implement**, run `yarn db:push`.
- [ ] **Step 4: Run** – Expected: PASS.
- [ ] **Step 5: Commit** `feat: store conversation pushed from external tools`.

### Task 9: Pushed messages in the app

**Files:**

- Modify: `src/components/workspace/chat-panel.tsx` (MessageView ~250-320, `ChatPanelProps`), `src/components/workspace/chronicle-workspace.tsx`, `src/app/api/chronicle/entries/[id]/chat/route.ts` (add GET), `src/application/chat/to-model-messages.ts:93-115`
- Test: `src/components/workspace/__tests__/chat-panel-external.test.tsx`, `src/application/chat/__tests__/to-model-messages.test.ts`

**Interfaces:**

- Consumes: types from Task 8.
- Produces: `ChatPanelProps.reloadMessages?: () => Promise<UIMessage[] | null>` – called on window `focus` when the chat status is `ready`; if the returned list differs in length or last id, `setMessages(returned)`.
- Produces: `GET /api/chronicle/entries/{id}/chat` → `{ messages }` (session auth, own municipality) via `loadChronicleConversation`.

- [ ] **Step 1: Write failing tests**: a user message with `metadata.source: "claude-code"` shows the caption "z Claude Code"; an assistant message with that source shows the header "Claude Code" and its `data-actions` notes as "✓ <note>" lines; focus triggers `reloadMessages` and shows a new message; `toModelMessages` turns a `data-actions` part into the text `(Claude Code: Zapsáno: Úvod; Staženo: počasí)`.
- [ ] **Step 2: Run** `yarn vitest run src/components/workspace/__tests__/chat-panel-external.test.tsx src/application/chat/__tests__/to-model-messages.test.ts` – Expected: FAIL.
- [ ] **Step 3: Implement**; `ChronicleWorkspace` passes `reloadMessages` fetching the new GET.
- [ ] **Step 4: Run** – Expected: PASS.
- [ ] **Step 5: Commit** `feat: show the Claude Code part of the conversation`.

### Task 10: MCP endpoint with reading tools

**Files:**

- Create: `src/application/mcp/mcp-context.ts`, `src/application/mcp/chronicle-access.ts`, `src/application/mcp/reading-tools.ts`, `src/application/mcp/__tests__/reading-tools.test.ts`, `src/app/api/mcp/route.ts`, `src/app/api/mcp/__tests__/route.test.ts`
- Modify: `package.json` (`@modelcontextprotocol/sdk@^1.32.2`), `src/application/use-cases/run-chronicle-chat.ts` (move `ensurePreparation` to `src/application/chronicle/preparation.ts` and import it)

**Interfaces:**

- Produces: `McpContext { container: Container; tokenId: string; userId: string; municipalityId: string; client: "claude-code-plugin" | "generic" }`; `McpToolDef { name: string; description: string; inputSchema: z.ZodRawShape; handler: (args: any) => Promise<unknown> }`.
- Produces: `loadOwnChronicle(ctx: McpContext, chronicleId: string): Promise<ChronicleEntry>` – throws `NotFoundError` unless the entry belongs to `ctx.municipalityId`.
- Produces: `readingTools(ctx: McpContext): McpToolDef[]` with:
  - `list_chronicles {}` → `[{ chronicleId, year, title, status, characters }]`.
  - `create_chronicle { year: int 1900..current+1 }` → via `createChronicle` (`src/application/use-cases/create-chronicle.ts`) → `{ chronicleId, year, title }`.
  - `open_chronicle { chronicleId }` → `{ chronicleId, year, title, version, outline: string[], content, template: describeTemplate(...), guide: buildChronicleGuide(...), conversation: conversationAsText(...) }`; side effects: for `generic` clients `upsertGeneric` + cursor to the last message; `touchEntry`.
  - `read_materials { chronicleId, page?: int ≥1 = 1 }` → `paginateMaterials(...)` + on page 1 `uploads: [{ uploadId, fileName, note }]` of the municipality (processed uploads; note = `processingNote`/first 200 chars of the extracted text).
  - `read_chronicle { chronicleId, heading? }` → like the in-app `readChronicle` plus `version`.
  - `read_upload { uploadId, query? }` → `createReadUploadTool(container, () => municipalityId)` executed directly.
- Route `src/app/api/mcp/route.ts` (`POST`, `GET`, `DELETE`, `maxDuration = 3600`): `authenticateBearer` → 401 `{ error: "Neplatný token." }` (with `WWW-Authenticate: Bearer`); user without municipality → tools still list, every call returns the error "Nejdřív v aplikaci dokončete nastavení obce."; per request a new `McpServer({ name: "dalimil", version: "1.0.0" }, { instructions: buildMcpInstructions({ recordExchange: client === "generic" }) })`, every `McpToolDef` registered with `registerTool(name, { description, inputSchema }, …)` returning `{ content: [{ type: "text", text: JSON.stringify(result) }] }` and errors as `{ isError: true, content: [{ type: "text", text: <Czech message> }] }`; transport `new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })`, `await server.connect(transport)`, `return transport.handleRequest(request)`. `client` = `"claude-code-plugin"` when header `X-Dalimil-Client: claude-code-plugin`.

- [ ] **Step 1: Write failing tests**: handlers with a fake container – "foreign chronicle is not found" (entry of another municipality → error), `open_chronicle` returns version = `contentVersion(content)`, guide, template and the conversation text; `read_materials` paging; `create_chronicle` creates for the token's municipality. Route test (mock `getContainer`, fake token repo): "401 without a valid token"; JSON-RPC `initialize` then `tools/list` with a valid token lists `open_chronicle` and, for a request without the plugin header, `record_exchange` (registered in Task 12 – until then assert only the reading tools).
- [ ] **Step 2: Run** `yarn vitest run src/application/mcp src/app/api/mcp` – Expected: FAIL.
- [ ] **Step 3: Implement**, `yarn add @modelcontextprotocol/sdk@^1.32.2`.
- [ ] **Step 4: Run** – Expected: PASS.
- [ ] **Step 5: Commit** `feat: MCP endpoint with chronicle reading tools`.

### Task 11: MCP writing tools and action notes

**Files:**

- Create: `src/application/mcp/writing-tools.ts`, `src/application/mcp/__tests__/writing-tools.test.ts`
- Modify: `src/app/api/mcp/route.ts` (register), `src/application/chat/chronicle-chat-tools.ts` (extract the `sourcesDeps` and `legacyToolContext` builders into `src/application/chronicle/tool-deps.ts`, reuse in both)

**Interfaces:**

- Consumes: `applyOutline` (Task 5), `templateInputSchema`/`templateToStyleText` (Task 4), `contentVersion` (Task 2), `appendActionNote` (Task 8), `replaceSection` (`src/lib/markdown-sections.ts`), `ensurePreparation`, `createSaveKnowledgeItemsTool`, `createExtractFromUrlTool`, `findMissingPublicSources`, `fetchPublicSources`, `PUBLIC_SOURCE_LABELS`.
- Produces: `writingTools(ctx: McpContext): McpToolDef[]`; every successful call ends with `appendActionNote(source: ctx.client === "generic" ? "mcp" : "claude-code")` and `touchEntry`:
  - `save_section { chronicleId, version, heading, content }` – `content` is Markdown starting with the chapter heading; replaces the chapter (or appends it when missing); stale version → `{ ok: false, error: "Kronika se mezitím změnila. Načtěte ji znovu (read_chronicle) a změnu udělejte znovu." }` and no write. Note "Zapsáno: <heading>".
  - `save_chronicle { chronicleId, version, content }` – whole text, same check. Note "Uložena celá kronika".
  - `set_chapters { chronicleId, version, outline: OutlineChapter[] }` – `applyOutline`; returns `keptWithText`. Note "Osnova kapitol upravena".
  - `save_template { template: TemplateInput, replaceExisting: boolean }` – municipality with a non-empty `chronicleStyleText` (any earlier template or style) and `replaceExisting: false` → `{ ok: false, error: "Obec už vzor má. Zeptejte se uživatele, jestli ho nahradit, a pak pošlete replaceExisting: true." }`. Note on the chronicle passed as optional `chronicleId`: "Uložen vzor kroniky".
  - `save_facts { chronicleId, items }` – the in-app tool executed directly (same schema). Note "Uloženo údajů: <n>".
  - `extract_from_url { chronicleId, url }` – the in-app tool. Note "Přečtena stránka: <url>".
  - `fetch_public_data { chronicleId, sources? }` – same flow as the in-app `fetchPublicData` without progress events. Note "Staženo: <labels joined by ', '>".
  - `add_document { chronicleId, title (1–200), text (1–50 000), date?: YYYY-MM-DD, category?: same enum as save_facts }` – one knowledge item, `type: "document_excerpt"`, `sourceType: "external"`, defaults as `save-knowledge-items-tool.ts` (confidence 0.8, relevance 0.8, verified false, createdBy userId). Note "Přidán podklad: <title>".

- [ ] **Step 1: Write failing tests**: "refuses a stale version" (text unchanged, no note); `save_section` replaces only that chapter and adds the note; `set_chapters` keeps a written chapter; `save_template` refuses to replace without `replaceExisting` and saves a template that `resolveSections` reads; `add_document` stores `sourceType: "external"`; `fetch_public_data` with mocked fetchers notes the labels.
- [ ] **Step 2: Run** `yarn vitest run src/application/mcp/__tests__/writing-tools.test.ts` – Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `yarn vitest run src/application/mcp src/application/chat` – Expected: PASS.
- [ ] **Step 5: Commit** `feat: MCP tools that write the chronicle and its materials`.

### Task 12: Conversation tools for MCP

**Files:**

- Create: `src/application/mcp/conversation-tools.ts`, `src/application/mcp/__tests__/conversation-tools.test.ts`
- Modify: `src/app/api/mcp/route.ts`

**Interfaces:**

- Produces: `conversationTools(ctx: McpContext): McpToolDef[]`:
  - `close_chronicle { chronicleId }` → `{ ok: true }` (the plugin hook does the unbinding; for `generic` clients deletes nothing – the cursor stays).
  - `record_exchange { chronicleId, userMessage (1–10 000), reply (1–50 000) }` – only when `ctx.client === "generic"`: `appendExternalUserText` + `appendExternalReply` (source `mcp`), then `unseenAppMessages` after the generic link's cursor (taken before appending), cursor → the reply id; returns `{ ok: true, newAppMessages: text | null }`.

- [ ] **Step 1: Write failing tests**: plugin context has no `record_exchange`; generic context stores both messages and returns app messages written since `open_chronicle`; a second call returns `null` for them.
- [ ] **Step 2: Run** `yarn vitest run src/application/mcp/__tests__/conversation-tools.test.ts src/app/api/mcp` – Expected: FAIL.
- [ ] **Step 3: Implement**; the route test now asserts `record_exchange` appears only without the plugin header.
- [ ] **Step 4: Run** – Expected: PASS.
- [ ] **Step 5: Commit** `feat: record the conversation from MCP clients without the plugin`.

### Task 13: Hook endpoint

**Files:**

- Create: `src/application/use-cases/handle-claude-code-hook.ts`, `src/application/use-cases/__tests__/handle-claude-code-hook.test.ts`, `src/app/api/claude-code/hooks/route.ts`

**Interfaces:**

- Consumes: Task 6 auth, Task 8 functions.
- Produces: `handleClaudeCodeHook(container, auth: { tokenId: string; municipalityId: string }, input: HookInput): Promise<HookOutput>` with `HookInput` = parsed JSON with `hook_event_name`, `session_id`, and per event `tool_name`, `tool_input`, `prompt`, `last_assistant_message`; `HookOutput = Record<string, unknown>` (`{}` when nothing to say).
  - `PostToolUse`, `tool_name` ends with `__open_chronicle`: `loadOwnChronicle` check, `bindSession(tokenId, chronicleId, session_id)`, cursor → last message → `{}`.
  - `PostToolUse` ends with `__close_chronicle`: `deleteSession` → `{}`.
  - `UserPromptSubmit`: live link for the session (else `{}` and nothing stored) → unseen app messages after the cursor, then `appendExternalUserText` (source `claude-code`), cursor → the new message → with unseen messages `{ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: "Mezitím v aplikaci Dalimil:\n" + text } }`, else `{}`.
  - `Stop`: live link → `appendExternalReply(last_assistant_message)` (skip empty), cursor → reply → `{}`.
  - Anything else → `{}`.
- Route: `POST` only; `authenticateBearer` → 401; body over 200 kB → 413; invalid JSON → 400; `NotFoundError` → 404; always JSON.

- [ ] **Step 1: Write failing tests**: unbound session prompt stores nothing; bind then prompt stores the prompt with source `claude-code`; app message written after bind comes back in `additionalContext` once; Stop stores the reply; link older than 2 h is ignored; open of a foreign chronicle → NotFoundError; close removes the binding.
- [ ] **Step 2: Run** `yarn vitest run src/application/use-cases/__tests__/handle-claude-code-hook.test.ts` – Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** – Expected: PASS.
- [ ] **Step 5: Commit** `feat: hook endpoint that receives the Claude Code conversation`.

### Task 14: Claude Code plugin

**Files:**

- Create: `.claude-plugin/marketplace.json`, `claude-code-plugin/.claude-plugin/plugin.json`, `claude-code-plugin/.mcp.json`, `claude-code-plugin/hooks/hooks.json`, `claude-code-plugin/scripts/hook.sh`, `claude-code-plugin/skills/dalimil/SKILL.md`, `src/__tests__/plugin-hook.test.ts`

**Interfaces:**

- Consumes: `/api/mcp` (Task 10–12), `/api/claude-code/hooks` (Task 13).
- Marketplace `dalimil` with plugin `dalimil` at `./claude-code-plugin`. `plugin.json`: `name: "dalimil"`, version `0.1.0`, `userConfig: { token: { type: "string", title: "Token z Dalimila", sensitive: true, required: true, description: "Vytvoříte ho v aplikaci: menu → Claude Code a další nástroje" }, url: { type: "string", title: "Adresa aplikace Dalimil", required: true, description: "Například http://localhost:3007" } }`.
- `.mcp.json`: server `dalimil`, `type: "http"`, `url: "${user_config.url}/api/mcp"`, headers `Authorization: "Bearer ${user_config.token}"`, `X-Dalimil-Client: "claude-code-plugin"`.
- `hooks.json`: `UserPromptSubmit` → `sh "${CLAUDE_PLUGIN_ROOT}/scripts/hook.sh" prompt`; `Stop` → `… stop`; `PostToolUse` matcher `mcp__plugin_dalimil_dalimil__open_chronicle` → `… open`; matcher `mcp__plugin_dalimil_dalimil__close_chronicle` → `… close`; matcher `mcp__plugin_dalimil_dalimil__.*` → `… touch`; `SessionStart` matcher `resume` → `… resume`. Timeouts: prompt 20 s, others 10 s.
- `hook.sh <mode>`: reads stdin once; `sid` via `sed -n 's/.*"session_id" *: *"\([^"]*\)".*/\1/p'`; state dir `${CLAUDE_PLUGIN_DATA:-$HOME/.claude/plugins/data/dalimil}/sessions`; marker `<sid>.live` (mtime = last activity), saved prompt `<sid>.prompt.json`. Modes: `prompt` – always write stdin to `<sid>.prompt.json`; if the marker exists and is younger than 120 min (`find "$m" -mmin -120`), POST stdin and print the response; `stop` – live marker → POST stdin, print nothing; `open` – create/refresh marker, POST stdin (bind), then POST `<sid>.prompt.json` if present, print nothing; `close` – remove marker, POST stdin; `touch` – refresh an existing marker only; `resume` – remove the marker. POST = `curl -sS -m <timeout> -X POST -H "Authorization: Bearer $CLAUDE_PLUGIN_OPTION_TOKEN" -H "Content-Type: application/json" --data-binary @- "$CLAUDE_PLUGIN_OPTION_URL/api/claude-code/hooks"`. Missing token/url or curl failure → silent. Always `exit 0`.
- `SKILL.md` (description triggers on chronicle / kronika / Dalimil work): open the chronicle first and follow the instructions of the Dalimil MCP server; read older chronicles and other local files yourself and save what matters with `add_document`; ask before changing text; call `close_chronicle` when the user moves to another topic; open the chronicle again when they come back.

- [ ] **Step 1: Write failing tests** (`src/__tests__/plugin-hook.test.ts`: run `sh claude-code-plugin/scripts/hook.sh <mode>` with a temp `CLAUDE_PLUGIN_DATA`, a stub `curl` first on `PATH` that appends its args and stdin to a log and prints `{"ok":1}`): "no marker → no request" for `prompt` and `stop`; `open` creates the marker and sends two requests (bind + saved prompt) with the bearer header; after `open`, `prompt` sends one request and prints the stub's JSON; `resume` removes the marker; an expired marker (mtime set 3 h back with `touch -t`) → no request; missing token → no request, exit 0. Also validate JSON files parse and `hooks.json` matchers start with `mcp__plugin_dalimil_dalimil__`.
- [ ] **Step 2: Run** `yarn vitest run src/__tests__/plugin-hook.test.ts` – Expected: FAIL.
- [ ] **Step 3: Implement**; if available, run `claude plugin validate ./claude-code-plugin` (no network, no model calls).
- [ ] **Step 4: Run** – Expected: PASS.
- [ ] **Step 5: Commit** `feat: Claude Code plugin for Dalimil`.

### Task 15: Documentation and full verification

**Files:**

- Modify: `CLAUDE.md` (Konvence: MCP endpoint, tokens, plugin, hook endpoint, append-only chronicle messages, version stamp), `docs/plans/2026-12-08-chronicle-workflow-design.md` (Status line: Plan 1 implemented)

- [ ] **Step 1:** Update the docs.
- [ ] **Step 2: Run** `npx tsc --noEmit && yarn lint && yarn test` – Expected: all green.
- [ ] **Step 3:** Browser check without AI: create a token on `/connect`, see the commands, revoke it; with a seeded pushed conversation (insert messages with `metadata.source: "claude-code"` via `psql`) the chronicle chat shows the labels and notes; delete the seed afterwards.
- [ ] **Step 4:** MCP smoke test without a model: `curl` JSON-RPC `initialize` + `tools/list` + `tools/call list_chronicles` against `localhost:3007/api/mcp` with a fresh token; revoke the token.
- [ ] **Step 5: Commit** `docs: Claude Code integration` and push.
- [ ] **Step 6 (needs Martin's consent – uses his subscription):** install the plugin from the local path in Martin's Claude Code, open a chronicle, write one section, check the conversation in the app.
