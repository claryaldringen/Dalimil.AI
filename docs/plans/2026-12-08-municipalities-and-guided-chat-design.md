# Municipalities as projects and a guided Dalimil – design

Status: implemented on 2026-12-08 (plan
`2026-12-08-municipalities-and-guided-chat-plan.md`) and run end to end on
simulated models; ready for Martin to try. Decided in conversation with Martin
on 2026-12-08; Martin said "až to postavíš, vyzkoušíme to" (build it, then we
try it). Calls marked _(my call)_
were not discussed and are open to correction. Builds on
`2026-12-07-chat-workspace-design.md`, `2026-12-07-chat-onboarding-design.md`
and `2026-12-08-chronicle-workflow-design.md`; where this document differs,
this one wins.

## Intent

Martin tried the app on simulated models: he typed "Napiš celou kroniku" in a
new chronicle and Dalimil silently downloaded public data and asked for an
older chronicle. His verdict, in his words:

- "Dalimil přece neví, jakou kroniku chci psát. Musí se ptát, navádět a
  vždycky psát, co zrovna dělá a nad čím uvažuje."
- "Kliknu na tlačítko Nová kronika – a v tu chvíli mi začne pokládat otázky,
  aby si ujasnil, za jaký rok a pro jakou obec kroniku píšeme. Pak zkusí
  dohledat všechny relevantní zdroje a co nebude vědět, na to se zeptá
  uživatele."
- The new-chronicle dialog must go: "veškerá interakce by se měla odehrávat v
  tom hlavním panelu".
- The layout follows ChatGPT: where ChatGPT lists "Nedávné" (recent chats), we
  list **chronicles**; where it lists "Projekty", we list **municipalities**.
  So one account can have several municipalities.
- Like ChatGPT or Gemini browsing the web, Dalimil shows which sources and
  pages it is going through.
- The materials (podklady) belong on the municipality's page (Martin: "Ano").

The why: the target users are non-technical chroniclers and mayors. The app
should feel like talking to a helper who knows what he is doing and says so,
not like a tool that acts on assumptions.

## Goals

1. **Sidebar like ChatGPT:**
   - "Nová kronika";
   - "Kroniky": every chronicle of every municipality of the user, most
     recently changed first;
   - "Obce": the user's municipalities;
   - the user menu holds "Claude Code a další nástroje", "Změna hesla" and
     "Odhlásit se".
2. **One account, several municipalities.** Access goes through membership.
   Invitations are per municipality, and an existing account can accept one.
3. **"Nová kronika" opens a conversation in the main panel.** Dalimil speaks
   first and settles the municipality, then the year. A new municipality is
   found by location or name, then from ARES. When both are settled, the
   chronicle is created and the same conversation continues in it. Without
   waiting for the user, Dalimil then gathers sources, says what he found, and
   asks about what is missing, one question at a time.
4. **Dalimil narrates.**
   - Before each step he says in one sentence what he will do and why.
   - After the step he says what came out and what comes next.
   - Each turn ends with a clear next step or one question.
5. **Activity trail.** Under a running tool the chat lists, live, the sources
   and pages being read: ✓ / ✗ / ⟳, with links. Afterwards it collapses into
   one line, such as "▸ Prošel jsem 7 zdrojů", which can be expanded again.
   The trail is stored with the message, so it survives a reload.
6. **Municipality page in the main panel:**
   - "Nová kronika pro {obec}";
   - the municipality's chronicles;
   - its chronicle template (read-only);
   - its materials;
   - the people with access;
   - its data and writing settings.
     It replaces today's "Nastavení obce" (`/municipality`), "Podklady"
     (`/events`) and "Uživatelé" (`/admin`).
7. **No modal dialogs for workflows.** Editing happens inline in the main
   panel.

## Non-goals

- Free web search by Dalimil. It was discussed; it is left for a separate
  decision because it costs per search and cannot be tried on simulated
  models. Dalimil goes through today's sources: Wikipedia, elections, weather
  (ČHMÚ), population, budget, Munipolis, the municipality's website, and links
  and files from the user.
- Showing the model's own reasoning ("přemýšlí…" blocks). Narration in text
  plus the activity trail cover "co dělá a nad čím uvažuje". _(my call,
  proposed to Martin as variant A)_
- Roles inside a municipality. Every member has full access, as today.
- Full-text search in chronicle texts. The sidebar filter matches years and
  municipality names only.
- Mobile redesign beyond what already exists (drawer sidebar, chat/chronicle
  switch).
- Changing the writing pipeline (`writeChronicle`, `writeSection`).

## Anti-goals

- Dalimil writing or deciding something big on an assumption the user never
  confirmed. Gathering sources is fine without asking; writing is not.
- Silent work: a tool call with no sentence before or after it.
- A user seeing or changing a municipality they are not a member of. Every
  lookup by id checks membership and answers 404, as foreign chronicles do
  today.
- One member deleting another member's account. Members can only remove each
  other from the municipality.

## Constraints

- Clean Architecture and DI as in `CLAUDE.md`.
- Czech UI text with formal "vy". English code, docs and commits.
- En dash "–" in Czech text.
- Simulated models (`SIMULATE_MODELS=1`) must keep working: every new model
  call goes through the registry.
- No production yet; DB changes run on the local dev DB. Production steps are
  written down (see Migration).
- Claude Code / MCP keeps working with the same tokens. Tokens stay per user.
- The chronicle chat and Claude Code still share one conversation per
  chronicle (`chronicle_messages`).

## Approaches considered

For "pro jakou obec":

- **A – one municipality per account; Dalimil only confirms it.** Small, but
  it contradicts Martin's ChatGPT picture, where municipalities are projects.
- **B – several municipalities per account (chosen by Martin, via the ChatGPT
  layout).** Membership table, municipality pages, per-municipality
  invitations. A big rebuild, but the only one that matches "Projekty =
  obce".

For "co dělá a nad čím uvažuje":

- **A – narration in text (chosen, my recommendation).** Free, and works with
  any model.
- **B – the model's thinking in a collapsible block.** Costs more, is slower,
  and is long and technical. Not built.
- **Activity trail (Martin's ChatGPT/Gemini example).** Built on top of A.

For the new-chronicle conversation:

- **Generalise the setup chat (chosen _(my call)_).** It already greets first,
  finds the municipality by location and ARES with a confirm button, asks for
  the year and moves the conversation into the new chronicle.
- **A new conversation type from scratch.** Duplicates the setup chat.
  Rejected.

## Design

### Data and access

- **New table `municipality_members`:**
  - columns `user_id` (cascade on delete), `municipality_id` (cascade on
    delete) and `created_at`;
  - primary key `(user_id, municipality_id)`, plus an index on
    `municipality_id`.
- **Migration:**
  1. Insert one row per user with `users.municipality_id`.
  2. Drop `users.municipality_id`.
  3. Drop `municipalityId` from the JWT and the session types.
  4. Remove `SessionSync`.
- **Access check:** one application helper, used everywhere a municipality or
  something under it is reached by id. It throws `NotFoundError` for
  non-members.
  ```ts
  requireMember(
    deps: { municipalityMemberRepository },
    userId: string,
    municipalityId: string,
  ): Promise<void>
  ```
- **Where the municipality comes from:** always from the resource or the URL,
  never from the session:
  - chronicle routes: the entry's `municipalityId` plus a membership check;
  - municipality routes: `/api/municipalities/[id]/…` plus a membership check.
- **`userRepository.findByMunicipality(id)`** returns the members via the new
  table. The "first user of the municipality" fallbacks in background jobs
  (crawl, news, weather, hydro, Munipolis, elections, Wikipedia, population,
  chronicle sources, budget tool) keep working unchanged through it.
- **Duplicates:** municipalities still have no unique IČO, and a user cannot
  join someone else's municipality by naming it. Confirming a municipality the
  user is already a member of (same IČO) reuses it. Confirming one that exists
  only for other users creates a new row, as today. _(my call: joining goes
  only through invitations.)_
- **`complete-onboarding`** becomes "add municipality for user". It creates
  the municipality from ARES data and adds the membership. It never overwrites
  an existing municipality row.

### Routes and pages

| Path                   | What it is                                                                                                   |
| ---------------------- | ------------------------------------------------------------------------------------------------------------ |
| `/`                    | Redirects to the user's most recently changed chronicle. With none, it goes to `/new`.                       |
| `/new`                 | The new-chronicle conversation. `?municipality=<id>` (member only) starts it with that municipality settled. |
| `/chronicle/[id]`      | The chronicle workspace, as today. Membership is checked through the entry.                                  |
| `/municipalities/[id]` | The municipality page.                                                                                       |
| `/connect`             | Claude Code a další nástroje, unchanged. In the user menu.                                                   |
| `/account`             | Změna hesla, moved from the municipality page. In the user menu.                                             |
| `/invite/[token]`      | Accepting an invitation, see Invitations.                                                                    |

Removed, together with the API routes and components only they use:

- `/municipality`, `/events`, `/admin`;
- `/chronicle/new` and `new-chronicle-form.tsx`;
- `welcome-empty-state.tsx`;
- the separate setup mode on `/` (`getSetupOpen`, `isSetupOpen`).

The new-chronicle conversation replaces all of these.

### Sidebar

```
Dalimil                          🔍
✎ Nová kronika

Kroniky
  2024  Testovací obec      rozepsaná
  2023  Testovací obec      hotová
  2025  Kaliště             píše se…
  Zobrazit víc

Obce
  🗀 Testovací obec
  🗀 Kaliště

(M) Martin                        ⌃
```

- **Kroniky:** ordered by `updatedAt`, newest first. A row shows the year (or
  period), the municipality name and the status, as today. The first 10 show;
  "Zobrazit víc" shows the rest. _(my call)_
- **🔍 filter:** opens a filter field above "Kroniky" that narrows the list by
  year or municipality name. _(my call)_
- **Obce:** sorted by name. Each links to `/municipalities/[id]`. The active
  page is highlighted.
- **User menu:** e-mail; "Claude Code a další nástroje"; "Změna hesla";
  "Odhlásit se". "Podklady", "Nastavení obce" and "Uživatelé" leave the menu.
- **`GET /api/chronicle/entries`** lists chronicles across memberships. Each
  item gains `municipalityId` and `municipalityName`. A new
  `GET /api/municipalities` lists the user's municipalities. The list context
  holds both.

### The new-chronicle conversation (`/new`)

This is the setup chat, generalised. It keeps its storage (`setup_messages`,
one draft conversation per user) and its tools. A draft record remembers the
municipality chosen so far, server-side: a small `chronicle_drafts` table with
`user_id` as primary key and a nullable `municipality_id`. The builder may
instead put that column on an existing per-user row. The draft conversation
continues where it ended until a chronicle is created. Opening `/new` from a
municipality page starts a fresh draft with that municipality settled.

Flow (prompt `setup-chat-system.ts`, renamed to the new-chronicle prompt):

1. **Kickoff.** Dalimil speaks first. He greets the user and says in one or
   two sentences what will happen: first the municipality and the year, then
   he looks for materials, and what he cannot find he asks about.
2. **Municipality.** This step is skipped when the municipality is already
   settled.
   - **The user has municipalities:** Dalimil asks which one, as a **choice
     card**. It has one button per municipality plus "Jiná obec".
   - **"Jiná obec", or the user has none:** today's steps follow – location
     (`requestLocation`), then `findMunicipalityByLocation` or
     `searchMunicipality` (ARES), then `confirmMunicipality` (confirm button).
   - **Confirming:**
     - creates the municipality and the membership;
     - if the user is already a member of that IČO, reuses that municipality;
     - starts the municipality's background work (crawl, context discovery),
       as `createFirstChronicle` does today;
     - then `findWebsite` / `setWebsite`, as today.
3. **Year.** Dalimil asks for the year and suggests last year.
   - **The municipality already has a chronicle for that year:** Dalimil says
     so and offers to open it. The choice card offers "Otevřít kroniku {rok}"
     or "Jiný rok"; opening it navigates there.
   - **Otherwise:** `createChronicle({ year })` (today `createFirstChronicle`).
4. **Creating the chronicle:**
   - the conversation moves into it, as today;
   - the draft resets;
   - the user is taken to `/chronicle/[id]`.
5. **The chronicle conversation continues on its own.** When the chronicle
   workspace opens a conversation whose last message is the creation, it sends
   a hidden trigger (`data-trigger`, new kind `chronicle-created`). Dalimil
   then starts with materials (next section) without waiting for the user.

**Choice card**, a new chat UI piece:

- A client tool, e.g. `offerChoices({ question?, options: { id, label }[] })`.
  While it waits it renders one button per option. A click returns
  `{ chosen: id }` as the tool result through the existing client-tool path
  (`addToolResult`).
- After the answer the card shows the picked option.
- It works for municipalities and for the existing-chronicle question. The
  model can use it anywhere a few fixed answers fit. _(my call)_

### The chronicle conversation: narration and guidance

Changes to `chronicle-chat-system.ts` and its shared `WORKFLOW_RULES`. The
Claude Code guide shares the narration rule.

- **Narration:**
  - before each tool call, one sentence: what you will do and why;
  - after it, one or two sentences: what came out and the next step;
  - never call several tools without a sentence in between.
- **Guidance:**
  - every turn ends with one question or a clear proposal of the next step;
  - ask one thing at a time.
- **Start of a chronicle (the `chronicle-created` trigger, or an empty
  chronicle's first turn):**
  1. say what you will look for;
  2. `fetchPublicData`;
  3. `readWebsite` (below) when the municipality has a website;
  4. `getSources`;
  5. say what you found and what is missing;
  6. then the next step: the template when the municipality has none,
     otherwise the plan.
     Gathering sources does not need permission; Martin: "Pak zkusí dohledat
     všechny relevantní zdroje a co nebude vědět, na to se zeptá uživatele".
     So the questions come after the sources are read. _(my call, from his
     words)_
- **Background work the sources depend on:**
  - **Context discovery** sets the ČSÚ codes and the weather station that
    elections, population and weather need. `fetchPublicData` awaits a
    discovery that is still running before it fetches, so those sources are
    not skipped or failed for timing. _(my call)_
  - **The website crawl** is the main source of local events. It starts when
    the website is set (`setWebsite`, or confirmed from `findWebsite`), not
    only at municipality confirmation. Today it starts only when
    `websiteUrl` is already set.
  - **`readWebsite`**, a new chronicle chat tool:
    - starts the crawl when none has run, then waits for it;
    - reports the pages as they are read in the activity trail;
    - waits up to 5 minutes. If the crawl is not done by then, Dalimil
      continues with what there is and says the website is still being
      read. _(my call)_
    - When that crawl finishes, a hidden trigger (`data-trigger`, new kind
      `website-read`) lets Dalimil say in one or two sentences what the
      website added, like `uploads-processed` does for files.
    - The crawl writes its items only at the end
      (`execute-crawl.ts:287`), so the trail follows the crawled pages, not
      the items.
- **No older chronicle** (deferred minor 15): when the user says there is
  none, continue with the default chapters and do not ask again in this
  conversation.
- **The user asks to write before the plan and its questions are done:**
  1. say briefly what is still unknown;
  2. offer two choices: ask about it first, or write now with what there is
     (choice card);
  3. write only after the answer.
     This replaces today's "write when asked" for that case.
- **Questions about the municipality** ("co se v obci dělo") come from
  `planChronicle` as today, one at a time, each answer saved with `saveFacts`.

### Activity trail

- **Type:** `ActivityItem = { label: string; href?: string; state: "running"
| "done" | "failed"; note?: string }`, in `src/lib/`.
- **While a tool runs**, it emits transient `data-activity` parts, keyed by
  `toolCallId` (from the AI SDK execute options). They replace the
  fetch-only `fetch-progress` event.
- **When it finishes**, the tool output carries `activity: ActivityItem[]`, so
  the stored message keeps the trail.
- **Chat UI:**
  - while the tool runs, the items appear under its status line;
  - when it is done, one collapsed line appears – the tool's done label plus a
    count, e.g. "Veřejná data stažena – 5 zdrojů ▸" – which expands to the
    items;
  - `href` opens in a new tab.
- **Tools that report items:**

  | Tool                                               | Items                                                                                                                                        |
  | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
  | `fetchPublicData`                                  | One per source, with its URL where there is one (Wikipedia page, volby.cz, ČHMÚ…), state, and a note: number of items or the error in Czech. |
  | `extractFromUrl`                                   | The page.                                                                                                                                    |
  | `readUpload`                                       | The file name.                                                                                                                               |
  | `findMunicipalityByLocation`, `searchMunicipality` | "Hledám v registru obcí (ARES)".                                                                                                             |
  | `findWebsite`                                      | The addresses checked.                                                                                                                       |

- **MCP tools** do not need it.

### Municipality page (`/municipalities/[id]`)

```
Testovací obec
okres Pelhřimov, www.testovaci-obec.cz

[✎ Nová kronika pro Testovací obec]

Kroniky
  2024   rozepsaná
  2023   hotová

Vzor kroniky
  9 kapitol, styl: úřední, třetí osoba   ▸ (chapter tree and style)

Podklady                          [hledat] [rok ▾]
  Soubory a odkazy | Fakta | Veřejná data | Web obce

Lidé s přístupem                         [Pozvat]
  Martin, Jana Nováková

Údaje o obci a psaní
  ARES data (read-only), web, model pro psaní, ČHMÚ stanice
```

- **Kroniky:** links to the chronicles, newest year first.
- **Vzor kroniky:**
  - read-only, built from `describeTemplate`;
  - collapsed to a one-line summary that expands to the chapter tree with
    descriptions and the style;
  - a note says the template changes in a conversation with Dalimil;
  - without a template it says the default chapters apply.
- **Podklady:** knowledge items of the municipality, in four tabs by source
  type. A search field and a year filter apply to all tabs.
  - **Soubory a odkazy** (`upload`, `external`):
    - the files and links with processing state and the number of items from
      each;
    - deleting a file or link removes its items.
  - **Fakta** (`manual`, `question`):
    - title, text and date of each fact;
    - inline edit (Uložit / Zrušit in place) and delete.
  - **Veřejná data** (`api`):
    - per source and year: the item count and when it was downloaded;
    - "Stáhnout znovu" re-runs that source for that year (`fetchPublicSources`
      with one source).
  - **Web obce** (`crawl`): the crawl status (pages read, last run), with
    "Načíst znovu".
  - Today's "Přidat záznam" form goes. New facts come through the
    conversation.
- **Lidé s přístupem:**
  - the members (name, e-mail);
  - "Pozvat" creates an invitation link shown inline with a copy button;
  - open invitations, each with "Zrušit";
  - "Odebrat z obce" for other members.
  - "Opustit obec" for yourself. When the last member leaves, the
    municipality is deleted with all its chronicles, materials, uploads,
    crawls and invitations, after an inline confirmation that says what
    goes ("Smaže se i 2 kroniky a 340 podkladů."). _(my call: a mistaken or
    test "Jiná obec" must not stay in "Obce" forever, nor keep its crawl and
    cron jobs running.)_ Every table under a municipality must cascade, or
    the deletion removes its rows explicitly.
  - Today's password reset and account deletion of other users go. _(my call:
    with several municipalities per account, one municipality's member must
    not control another person's account.)_
- **Údaje o obci a psaní:**
  - name, district, region and IČO, read-only;
  - the website, editable inline;
  - the Munipolis address and the ČSÚ codes (`cisObce`, `nutsOkres`),
    editable inline as on today's page. Nothing detects the Munipolis
    address, and the ČSÚ lookup can fail; without these fields Munipolis,
    elections and population could not be repaired. _(my call)_ Error texts
    that send the user to "nastavení obce" point to this section.
  - the writing model (today's setting);
  - the ČHMÚ weather and water stations (today's UI, moved).
  - Today's "Vzorová kronika" upload (the old style-reference pipeline) goes.
    The template comes from an older chronicle in the conversation.
- **API:** `/api/municipalities/[id]/…`, each with a membership check:
  - `GET` / `PATCH` of the municipality;
  - `knowledge-items` (list, patch, delete);
  - `uploads` (list, delete);
  - `public-data` (status, refetch);
  - `crawl` (status, start);
  - `members` (list, remove);
  - `invites` (list, create, cancel);
  - `chmu-config` and `chmu/stations`.
    Old session-scoped routes with no remaining caller are deleted.

### Uploads

`POST /api/uploads` takes `municipalityId` in the body, with a membership
check. The chat knows it:

- the chronicle chat from its entry;
- the new-chronicle chat from the draft.

Uploading in the new-chronicle chat is possible once a municipality is
settled, as today.

### Invitations

- An invitation still belongs to one municipality and admits one person.
- **`/invite/[token]`:**
  - **Signed in:** a card in the main panel – "Pozvánka do obce {obec}" with
    "Přijmout". Accepting claims the invitation, adds the membership and opens
    the municipality page. An expired or used invitation gives a Czech
    message.
  - **Signed out:** links to sign in (then back to `/invite/[token]`) or to
    register with the invitation, as today (`/register?invite=…`).
- The link created on the municipality page is `/invite/[token]`.
- **Registering with an invitation:** creates the user and the membership.
  Without an invitation the user has no municipality and lands on `/new`.

### Claude Code / MCP

- **`resolveApiToken`** returns the user; there is no municipality on the
  context.
- **`McpContext`:** holds `userId`. Municipality-dependent work takes the
  municipality of the chronicle at hand.
- **Chronicle access:** `loadOwnChronicle` checks membership through the
  entry.
- **`list_chronicles`:** lists across memberships, with the municipality
  name.
- **`create_chronicle({ year, municipality? })`:** `municipality` is the id or
  name of one of the user's municipalities. It is required when the user has
  more than one; with a single one it can be left out.
- **Tools that used `ctx.municipalityId`:** `open_chronicle` (template),
  `read_materials`, `read_upload`, `save_template`, `fetch_public_data`,
  `add_document`, and the legacy context. They take it from the chronicle.
  The tools that work on a chronicle get it through `loadOwnChronicle`; the
  builder decides how the rest are tied to a chronicle.
- **No municipality yet:** "Nejdřív v aplikaci založte kroniku."
- **Claude Code hook:** the `open_chronicle` binding checks membership.

### Migration and production

Local dev DB:

1. Create `municipality_members` (and `chronicle_drafts`).
2. Copy the memberships.
3. Drop `users.municipality_id`.

For production, the same as a hand-written SQL step: create, copy, drop.
`drizzle-kit push` churns on long constraint names (deferred minor 14).

## Build order _(my call)_

1. Membership table, access helper, migration. Repositories and JWT without
   `municipalityId`. API routes and pages take the municipality from the
   resource.
2. MCP and Claude Code hook on memberships.
3. Sidebar (chronicles across municipalities, municipalities, user menu),
   `/account`, `/` redirect.
4. The new-chronicle conversation: generalised setup chat, choice card,
   draft, `createChronicle`, the existing-chronicle check, the
   `chronicle-created` kickoff. Old setup mode, `/chronicle/new` and the
   welcome screen go.
5. Narration and guidance in the chronicle prompt and `WORKFLOW_RULES`.
6. Activity trail.
7. Municipality page: header and chronicles, template, materials,
   people/invitations, data and writing. `/municipality`, `/events`, `/admin`
   and their routes go.
8. `/invite/[token]` for existing accounts.
9. End to end on simulated models.

## Testing

- **Unit and route tests:**
  - leaving a municipality; deleting it when the last member leaves;
  - `readWebsite`: waits for the crawl, reports pages, the timeout path, the
    `website-read` trigger; `fetchPublicData` awaiting discovery;
  - membership checks: a foreign municipality or chronicle gives 404;
  - chronicle list across municipalities;
  - new-chronicle tools: choosing an existing municipality, adding a new
    one, reusing a member's IČO, an existing year;
  - the kickoff trigger;
  - prompt rules, as text assertions on the built prompt;
  - activity items from `fetchPublicData`;
  - choice card and trail rendering;
  - sidebar;
  - municipality page sections;
  - invitation acceptance;
  - MCP `create_chronicle` with one or several municipalities.
- **End to end on simulated models:**
  1. a fresh account goes to `/new`;
  2. Dalimil greets and asks for the municipality;
  3. a municipality is found by name and confirmed;
  4. the year is settled and the chronicle created;
  5. Dalimil starts gathering on his own, with narration and the trail;
  6. he asks for an older chronicle; "nemám" moves on to the plan;
  7. the plan's questions come one at a time.
- **Then:**
  1. a second municipality through "Jiná obec";
  2. the municipality page;
  3. an invitation accepted by a second, existing account.

## Left to the builder

- Component and file names, table and column names beyond those above.
- Exact Czech wording of labels and prompt sentences, within the rules above.
- Whether the draft's municipality lives in its own table or on an existing
  per-user row.
- How MCP tools that are not about a single chronicle get their municipality.
- Visual details of the municipality page and the trail, in the style of the
  existing workspace.

## Appendix: where the app assumes one municipality today

From a sweep on 2026-12-08 (paths under `src/`):

- **Schema:** `users.municipality_id` (`schema/users.ts:10`) is the only
  user↔municipality link. `setup_messages` and `api_tokens` are per user.
  `uploads` are scoped by municipality only.
- **Auth:**
  - `auth.ts` puts `municipalityId` into the JWT (lines 48, 101, 106-113,
    118-127, 134-135);
  - `auth/types.ts` (7, 13, 20);
  - `session-sync.tsx`;
  - `require-municipality.ts` (`requireMunicipalityId`, `getSetupOpen`) and
    its callers in `(dashboard)/*/layout.tsx`, `page.tsx`,
    `chronicle/[id]/page.tsx` and `chronicle/new/page.tsx`.
- **API routes reading the session municipality:**
  - `chronicle/entries` (list, create) and `chronicle/entries/[id]` (and
    `chat`, `export`, `generation`);
  - `uploads`, `knowledge-items`, `municipality` (and `style-reference`,
    `discover-context`, `chmu-config`), `chmu/stations`;
  - `crawl/start|status`;
  - `news|weather|hydro/fetch`;
  - `ai/status`;
  - `users` (and `[id]`, `reset-password`), `invites` (and `[token]`).
    Cron routes iterate over all municipalities and are unaffected.
- **MCP:**
  - `api/_lib/bearer.ts` → `resolveApiToken` (`api-tokens.ts:86`);
  - `api/mcp/route.ts:85-109`;
  - `mcp-context.ts:9`;
  - `chronicle-access.ts`;
  - `reading-tools.ts` (60, 87-100, 120, 180, 186, 263);
  - `writing-tools.ts` (84-89, 195, 271, 278, 314);
  - `conversation-tools.ts`;
  - `api/claude-code/hooks/route.ts:19-47`;
  - `handle-claude-code-hook.ts:47-66`.
- **Registration:** `register-user.ts:70-105` sets `municipalityId` from the
  invite. No path exists for an existing account to accept an invite, and
  `proxy.ts` bounces signed-in users from `/register`.
- **Setup chat:**
  - `run-setup-chat.ts` (`isSetupOpen` 78-95, state 132-154, `onFinish`
    183-201);
  - `setup-chat-tools.ts` (`confirmMunicipality` 158-220, `createFirstChronicle`
    282-322);
  - `complete-onboarding.ts` creates a municipality or overwrites the user's
    own one.
- **Background jobs:** take the municipality id as a parameter. The "first
  user" fallback uses `userRepository.findByMunicipality` in about 10 places
  (crawl, news, weather, hydro, Munipolis, elections, Wikipedia, population,
  chronicle sources, budget tool).
- **Tests built on the assumption:**
  - `bearer`, `mcp/route`, `claude-code/hooks/route`;
  - `chronicle/entries/[id]` routes;
  - `tokens`, `api-tokens`, `handle-claude-code-hook`, `register-user`;
  - `run-setup-chat`, `run-chronicle-chat`, `start-municipality-background-work`;
  - `chronicle-sources`, `process-upload`;
  - `setup-chat-tools`, `chronicle-chat-tools`, `read-upload-tool`,
    `describe-uploads`;
  - MCP `reading-tools`, `writing-tools`, `fake-container`;
  - `session-sync`.
