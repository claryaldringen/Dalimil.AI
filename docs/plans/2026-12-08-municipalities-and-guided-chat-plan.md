# Municipalities as Projects and a Guided Dalimil – Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One account with several municipalities in a ChatGPT-like layout. "Nová kronika" is a conversation in which Dalimil settles the municipality and the year, gathers sources while showing what he reads, and narrates every step.

**Architecture:** A `municipality_members` table replaces `users.municipality_id`. Every route and tool takes the municipality from the resource (chronicle, URL or upload) and checks membership through one application helper. The setup chat becomes the new-chronicle conversation on `/new`, with a choice card and a draft that remembers the chosen municipality. The chronicle chat gains a `chronicle-created` kickoff, narration rules, an activity trail (`data-activity` while a tool runs, `activity` in its output afterwards) and a `readWebsite` tool. A municipality page (`/municipalities/[id]`) replaces `/municipality`, `/events` and `/admin`.

**Tech Stack:** Next.js 16 App Router, React 19, AI SDK 6 (`ai`), zod 4, Drizzle + Postgres 17, Auth.js v5 (JWT), Vitest + Testing Library, yarn 4.

**Spec:** `docs/plans/2026-12-08-municipalities-and-guided-chat-design.md`

## Global Constraints

- Clean Architecture: `domain/` imports nothing; `application/` imports only `domain/`; `infrastructure/` implements `domain/`; `app/` composes via `getContainer()`.
- User-facing text: Czech, formal "vy", en dash "–" with spaces, never "—".
- Code, comments, commits and docs: English.
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Commit to master and push; never force-push.
- Every model call goes through `registry.languageModel(id)`, so `SIMULATE_MODELS=1` keeps working. No paid AI calls.
- DB changes run only on the local dev DB, through SQL files in `docs/sql/` applied with `yarn tsx src/scripts/apply-sql.ts <file>`. No `drizzle-kit push`: it churns on long constraint names.
- A non-member gets 404, as foreign chronicles do today: `NotFoundError` in application code, `notFound()` or a 404 JSON in `app/`.
- No modal dialogs for workflows. Edits happen inline in the main panel.
- Tokens stay per user. MCP keeps working with existing tokens.
- Verification after every task:
  - `yarn test` passes;
  - `npx tsc --noEmit` is clean;
  - `yarn lint` has 0 errors.

## Review Focus

1. **A signed-in user with no municipality** (new account, or after leaving the last one):
   - opening `/` lands on `/new`;
   - `/connect` works;
   - MCP tools answer "Nejdřív v aplikaci založte kroniku.";
   - nothing throws.
     Pinned in Task 4 (`/`, MCP) and Task 5 (sidebar empty state).
2. **A member removed while a page is open:** the next request for that chronicle or municipality is 404, and the client shows the existing error, not a crash. Pinned in Task 2 (chronicle chat route) and Task 13 (members route).
3. **A new-chronicle draft pointing at a municipality the user is no longer a member of:** the draft drops the municipality and Dalimil asks again. Pinned in Task 7.
4. **Deleting a municipality whose rows hang on foreign keys without cascade:**
   - `chronicle_entries` and their messages, join tables and `external_links`;
   - `knowledge_items`, `uploads`, `crawl_jobs`, `crawled_pages`;
   - `source_events`, `ai_generations`, `municipality_sources`, `invites`.
     Leaving as the last member must delete everything or nothing. Pinned in Task 11.
5. **A choice card the user does not click.** The user types an answer instead, or reloads. The conversation goes on: the abandoned card renders as unanswered and the model gets the typed text. Pinned in Task 6.

---

### Task 1: Membership table, repository and access helpers

**Files:**

- Create:
  - `src/infrastructure/database/schema/municipality-members.ts`
  - `src/domain/repositories/municipality-member-repository.ts`
  - `src/infrastructure/database/repositories/municipality-member-repository-impl.ts`
  - `src/application/access/require-member.ts`
  - `src/scripts/apply-sql.ts`
  - `docs/sql/2026-12-08-municipality-members.sql`
- Modify:
  - `src/infrastructure/database/schema/index.ts`
  - `src/domain/repositories/index.ts`
  - `src/domain/repositories/municipality-repository.ts` and its impl: add `findByIds`
  - `src/infrastructure/database/repositories/user-repository-impl.ts`: `findByMunicipality` through the join
  - `src/container/*.ts`: register the repository
- Test:
  - `src/infrastructure/database/repositories/__tests__/municipality-member-repository-impl.test.ts`
  - `src/infrastructure/database/repositories/__tests__/user-repository-impl.test.ts`
  - `src/application/access/__tests__/require-member.test.ts`

**Interfaces:**

- Produces:
  - `municipalityMembers` table `municipality_members`:
    - `user_id` → users, cascade;
    - `municipality_id` → municipalities, cascade;
    - `created_at`;
    - PK `(user_id, municipality_id)`;
    - index `municipality_members_municipality_idx`.
  - `MunicipalityMemberRepository`:
    ```ts
    add(userId: string, municipalityId: string): Promise<void> // idempotent
    remove(userId: string, municipalityId: string): Promise<void>
    isMember(userId: string, municipalityId: string): Promise<boolean>
    findMunicipalityIds(userId: string): Promise<string[]>
    countMembers(municipalityId: string): Promise<number>
    ```
  - Container key: `municipalityMemberRepository`.
  - `MunicipalityRepository.findByIds(ids: string[]): Promise<Municipality[]>`.
  - In `require-member.ts`:

    ```ts
    requireMember(
      deps: { municipalityMemberRepository: Pick<MunicipalityMemberRepository, "isMember"> },
      userId: string,
      municipalityId: string,
    ): Promise<void> // throws NotFoundError("Municipality", id)

    requireChronicleAccess(
      deps: { chronicleEntryRepository; municipalityMemberRepository },
      userId: string,
      entryId: string,
    ): Promise<ChronicleEntry> // throws NotFoundError("Chronicle", id)
    ```

- [ ] **Step 1: Write the failing tests**
  - **`require-member.test.ts`:**
    - "lets a member through";
    - "refuses a non-member with not found" (`rejects.toBeInstanceOf(NotFoundError)`);
    - "returns the chronicle of a member's municipality";
    - "refuses a chronicle of another municipality";
    - "refuses a chronicle that does not exist".
  - **Repository tests**, with the `fakeDb` pattern from `chronicle-message-repository-impl.test.ts`:
    - "adds a member without failing on a second add" – the SQL contains `on conflict do nothing`;
    - "finds the members of a municipality through the membership table" – the SQL of `findByMunicipality` contains `municipality_members`.

- [ ] **Step 2: Run them to see them fail**
      Run: `yarn vitest run src/application/access src/infrastructure/database/repositories/__tests__/municipality-member-repository-impl.test.ts src/infrastructure/database/repositories/__tests__/user-repository-impl.test.ts`
      Expected: FAIL – modules missing, and the user query has no join.

- [ ] **Step 3: Implement**
  - The schema and the repository.
  - `findByIds` with `inArray`; an empty list returns `[]` without a query.
  - `UserRepositoryImpl.findByMunicipality`: inner join on `municipality_members`, ordered by `municipality_members.created_at`, so "first user" fallbacks get the earliest member.
  - The two helpers.

- [ ] **Step 4: Write the SQL and the runner**
  - `docs/sql/2026-12-08-municipality-members.sql`, in one transaction:
    1. `create table if not exists municipality_members (…)` matching the schema;
    2. the index;
    3. `insert into municipality_members (user_id, municipality_id, created_at) select id, municipality_id, created_at from users where municipality_id is not null on conflict do nothing`.
  - `src/scripts/apply-sql.ts`:
    - loads `.env.local` like `check-db.ts`;
    - runs the file's text with `pg`;
    - prints `applied <file>`.

- [ ] **Step 5: Run the tests and apply the SQL**
      Run: the vitest command from Step 2, then `yarn tsx src/scripts/apply-sql.ts docs/sql/2026-12-08-municipality-members.sql`.
      Expected: PASS, then `applied docs/sql/2026-12-08-municipality-members.sql`.

- [ ] **Step 6: Commit** – `feat: municipality memberships and the access check`

---

### Task 2: Chronicle and upload routes check membership

The `users.municipality_id` column still exists in this task. Everything here stops reading it for chronicle work.

**Files:**

- Modify:
  - `src/app/api/chronicle/entries/route.ts`
  - `src/app/api/chronicle/entries/[id]/route.ts`
  - `src/app/api/chronicle/entries/[id]/chat/route.ts`
  - `src/app/api/chronicle/entries/[id]/export/route.ts`
  - `src/app/api/chronicle/entries/[id]/generation/route.ts`
  - `src/application/use-cases/run-chronicle-chat.ts`
  - `src/application/use-cases/list-chronicles.ts`
  - `src/app/api/uploads/route.ts`, `src/app/api/uploads/[id]/route.ts`
  - `src/components/workspace/chat-panel.tsx` (upload body)
  - `src/app/(dashboard)/chronicle/[id]/page.tsx`
- Test:
  - `src/app/api/chronicle/entries/[id]/__tests__/route.test.ts`
  - `src/app/api/chronicle/entries/[id]/chat/__tests__/route.test.ts`
  - `src/application/use-cases/__tests__/list-chronicles.test.ts` (create)
  - `src/app/api/uploads/__tests__/route.test.ts` (create)

**Interfaces:**

- Consumes: `requireChronicleAccess`, `requireMember` and `findMunicipalityIds` (Task 1).
- Produces:
  - `listChronicles` gains the fields `municipalityId` and `municipalityName`:
    ```ts
    listChronicles(
      deps: { chronicleEntryRepository; municipalityRepository; municipalityMemberRepository },
      userId: string,
    ): Promise<ChronicleListItem[]>
    // every member municipality, sorted by updatedAt desc
    ```
  - `ChronicleListItem` = today's fields plus `municipalityId: string` and `municipalityName: string`.
  - `POST /api/chronicle/entries` requires `{ year, municipalityId }`.
  - `POST /api/uploads` requires a form field `municipalityId`.
  - `GET /api/uploads?municipalityId=`.
  - `ChatPanel` prop `uploadMunicipalityId?: string | null`; uploads are enabled only when it is set.
  - `runChronicleChat` input drops `municipalityId` and takes the entry's.

- [ ] **Step 1: Write the failing tests**
  - "lists chronicles of every municipality the user belongs to, newest change first" – two municipalities; each item carries `municipalityName`.
  - Chronicle `[id]` routes: "answers 404 for a chronicle of a municipality the user does not belong to", for GET, PATCH and DELETE. Membership comes from the repository, not the session.
  - Chat route:
    - "answers 404 when the user is no longer a member" (Review Focus 2);
    - "runs the chat with the chronicle's municipality".
  - Uploads route:
    - "refuses an upload without a municipality the user belongs to" (404);
    - "stores an upload under the given municipality".

- [ ] **Step 2: Run them to see them fail**
      Run: `yarn vitest run src/app/api/chronicle src/app/api/uploads src/application/use-cases/__tests__/list-chronicles.test.ts`
      Expected: FAIL.

- [ ] **Step 3: Implement**
  - Each route resolves the session user id, then calls `requireChronicleAccess` or `requireMember`, and maps `NotFoundError` to 404.
  - The chronicle chat passes `uploadMunicipalityId={entry.municipalityId}` – the workspace gets it from the page.
  - The chronicle page uses `requireChronicleAccess` and calls `notFound()` on failure.
  - The dashboard layout keeps compiling: it calls the new `listChronicles(container, user.id)`.

- [ ] **Step 4: Run the tests, the whole suite and tsc**
      Run: `yarn test && npx tsc --noEmit`
      Expected: PASS, no errors.

- [ ] **Step 5: Commit** – `feat: chronicles and uploads are reached through membership`

---

### Task 3: MCP and the Claude Code hook on memberships

**Files:**

- Modify:
  - `src/application/use-cases/api-tokens.ts` (`resolveApiToken`)
  - `src/app/api/_lib/bearer.ts`
  - `src/app/api/mcp/route.ts`
  - `src/application/mcp/mcp-context.ts`
  - `src/application/mcp/chronicle-access.ts`
  - `src/application/mcp/reading-tools.ts`
  - `src/application/mcp/writing-tools.ts`
  - `src/application/mcp/conversation-tools.ts`
  - `src/application/chat/read-upload-tool.ts`
  - `src/app/api/claude-code/hooks/route.ts`
  - `src/application/use-cases/handle-claude-code-hook.ts`
  - `src/infrastructure/ai/prompts/` – the Claude Code guide, if it mentions "the user's municipality"
- Test: the existing tests listed in the spec appendix under MCP, plus `src/application/mcp/__tests__/fake-container.ts`.

**Interfaces:**

- Consumes: `MunicipalityMemberRepository` (Task 1).
- Produces:
  - `resolveApiToken(...)` returns `{ tokenId, userId } | null`.
  - `McpContext` without `municipalityId`.
  - `loadOwnChronicle(ctx: Pick<McpContext, "container" | "userId">, chronicleId)`, which checks membership.
  - `createReadUploadTool(deps, canRead: (municipalityId: string) => boolean | Promise<boolean>)`:
    - the chat passes `(id) => id === state.municipalityId`;
    - MCP passes membership.
  - `create_chronicle` input `{ year: number; municipality?: string }`:
    - `municipality` is the id or the exact name of one of the user's municipalities;
    - it is required when the user has more than one: `ok: false` with the Czech list of the user's municipality names.
  - `list_chronicles` items gain `municipality` (the name).
  - No memberships: every tool except `list_chronicles` returns `"Nejdřív v aplikaci založte kroniku."`; `list_chronicles` returns an empty list with that note.

- [ ] **Step 1: Write the failing tests**
      In the MCP and hook test files:
  - "lists chronicles of all the user's municipalities with their names";
  - "creates a chronicle in the only municipality without naming it";
  - "asks which municipality when the user has two" – `ok: false`, and the error contains both names;
  - "creates a chronicle in a named municipality";
  - "refuses to open a chronicle of a municipality the user left";
  - "reads materials of the chronicle's municipality";
  - "tells a user without a municipality to create a chronicle in the app" (Review Focus 1);
  - hook: "binds open_chronicle only for a member".

- [ ] **Step 2: Run them to see them fail**
      Run: `yarn vitest run src/application/mcp src/app/api/mcp src/app/api/claude-code src/application/use-cases/__tests__/handle-claude-code-hook.test.ts src/application/use-cases/__tests__/api-tokens.test.ts src/app/api/_lib`
      Expected: FAIL.

- [ ] **Step 3: Implement**
      Every former `ctx.municipalityId` use becomes `entry.municipalityId` from `loadOwnChronicle`. This covers:
  - `open_chronicle`'s template;
  - `read_materials`;
  - `save_template`;
  - `fetch_public_data`;
  - `add_document`;
  - `legacyContext`.
    A tool whose input lacks `chronicleId` gets it added – `save_template`, `fetch_public_data`, `add_document`, if missing. The descriptions say "of the chronicle's municipality".

- [ ] **Step 4: Run the tests, the whole suite and tsc** – Expected: PASS.

- [ ] **Step 5: Commit** – `feat: Claude Code works across all the user's municipalities`

---

### Task 4: Drop `users.municipality_id`

**Files:**

- Modify:
  - `src/domain/entities/user.ts`
  - `src/infrastructure/database/schema/users.ts`
  - `src/infrastructure/auth/auth.ts`, `src/infrastructure/auth/types.ts`
  - `src/app/(dashboard)/layout.tsx`
  - `src/app/(dashboard)/require-municipality.ts` → rename to `current-user.ts`
  - `src/app/(dashboard)/page.tsx`
  - `src/application/use-cases/register-user.ts`
  - `src/application/use-cases/complete-onboarding.ts` → rename to `add-municipality-for-user.ts`
  - `src/application/chat/setup-chat-tools.ts`
  - `src/application/use-cases/run-setup-chat.ts`
  - every session-scoped route listed in the spec appendix not yet changed: knowledge-items, municipality/_, chmu/stations, crawl/_, news|weather|hydro/fetch, ai/status, users/_, invites/_
  - `src/scripts/seed.ts`
- Delete: `src/components/workspace/session-sync.tsx` and its test.
- Create:
  - `src/application/access/first-municipality.ts` – transitional, deleted in Task 13;
  - `docs/sql/2026-12-08-drop-user-municipality.sql`.
- Test:
  - `src/application/use-cases/__tests__/register-user.test.ts`
  - `src/application/use-cases/__tests__/add-municipality-for-user.test.ts` (create)
  - `src/application/use-cases/__tests__/run-setup-chat.test.ts`
  - `src/application/chat/__tests__/setup-chat-tools.test.ts`
  - `src/app/(dashboard)/__tests__/home-page.test.ts` (create)

**Interfaces:**

- Consumes: Task 1.
- Produces:
  - `User` without `municipalityId`. The JWT and the session carry no `municipalityId`.
  - In `src/application/use-cases/add-municipality-for-user.ts`:
    ```ts
    addMunicipalityForUser(
      deps: { municipalityRepository; municipalityMemberRepository; userRepository },
      userId: string,
      data: { ico: string; name: string; region: string | null; district: string | null; address: string | null },
    ): Promise<{ municipalityId: string; created: boolean }>
    ```

    - It reuses a member municipality with the same IČO.
    - Otherwise it creates the municipality and adds the membership.
    - It never updates an existing row.
    - It sets `onboardingCompleted`.
  - `firstMunicipalityId(deps: { municipalityMemberRepository }, userId): Promise<string | null>`. Used only by the routes of `/municipality`, `/events` and `/admin` until Task 13.
  - In `src/app/(dashboard)/current-user.ts`:
    - `getCurrentUser` stays as it is;
    - `requireUser(): Promise<User>` redirects to `/login` or `EXPIRED_LOGIN`.
  - `isSetupOpen(container, userId)`: true when the user has no municipality, or one with no chronicle and a non-empty setup conversation. It stays until Task 7.
  - `registerUser` with an invitation adds the membership.

- [ ] **Step 1: Write the failing tests**
  - "reuses the municipality the user already has with the same IČO" (`created: false`, no create call).
  - "creates a new municipality even when another user has one with the same IČO" (`created: true`, membership added).
  - "registering with an invitation makes the user a member of its municipality".
  - "confirming a municipality in the setup chat adds it for the user" – the setup tools call `addMunicipalityForUser`; `state.municipalityId` is set.
  - Home page (Review Focus 1):
    - "sends a user without municipality to the setup";
    - "opens the most recently changed chronicle of any municipality".
      Mock `redirect`; assert its argument.

- [ ] **Step 2: Run them to see them fail** – Expected: FAIL.

- [ ] **Step 3: Implement**
  - Remove the column from the entity, the schema, auth and the types.
  - Remove `SessionSync` from the layout.
  - The setup workspace drops `update()` after `municipality-confirmed` and keeps `router.refresh()`.
  - Routes of the old pages use `firstMunicipalityId`, and answer 404 when it is null.
  - `seed.ts` adds a membership.
  - `docs/sql/2026-12-08-drop-user-municipality.sql`: `alter table users drop column if exists municipality_id;`.

- [ ] **Step 4: Run the suite, tsc and lint, then apply the SQL**
      Run: `yarn test && npx tsc --noEmit && yarn lint`, then `yarn tsx src/scripts/apply-sql.ts docs/sql/2026-12-08-drop-user-municipality.sql`.
      Expected: PASS, then `applied …`.

- [ ] **Step 5: Smoke**
      `curl -s -o /dev/null -w "%{http_code}" http://localhost:3007/login` gives 200, and the dev log has no error.

- [ ] **Step 6: Commit** – `feat: a user belongs to municipalities through memberships only`

---

### Task 5: Sidebar like ChatGPT, account page and the list APIs

**Files:**

- Create:
  - `src/app/api/municipalities/route.ts` (GET)
  - `src/application/use-cases/list-municipalities.ts`
  - `src/app/(dashboard)/account/page.tsx`
  - `src/components/account/change-password-form.tsx` – moved out of `municipality/page.tsx`
- Modify:
  - `src/components/workspace/app-sidebar.tsx`
  - `src/components/workspace/chronicle-list-context.tsx`
  - `src/app/(dashboard)/layout.tsx`
- Test: `src/components/workspace/__tests__/app-sidebar.test.tsx` (create; move the sidebar case from `new-chronicle-form.test.tsx`).

**Interfaces:**

- Consumes: `listChronicles` (Task 2), `findByIds` (Task 1).
- Produces:
  - `listMunicipalities(deps, userId): Promise<MunicipalityListItem[]>`, sorted by name with `localeCompare(…, "cs")`. `MunicipalityListItem = { id: string; name: string; district: string | null }`.
  - Chronicle list context value: `{ chronicles, municipalities, refresh, sidebarOpen, setSidebarOpen }`; `refresh` reloads both.
  - Sidebar links:
    - "Nová kronika" → `/new`;
    - each chronicle → `/chronicle/[id]`;
    - each municipality → `/municipalities/[id]`;
    - user menu: "Claude Code a další nástroje" `/connect`, "Změna hesla" `/account`, "Odhlásit se".

- [ ] **Step 1: Write the failing tests** in `app-sidebar.test.tsx`
  - "lists chronicles of all municipalities with the municipality name, newest change first".
  - "shows ten chronicles and the rest after Zobrazit víc".
  - "filters chronicles by year or municipality name" – typing `Kal` leaves only Kaliště's chronicles.
  - "lists the user's municipalities, each linking to its page" (`href` is `/municipalities/m2`).
  - "opens a new chronicle at /new".
  - "keeps Podklady, Nastavení obce and Uživatelé out of the user menu and offers Změna hesla and Claude Code".
  - "shows a hint instead of lists when the user has no chronicle yet" – text "Kroniky se tu objeví, jakmile s Dalimilem založíte první." (Review Focus 1).

- [ ] **Step 2: Run them to see them fail**
      Run: `yarn vitest run src/components/workspace/__tests__/app-sidebar.test.tsx`
      Expected: FAIL.

- [ ] **Step 3: Implement**
  - The sidebar, as in the spec sketch.
  - The 🔍 button toggles a filter input above "Kroniky".
  - Row: year (serif), municipality name, status line as today.
  - `/account` renders the moved password form under `Header title="Změna hesla"`.

- [ ] **Step 4: Run the tests, the whole suite, tsc and lint** – Expected: PASS.

- [ ] **Step 5: Commit** – `feat: ChatGPT-like sidebar with chronicles and municipalities`

---

### Task 6: Choice card in the chat

**Files:**

- Create: `src/components/workspace/choice-card.tsx`
- Modify:
  - `src/components/workspace/chat-panel.tsx` – render the card for client tools that declare choices
  - `src/lib/chat-parts.ts` – the shared tool name and input schema
- Test: `src/components/workspace/__tests__/choice-card.test.tsx`

**Interfaces:**

- Produces, in `src/lib/chat-parts.ts`:
  - `OFFER_CHOICES_TOOL = "offerChoices"`;
  - `offerChoicesInputSchema`, a zod schema `{ question?: string (≤200); options: { id: string (≤100); label: string (≤80) }[] (1–6) }`;
  - `OfferChoicesOutput = { chosen: string }`.
- The server registers `offerChoices` without `execute`, so the client answers it. Both chats (Tasks 7 and 8) add it.
- `ChatPanel`: when a part is `tool-offerChoices`:
  - while it is `input-available` in the last message, it renders a `ChoiceCard` with one button per option;
  - a click calls `addToolResult({ tool, toolCallId, output: { chosen } })` and sends;
  - after the answer, the card shows the chosen label with a check;
  - when abandoned (not in the last message and unanswered), it shows the options greyed with "Bez odpovědi".

- [ ] **Step 1: Write the failing tests**
  - "shows one button per option and answers with the chosen id".
  - "shows the chosen option after the answer".
  - "leaves an abandoned card unanswered when the user typed instead" (Review Focus 5) – a later user text message; the card shows "Bez odpovědi" and no buttons.

- [ ] **Step 2: Run them to see them fail** – Expected: FAIL.

- [ ] **Step 3: Implement**
  - Reuse the client-tool path that `requestLocation` uses: `onToolCall` must ignore `offerChoices`, so it waits for the click.
  - `shouldSendAutomatically` already sends once all client tool results are in.

- [ ] **Step 4: Run the tests, the whole suite and tsc** – Expected: PASS.

- [ ] **Step 5: Commit** – `feat: choice card for answers with a few fixed options`

---

### Task 7: The new-chronicle conversation on `/new`

**Files:**

- Create:
  - `src/app/(dashboard)/new/page.tsx`
  - `src/infrastructure/database/schema/chronicle-drafts.ts`
  - `src/domain/repositories/chronicle-draft-repository.ts` and its impl
  - `docs/sql/2026-12-08-chronicle-drafts.sql`
- Modify:
  - `src/application/use-cases/run-setup-chat.ts`
  - `src/application/chat/setup-chat-tools.ts`
  - `src/infrastructure/ai/prompts/setup-chat-system.ts`
  - `src/lib/setup-chat.ts`
  - `src/components/workspace/setup-workspace.tsx`
  - `src/app/api/setup/chat/route.ts`
  - `src/app/(dashboard)/page.tsx`
  - `src/application/use-cases/start-municipality-background-work.ts`
- Delete:
  - `src/app/(dashboard)/chronicle/new/page.tsx`
  - `src/components/workspace/new-chronicle-form.tsx` and its test
  - `src/components/workspace/welcome-empty-state.tsx`
  - `isSetupOpen`, `getSetupOpen` and `SetupClosedError`
- Test:
  - `src/application/chat/__tests__/setup-chat-tools.test.ts`
  - `src/application/use-cases/__tests__/run-setup-chat.test.ts`
  - `src/infrastructure/ai/prompts/__tests__/setup-chat-system.test.ts`
  - `src/application/use-cases/__tests__/start-municipality-background-work.test.ts`

Internal names `setup_messages`, `/api/setup/chat` and `setup-*` stay to limit churn _(my call)_. The UI and the prompt speak of a new chronicle.

**Interfaces:**

- Consumes:
  - Task 4: `addMunicipalityForUser`;
  - Task 6: `offerChoices`;
  - Task 1: `requireMember`.
- Produces:
  - Table `chronicle_drafts`:
    - `user_id` PK → users, cascade;
    - `municipality_id` nullable → municipalities, on delete set null;
    - `updated_at`.
  - `ChronicleDraftRepository`:
    ```ts
    get(userId): Promise<{ municipalityId: string | null } | null>
    setMunicipality(userId, municipalityId: string | null): Promise<void> // upsert
    clear(userId): Promise<void>
    ```
  - `startNewChronicleDraft(deps, userId, municipalityId: string | null): Promise<void>`:
    - deletes the user's `setup_messages`;
    - sets the draft (after `requireMember` when an id is given).
      `/new?municipality=<id>` calls it; plain `/new` does not.
  - Tool set changes:
    - `createFirstChronicle` is renamed `createChronicle({ year })`. When the municipality already has a chronicle for that year it returns `{ ok: false, existing: { entryId, year } }` and creates nothing.
    - New `useMunicipality({ municipalityId })`: membership check, sets the draft. Errors in English for the model.
    - New `openChronicle({ entryId })`: membership check; emits `{ kind: "open-chronicle", entryId }` (a new `SetupEvent`), and the workspace navigates there after the turn.
    - `offerChoices`, client-side.
  - `confirmMunicipality` and `useMunicipality` write `state.municipalityId` to the draft. `runSetupChat` reads `state.municipalityId` from the draft.
  - A draft municipality the user is no longer a member of is dropped (set to null) before the turn (Review Focus 3).
  - `startMunicipalityBackgroundWork` is called by `confirmMunicipality` only when `created` is true.
  - `startWebsiteCrawl(container, municipalityId, userId, schedule): Promise<void>` is extracted. `setWebsite` calls it when no crawl is running.
  - Prompt input, in `setup-chat-system.ts`:
    ```ts
    buildSetupChatSystemPrompt({
      currentYear,
      municipalities: { id; name; district }[],
      settled: { id; name; district; websiteUrl; existingYears: number[] } | null,
    })
    ```
  - Prompt steps, in English as today:
    1. greet and say what will happen;
    2. municipality: settled → skip; with municipalities → `offerChoices` with them plus `{ id: "other", label: "Jiná obec" }`; otherwise, or after "other", the location/ARES steps;
    3. website, only for a newly added municipality;
    4. year: suggest last year; an existing year → `offerChoices` with "Otevřít kroniku {rok}" or "Jiný rok"; then `openChronicle` or ask again;
    5. `createChronicle`, then one sentence that Dalimil now continues in the chronicle.
  - The page:
    - `/new` renders the setup workspace with `kickoff`;
    - `/` with no chronicle redirects to `/new`;
    - the workspace's right card shows the settled municipality, or "Obec zatím nevybrána";
    - uploads in this chat go to the draft's municipality (`uploadMunicipalityId`).

- [ ] **Step 1: Write the failing tests**
  - "offers the user's municipalities with a choice card" – the prompt lists them with ids; the tool set contains `offerChoices` and `useMunicipality`.
  - "settles an existing municipality the user picked".
  - "refuses a municipality the user is not a member of".
  - "drops a draft municipality the user left and asks again" (Review Focus 3).
  - "does not create a second chronicle for a year that exists and offers to open it".
  - "creates the chronicle in the settled municipality and clears the draft" – the conversation moves into the entry, as today.
  - "reuses a municipality the user already has when confirmed again" – no background work.
  - "starts a fresh draft for a municipality from its page" – setup messages deleted, draft set.
  - "starts the website crawl when the website is set".
  - Prompt test: "skips the municipality question when it is settled" – the settled name appears; the text says not to ask for the municipality.

- [ ] **Step 2: Run them to see them fail**
      Run: `yarn vitest run src/application/chat/__tests__/setup-chat-tools.test.ts src/application/use-cases/__tests__/run-setup-chat.test.ts src/infrastructure/ai/prompts/__tests__/setup-chat-system.test.ts src/application/use-cases/__tests__/start-municipality-background-work.test.ts`
      Expected: FAIL.

- [ ] **Step 3: Implement, apply `docs/sql/2026-12-08-chronicle-drafts.sql`, delete the old files**

- [ ] **Step 4: Run the whole suite, tsc and lint** – Expected: PASS.

- [ ] **Step 5: Try it on simulated models**
  1. Restart `yarn dev` with `SIMULATE_MODELS=1`.
  2. Sign in as a new account.
  3. Expected: `/` → `/new`; Dalimil greets first (the request lands in `.dev-model/requests`).

- [ ] **Step 6: Commit** – `feat: Nová kronika is a conversation in which Dalimil settles the municipality and the year`

---

### Task 8: Chronicle kickoff, narration and guidance

**Files:**

- Modify:
  - `src/lib/chat-parts.ts` – trigger kind `chronicle-created`
  - `src/application/chat/merge-incoming-message.ts`
  - `src/components/workspace/chronicle-workspace.tsx`
  - `src/infrastructure/ai/prompts/chronicle-chat-system.ts`
  - `src/infrastructure/ai/prompts/chronicle-workflow.ts` (`WORKFLOW_RULES`)
  - `src/application/chat/chronicle-chat-tools.ts` – add `offerChoices`
- Test:
  - `src/application/chat/__tests__/merge-incoming-message.test.ts`
  - `src/infrastructure/ai/prompts/__tests__/chronicle-chat-system.test.ts`
  - `src/components/workspace/__tests__/chronicle-workspace-kickoff.test.tsx` (create)

**Interfaces:**

- Produces:
  - `ChatTrigger` gains `{ kind: "chronicle-created" }`. It is valid only when the history is non-empty and holds no earlier `chronicle-created` trigger.
  - `chronicleStartsHere(messages: UIMessage[]): boolean` in `src/lib/chat-parts.ts`. True when the last message is an assistant message with a `tool-createChronicle` part whose output is `ok: true`, and the history has no `chronicle-created` trigger.
  - The chronicle workspace sends the trigger once on mount when `chronicleStartsHere(initialMessages)`.
  - `WORKFLOW_RULES` gains:
    - `narrate`: "Before every tool call write one sentence: what you will do and why. After it, one or two sentences: what came out and what comes next. Never call tools one after another without a sentence in between.";
    - `guide`: "End every turn with one question or a clear proposal of the next step. Ask one thing at a time.".
      The Claude Code guide includes `narrate`.
  - Chronicle chat prompt "How to work" changes:
    - start of a chronicle: the order from the spec. `readWebsite` arrives in Task 10; until then the step reads "fetchPublicData, then getSources".
    - no older chronicle: continue with the default chapters and do not ask again in this conversation.
    - writing asked before the plan's questions are done: say what is unknown and offer `offerChoices` with "Nejdřív se zeptejte" / "Napište to s tím, co je"; write only after the answer.

- [ ] **Step 1: Write the failing tests**
  - "accepts the chronicle-created trigger once after the conversation moved in".
  - "refuses a second chronicle-created trigger".
  - "refuses chronicle-created in an empty conversation".
  - Workspace: "starts the chronicle conversation on its own after it was created" – `sendMessage` is called with the trigger; it is not called for a conversation whose last message is something else.
  - Prompt:
    - "tells Dalimil to say what he does before and after each step" – contains `WORKFLOW_RULES.narrate`;
    - "moves on with the default chapters when there is no older chronicle";
    - "asks before writing when the plan's questions are open" – mentions `offerChoices`.

- [ ] **Step 2: Run them to see them fail** – Expected: FAIL.

- [ ] **Step 3: Implement**

- [ ] **Step 4: Run the whole suite, tsc and lint** – Expected: PASS.

- [ ] **Step 5: Commit** – `feat: Dalimil starts a new chronicle on his own and says what he does`

---

### Task 9: Activity trail

**Files:**

- Create:
  - `src/lib/activity.ts`
  - `src/components/workspace/activity-trail.tsx`
- Modify:
  - `src/lib/chronicle-chat.ts` – drop `fetch-progress`
  - `src/lib/setup-chat.ts`
  - `src/application/chat/chronicle-chat-tools.ts`: `fetchPublicData`, `extractFromUrl` (wrapper), `readUpload` (wrapper)
  - `src/application/chat/setup-chat-tools.ts`: `findMunicipalityByLocation`, `searchMunicipality`, `findWebsite`
  - `src/application/use-cases/chronicle-sources.ts` – a source URL in `FetchResult`
  - `src/components/workspace/chat-panel.tsx`
  - `src/components/workspace/chronicle-workspace.tsx` – remove `fetchLog` and `toolDetail`
- Test:
  - `src/components/workspace/__tests__/activity-trail.test.tsx`
  - `src/application/chat/__tests__/chronicle-chat-tools.test.ts`
  - `src/application/chat/__tests__/setup-chat-tools.test.ts`

**Interfaces:**

- Produces:
  - In `src/lib/activity.ts`:
    ```ts
    type ActivityItem = {
      label: string;
      href?: string;
      state: "running" | "done" | "failed";
      note?: string;
    };
    type ActivityEvent = { toolCallId: string; item: ActivityItem };
    ```
  - Data part `data-activity: ActivityEvent`, written `transient: true`. An item with the same `label` and `toolCallId` replaces the earlier one.
  - Tools that report: their output gains `activity: ActivityItem[]`.
  - `FetchResult` gains `href?: string` – the public page of the source:
    - Wikipedia: the year's article "{year} v Česku";
    - elections: volby.cz;
    - weather: chmi.cz;
    - budget: monitor.statnipokladna.cz;
    - population: csu.gov.cz;
    - Munipolis: the municipality's Munipolis address.
      Exact URLs are the builder's call; Czech `note` = "{n} položek" or the Czech error.
  - `fetchPublicData` first waits while `municipality.contextDiscoveryStep` is `fetching`, `analyzing` or `saving` – polling every 2 s, at most 90 s – with a running item "Zjišťuji údaje o obci (ČSÚ, ČHMÚ)".
  - `ChatPanel`:
    - collects `data-activity` per `toolCallId` while the tool runs and renders `ActivityTrail` with `live`;
    - when done, renders `ActivityTrail` from `output.activity`, collapsed. The summary is "{done label} – {n} zdrojů" (Czech plural forms: zdroj/zdroje/zdrojů); clicking expands the items.

- [ ] **Step 1: Write the failing tests**
  - Trail:
    - "lists items live with their state and links";
    - "collapses a finished trail into one line that expands" – after a click, the labels and `href` links (`target="_blank"`) show;
    - "uses the Czech plural for the count" (1 zdroj, 3 zdroje, 5 zdrojů).
  - Tools:
    - "fetchPublicData reports each source with its page and the number of items";
    - "fetchPublicData waits for the municipality's data before fetching" – step `fetching`, then `null`; the fetch starts after;
    - "searchMunicipality reports the register it searched";
    - "findWebsite reports the addresses it checked".

- [ ] **Step 2: Run them to see them fail** – Expected: FAIL.

- [ ] **Step 3: Implement** – `toolCallId` comes from the AI SDK `execute(input, { toolCallId })`.

- [ ] **Step 4: Run the whole suite, tsc and lint** – Expected: PASS.

- [ ] **Step 5: Commit** – `feat: Dalimil shows the sources and pages he goes through`

---

### Task 10: `readWebsite` and the `website-read` trigger

**Files:**

- Modify:
  - `src/application/chat/chronicle-chat-tools.ts`
  - `src/lib/chronicle-chat.ts` (labels)
  - `src/lib/chat-parts.ts`
  - `src/application/chat/merge-incoming-message.ts`
  - `src/components/workspace/chronicle-workspace.tsx`
  - `src/infrastructure/ai/prompts/chronicle-chat-system.ts`
  - `src/app/api/chronicle/entries/[id]/` – a crawl status endpoint if the client needs one: `GET …/website`
- Test:
  - `src/application/chat/__tests__/read-website-tool.test.ts` (create)
  - `src/application/chat/__tests__/merge-incoming-message.test.ts`
  - `src/components/workspace/__tests__/chronicle-workspace-kickoff.test.tsx`

**Interfaces:**

- Consumes: `startWebsiteCrawl` (Task 7); the activity events (Task 9).
- Produces:
  - Tool `readWebsite({})`:
    - no website → `{ ok: false, error: "no website" }`;
    - no crawl yet → starts one;
    - polls the crawl job every 3 s and emits one activity item per new crawled page (`label` = page title or path, `href` = URL);
    - returns when the job is `completed` or `failed`, or after 5 minutes: `{ ok: true, finished: boolean, pages: number, activity }`;
    - when `finished: false`, the result notes that Dalimil will say what the website added later.
  - The poll interval and the limit are injectable for tests: `READ_WEBSITE_LIMIT_MS = 300_000`, `READ_WEBSITE_POLL_MS = 3_000`.
  - Trigger `{ kind: "website-read" }`:
    - valid when the history has a `readWebsite` result with `finished: false` and no later `website-read` trigger;
    - the workspace polls `GET /api/chronicle/entries/[id]/website` every 15 s while such a result is in the conversation, and sends the trigger when the crawl is done.
  - Prompt: on the `website-read` trigger, say in one or two sentences what the website added (call `getSources`).
  - Labels: `readWebsite` running "Čtu web obce…", done "Web obce přečten".

- [ ] **Step 1: Write the failing tests**
  - "reads the website and reports its pages".
  - "goes on after the limit and says the website is still being read" (fake timers; `finished: false`).
  - "starts a crawl when none has run".
  - "accepts website-read only after an unfinished read".
  - "tells Dalimil when the website has been read" – workspace test with a mocked fetch.

- [ ] **Step 2: Run them to see them fail** – Expected: FAIL.

- [ ] **Step 3: Implement** – the prompt's start order becomes the spec's six steps.

- [ ] **Step 4: Run the whole suite, tsc and lint** – Expected: PASS.

- [ ] **Step 5: Commit** – `feat: Dalimil reads the municipality's website before asking`

---

### Task 11: Municipality page – header, chronicles, template, data and writing, leaving

**Files:**

- Create:
  - `src/app/(dashboard)/municipalities/[id]/page.tsx`
  - `src/components/municipality/municipality-header.tsx`
  - `src/components/municipality/municipality-chronicles.tsx`
  - `src/components/municipality/template-view.tsx`
  - `src/components/municipality/municipality-data.tsx` – website, Munipolis address, ČSÚ codes, writing model and ČHMÚ stations; the last two moved from `municipality/page.tsx`
  - `src/components/municipality/leave-municipality.tsx`
  - `src/app/api/municipalities/[id]/route.ts` (GET, PATCH)
  - `src/app/api/municipalities/[id]/membership/route.ts` (DELETE = leave)
  - `src/app/api/municipalities/[id]/chmu-config/route.ts`
  - `src/app/api/municipalities/[id]/chmu-stations/route.ts`
  - `src/application/use-cases/leave-municipality.ts`
  - `src/application/use-cases/delete-municipality.ts`
- Modify:
  - `src/domain/repositories/municipality-repository.ts` and its impl: `delete`
  - the repositories needed to delete rows by municipality
- Test:
  - `src/application/use-cases/__tests__/leave-municipality.test.ts`
  - `src/app/api/municipalities/[id]/__tests__/route.test.ts`
  - `src/components/municipality/__tests__/municipality-page.test.tsx`

**Interfaces:**

- Consumes: `requireMember`; `describeTemplate` (`src/application/chronicle/template.ts`); `listChronicles`.
- Produces:
  - `leaveMunicipality(deps, userId, municipalityId): Promise<{ deleted: boolean }>`:
    - removes the membership;
    - when no member is left, calls `deleteMunicipality(deps, municipalityId)`.
  - `deleteMunicipality(deps, municipalityId): Promise<void>`. In one transaction, it deletes everything under the municipality, children first:
    1. the chronicle messages, join tables and `external_links` of its entries;
    2. its entries;
    3. its knowledge items, source events, uploads;
    4. its crawled pages and crawl jobs;
    5. its AI generations, municipality sources and invites;
    6. the draft references (set null by FK);
    7. the municipality.
       The builder may instead add `on delete cascade` through SQL and delete only the municipality. Either way, the test proves nothing is left.
  - `deletionSummary(deps, municipalityId): Promise<{ chronicles: number; materials: number }>` – shown before the confirmation.
  - `PATCH /api/municipalities/[id]` accepts `{ websiteUrl?, munipolisSlug?, cisObce?, nutsOkres?, aiModelId? }`, validated with zod. A new `websiteUrl` calls `startWebsiteCrawl`.
  - The page sections render in the spec's order. "Nová kronika pro {obec}" links to `/new?municipality={id}`.

- [ ] **Step 1: Write the failing tests**
  - "leaving keeps the municipality while others are members".
  - "leaving as the last member deletes the municipality with its chronicles and materials". Against a fake container recording deletions, assert every table in Review Focus 4 is cleared before the municipality.
  - "answers 404 for a municipality the user does not belong to" (GET and PATCH).
  - "saves the website and starts reading it".
  - Page:
    - "shows the municipality's chronicles, template summary and data";
    - "asks for confirmation in place and says what will be deleted" – text "Smaže se i 2 kroniky a 340 podkladů."; no `role="dialog"`.

- [ ] **Step 2: Run them to see them fail** – Expected: FAIL.

- [ ] **Step 3: Implement**
  - Every API checks `requireMember`.
  - The page is a server component that loads the data, with client parts for the inline edits.

- [ ] **Step 4: Run the whole suite, tsc and lint** – Expected: PASS.

- [ ] **Step 5: Commit** – `feat: municipality page with its chronicles, template and data`

---

### Task 12: Municipality page – materials (Podklady)

**Files:**

- Create:
  - `src/components/municipality/materials.tsx`, with tabs `materials-files.tsx`, `materials-facts.tsx`, `materials-public.tsx` and `materials-website.tsx`
  - `src/app/api/municipalities/[id]/knowledge-items/route.ts` (GET with `?sourceTypes=&year=&q=`)
  - `src/app/api/municipalities/[id]/knowledge-items/[itemId]/route.ts` (PATCH, DELETE)
  - `src/app/api/municipalities/[id]/uploads/route.ts` (GET)
  - `src/app/api/municipalities/[id]/uploads/[uploadId]/route.ts` (DELETE, with its items)
  - `src/app/api/municipalities/[id]/public-data/route.ts` (GET status per source and year, POST `{ source, year }` refetch)
  - `src/app/api/municipalities/[id]/crawl/route.ts` (GET status, POST start)
  - `src/application/use-cases/public-data-status.ts`
- Test:
  - `src/components/municipality/__tests__/materials.test.tsx`
  - `src/app/api/municipalities/[id]/__tests__/materials-routes.test.ts`
  - `src/application/use-cases/__tests__/public-data-status.test.ts`

**Interfaces:**

- Consumes: `requireMember`; `fetchPublicSources` with one source; `startWebsiteCrawl`; `getCrawlStatus`.
- Produces:
  - Tab ↔ `sourceType`:
    - "Soubory a odkazy" ↔ `upload`, `external`;
    - "Fakta" ↔ `manual`, `question`;
    - "Veřejná data" ↔ `api`;
    - "Web obce" ↔ `crawl` (crawl status and pages).
  - `publicDataStatus(deps, municipalityId, year): Promise<{ source: PublicSource; label: string; items: number; fetchedAt: string | null }[]>`. `fetchedAt` is the newest `createdAt` of that source's items in the year.
  - Facts are edited inline: the row turns into fields "Název", "Text" and "Datum" with "Uložit" / "Zrušit". "Smazat" asks inline: "Opravdu smazat?" with "Smazat" / "Nechat".

- [ ] **Step 1: Write the failing tests**
  - "shows facts and saves an inline edit".
  - "deletes a file with its materials".
  - "lists public data per source with the item count and offers to download again".
  - "filters materials by year and text".
  - Routes:
    - "refuse a non-member" (404);
    - "refetch only the asked source for the asked year".

- [ ] **Step 2: Run them to see them fail** – Expected: FAIL.

- [ ] **Step 3: Implement**

- [ ] **Step 4: Run the whole suite, tsc and lint** – Expected: PASS.

- [ ] **Step 5: Commit** – `feat: materials of a municipality on its page`

---

### Task 13: People, invitations and removing the old pages

**Files:**

- Create:
  - `src/components/municipality/municipality-people.tsx`
  - `src/app/api/municipalities/[id]/members/route.ts` (GET)
  - `src/app/api/municipalities/[id]/members/[userId]/route.ts` (DELETE = remove another member)
  - `src/app/api/municipalities/[id]/invites/route.ts` (GET, POST)
  - `src/app/api/municipalities/[id]/invites/[inviteId]/route.ts` (DELETE)
  - `src/app/(dashboard)/invite/[token]/page.tsx`
  - `src/app/api/invites/[token]/accept/route.ts` (POST)
  - `src/application/use-cases/accept-invite.ts`
- Modify:
  - `src/proxy.ts` – `/invite/` for signed-out users goes to `/login?callbackUrl=…`
  - `src/app/(auth)/register/page.tsx` – link text unchanged
  - `CLAUDE.md` – project structure, conventions, onboarding lines
- Delete:
  - `src/app/(dashboard)/municipality/`, `src/app/(dashboard)/events/`, `src/app/(dashboard)/admin/`
  - their API routes with no remaining caller: `api/municipality/*`, `api/knowledge-items/*`, `api/users/*`, old `api/invites` list/create, `api/crawl/*`, `api/news|weather|hydro/fetch`, `api/chmu/stations`, `api/ai/status` – check each with grep first
  - components only they use: `crawl-status-card`, `upload-card`, `knowledge-item-list`, `knowledge-item-dialog`
  - `src/application/access/first-municipality.ts`
- Test:
  - `src/application/use-cases/__tests__/accept-invite.test.ts`
  - `src/app/api/municipalities/[id]/__tests__/members-routes.test.ts`
  - `src/components/municipality/__tests__/municipality-people.test.tsx`

**Interfaces:**

- Consumes: `InviteRepository.claim`; `MunicipalityMemberRepository`.
- Produces:
  - `acceptInvite(deps, userId, token): Promise<{ ok: true; municipalityId: string } | { ok: false; reason: "expired" | "used" | "not-found" }>`:
    - claims the invitation atomically, then adds the membership;
    - a user who is already a member: `ok: true`, and the invitation stays unclaimed.
  - The invite link is `${origin}/invite/${token}`.
  - The `/invite/[token]` page:
    - signed in: the card "Pozvánka do obce {obec}" with "Přijmout", then it navigates to `/municipalities/{id}`;
    - expired or used: "Pozvánka už neplatí. Požádejte o novou.";
    - signed out: "Přihlásit se" (callback back here) and "Založit účet" (`/register?invite=…`).
  - Removing a member takes only the membership. The person's account stays.

- [ ] **Step 1: Write the failing tests**
  - "an existing account accepts an invitation and becomes a member".
  - "an expired invitation is refused in Czech".
  - "a member removes another member without touching their account" – no user delete call.
  - "a removed member gets 404 for the municipality" (Review Focus 2).
  - People section: "creates an invitation link and shows it in place with a copy button" – no dialog.

- [ ] **Step 2: Run them to see them fail** – Expected: FAIL.

- [ ] **Step 3: Implement, then delete the old pages and routes**
      `rg "api/(municipality|knowledge-items|users|crawl|news|weather|hydro|chmu|ai/status)" src` shows no caller before each deletion.

- [ ] **Step 4: Run the whole suite, tsc, lint and a production build**
      Run: `yarn test && npx tsc --noEmit && yarn lint && yarn build`
      Expected: PASS, and the build succeeds.

- [ ] **Step 5: Commit** – `feat: people and invitations per municipality; old settings pages go`

---

### Task 14: End to end on simulated models

**Files:**

- Modify:
  - `docs/plans/2026-12-08-municipalities-and-guided-chat-design.md` – status line
  - `docs/dev/simulated-models.md` – only if the flow needs a note

Each request is answered by a subagent per `docs/dev/simulated-models.md`.

- [ ] **Step 1: Run on simulated models**
  1. Start `ANTHROPIC_API_KEY= OPENAI_API_KEY= SIMULATE_MODELS=1 yarn dev`.
  2. Register a fresh account.
  3. Expected:
     - `/` → `/new`;
     - Dalimil greets first;
     - "Jiná obec" is not offered, because the user has none;
     - the location or name search shows the ARES item in the trail;
     - the municipality is confirmed;
     - the year is settled;
     - the chronicle is created, with the conversation in it;
     - Dalimil starts on his own: a sentence, `fetchPublicData` with a live trail that collapses, `readWebsite`, `getSources`, then a summary;
     - he asks for an older chronicle;
     - after "nemám", he continues to `planChronicle`, and the questions come one at a time.
- [ ] **Step 2: Second municipality**
  1. Click "Nová kronika".
  2. Expected:
     - the choice card shows the first municipality and "Jiná obec";
     - "Jiná obec" leads to a second municipality;
     - the sidebar shows both under "Obce", and the chronicles of both.
- [ ] **Step 3: Municipality page**
  1. Open it.
  2. Expected:
     - the sections render;
     - a fact is edited inline;
     - leaving the second municipality deletes it after the inline confirmation.
- [ ] **Step 4: Invitations**
  1. Invite a second, existing account.
  2. Accept as that account.
  3. Expected: the municipality appears in its sidebar.
- [ ] **Step 5: Fix what the run finds**
      Each fix gets a failing test first and a commit of its own.
- [ ] **Step 6: Commit the status line** – `docs: municipalities and guided chat implemented`
