# Chat Onboarding and Attachments: Design

Date: 2026-12-07 · Branch: `feature/chat-workspace` · Builds on
`2026-12-07-chat-workspace-design.md`

Status: implemented on `feature/chat-workspace` (plan
`2026-12-07-chat-onboarding-plan.md`, Tasks 1–13); the end-to-end run with
real Haiku is pending approval.

## Intent

A user who registers without an invite no longer goes through the 5-step
setup wizard (`/onboarding`). After login they land directly in the
three-column workspace. Dalimil greets them in the middle panel, finds out
where they are, works out which municipality the chronicle is for, has them
confirm it, asks only for what it could not find out itself, and then carries
on straight into the first chronicle. **All communication happens in the
middle panel.**

Why (Martin's words): "Veškerá komunikace by měla probíhat v prostředním
panelu." Assumed motive, not confirmed: chroniclers are non-technical and
should talk to Dalimil instead of filling in forms.

Decisions made by Martin:

- **The whole setup is led by the AI** (approach B below), not a scripted flow.
- **No local model at all.** Ollama is removed from the app.
- **Conversations run on the cheapest Claude, Haiku 5.5**
  (`anthropic:claude-haiku-5-5`): both the setup conversation and the existing
  chronicle chat.
- **Chronicle text is written by a stronger model** taken from the
  municipality settings (default Sonnet 5.5): generating the whole chronicle
  and rewriting one section.

## Constraints

- **Location is only an estimate.** The browser must ask for permission, the
  user may refuse, desktop accuracy comes from Wi-Fi/IP, the chronicler may not
  be sitting in their municipality, and reverse geocoding often returns a part
  of a municipality (místní část) rather than the municipality itself. Dalimil
  must always get explicit confirmation and must accept a typed name.
- **Nominatim (OpenStreetMap) usage policy:** at most 1 request/s and an
  identifying User-Agent. Browsers cannot set the User-Agent, so reverse
  geocoding moves to the server (today the wizard calls it from the browser).
- **A wrong municipality poisons everything downstream** (public data sources,
  website crawl, chronicle text). Creating the municipality must be confirmed
  by the user pressing a button, not by the AI interpreting their text.
- **The session is a JWT** carrying `municipalityId` and `onboardingCompleted`.
  After the municipality is created the client must refresh the session
  (`update()` from `next-auth/react`; the `jwt` callback already re-reads the
  user on `trigger === "update"`), otherwise proxy and layouts keep treating
  the user as new.
- **Cost exposure:** every new registration now spends Haiku tokens, and anyone
  can register. The setup conversation needs a cap.
- **`ANTHROPIC_API_KEY` becomes required** for any AI feature. Without it the
  chat says plainly that AI is not set up ("AI zatím není nastavená…"), it does
  not crash.
- **Invited users are unaffected:** they already have a municipality and go
  straight to its chronicles.
- **Verifying with the real model costs money** and needs Martin's approval
  each time. Automated tests use `MockLanguageModelV3`.
- Existing services stay and are reused: `aresService.searchMunicipalities`,
  `websiteDiscoveryService.discoverWebsite`, `completeOnboarding`,
  `startCrawl`/`executeCrawl`, `discoverMunicipalityContext`, `createChronicle`,
  `isPrivateUrl`.

## Goals

- New user: login → workspace → Dalimil speaks first → location → candidate
  municipality → confirmation button → website → first chronicle created →
  the same conversation continues in that chronicle.
- Works when location is denied, unavailable or wrong (typed name, ARES search).
- The wizard, its pages and its API routes are gone.
- Ollama is gone; the model menu offers current Claude models.
- Files (photos, PDFs, documents) can be attached in the chat panel and become
  source material Dalimil works with.

## Non-goals

- Using the user's Claude/ChatGPT subscription via MCP (deferred).
- Joining an existing municipality without an invite.
- More than one municipality per user.
- Changes to the generation pipeline other than which model it uses.
- Photos inside the chronicle text or its export.
- ZIP archives, old `.doc`, audio and video.

## Anti-goals

- A municipality created without the user's explicit confirmation.
- An interrogation: Dalimil asks only what it could not find out, one question
  at a time, and says why it wants the location before asking for it.
- Technical words in the Czech conversation (IČO is fine, municipal staff know it).

## Approaches considered

- **A) Scripted setup that looks like a chat.** The app writes the messages and
  offers buttons. Reliable, free, works without an API key; handles free-form
  answers poorly.
- **B) The AI leads the whole setup with tools.** Most natural, handles
  anything the user writes; costs tokens per registration, depends on model
  quality, risk of confirming a wrong municipality.
- **C) Hybrid.** The app identifies the municipality (as in A), the AI takes
  over after it is confirmed.

**Chosen: B (Martin).** The local model is dropped, so model quality is not a
concern, and Haiku keeps the cost per registration low. B's main risk, a wrong
municipality, is handled by making the municipality-creating tool require a
button press (tool approval).

## Design

### Models

- **Conversation model:** app-wide constant `CHAT_MODEL_ID =
"anthropic:claude-haiku-5-5"`. Used by the setup chat and the chronicle chat
  (questions, tool calls, short replies).
- **Writing model:** `municipality.aiModelId ?? "anthropic:claude-sonnet-5-5"`.
  Used by `generateChronicle` (the whole pipeline) and by `writeSection`.
  `writeSection` changes accordingly: the conversation model passes the
  heading and what the section should say (instructions plus the facts it
  gathered); the writing model produces the section text. Today the chat model
  writes the text itself.
- **Background helper tasks** (crawl page categorization, Wikipedia context
  discovery, news filtering, upload processing, style reference analysis):
  _my call_: Haiku. They extract rather than write, and their cost grows with
  the crawl (up to 200 pages per new municipality).
- **Model menu** in municipality settings is relabelled as the model that
  writes the chronicle text, with Claude Sonnet 5.5 (recommended), Claude
  Opus 5.5 (highest quality, pricier), Claude Haiku 5.5 (cheapest). The
  OpenAI options stay as they are.
- **Ollama removal:** the provider registry entry, `OLLAMA_BASE_URL`,
  `AI_CONCURRENCY_OLLAMA`, the Ollama options, the Ollama fallback in
  `getDefaultAiModelId` and in `src/scripts/set-style-reference.ts`, and
  Ollama-specific comments. In `model-profiles.ts` the conservative profile
  stays as the default for unknown providers, under a neutral name. Stored
  `ollama:*` values in `municipalities.ai_model_id` are treated as unset (a
  runtime guard; a one-off `UPDATE … SET ai_model_id = NULL` is fine too).

### Routing and setup mode

- `/onboarding` disappears. The proxy sends every logged-in user to `/`
  (and `/login`/`/register` to `/` when already logged in).
- `/` for a user **without a municipality** renders the workspace in **setup
  mode**:
  - Left column: logo; instead of the chronicle list a short note that
    chronicles appear once the municipality is set; no "Nová kronika" button;
    the user at the bottom with only "Odhlásit se" in the menu (Podklady,
    Nastavení obce and Uživatelé need a municipality).
  - Middle column: the setup conversation.
  - Right column: the municipality card (below).
  - Mobile: tabs "Rozhovor" / "Obec", like the existing workspace.
- `/` for a user **with a municipality but no chronicle yet**, who has an
  unfinished setup conversation, shows that conversation (setup mode with the
  card filled in), so a reload or logout mid-setup resumes where it stopped.
- Otherwise `/` behaves as today (latest chronicle or the welcome screen).
- The dashboard layout no longer requires a municipality. Pages that need one
  (`/chronicle/*`, `/events`, `/municipality`, `/admin`) redirect to `/` when
  it is missing.

### Setup conversation

- Endpoint `POST /api/setup/chat`, authenticated. Available while the user has
  an unfinished setup conversation, i.e. until the first chronicle is created;
  afterwards it answers 409.
- Persisted after every turn like the chronicle chat, so it survives reload
  and logout. When the first chronicle is created, the setup messages become
  the beginning of that chronicle's conversation and the setup conversation is
  removed.
- **Dalimil speaks first.** When the setup conversation is empty, the client
  starts the first turn automatically with no visible user message. Because it
  is persisted, this happens once per user.
- **Caps:** a per-turn step limit (like the chronicle chat's `stepCountIs`) and
  a cap on user messages in setup; past the cap Dalimil says it cannot
  continue and where to get help.
- System prompt: English instructions, Czech output, formal "vy". Order: say
  why location helps → request it → propose municipality → confirmation button
  → website → year → create the first chronicle → hand over. Never state a
  municipality that did not come from a tool result. One question at a time.

### Setup tools

| Tool                                           | Runs                                                       | Does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `requestLocation`                              | browser (client-side tool: `onToolCall` + `addToolOutput`) | `navigator.geolocation.getCurrentPosition` → `{ lat, lon, accuracy }` or `{ error: "denied" \| "unavailable" \| "timeout" }`. The permission prompt appears when Dalimil asks.                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `findMunicipalityByLocation({ lat, lon })`     | server                                                     | Nominatim reverse geocoding (server-side, identifying User-Agent, 1 req/s) and ARES search → candidates `{ name, district, region, ico, address }`. Resolves a part of a municipality to the municipality where possible.                                                                                                                                                                                                                                                                                                                                                                                                             |
| `searchMunicipality({ name, district? })`      | server                                                     | ARES search → candidates.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `confirmMunicipality({ ico, name, district })` | server, **`needsApproval: true`**                          | The chat shows a card: "Obec Kaliště · okres Pelhřimov · IČO 00248363 [Ano, je to naše obec] [Ne, jiná obec]". Name and district come from the call and are only shown on the card. On approval: re-reads the municipality from ARES by IČO and refuses when the name does not match; stored data always comes from ARES, never from the AI. Then calls `completeOnboarding`, emits `municipality-confirmed`. On denial Dalimil asks which municipality it is. Until the first chronicle exists the user can confirm a different municipality: the same row is updated, which is safe because no derived data exists yet (see below). |
| `findWebsite()`                                | server                                                     | `websiteDiscoveryService.discoverWebsite(name)` → URL or null. Dalimil asks the user to confirm it or type the right one.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `setWebsite({ url })`                          | server                                                     | Validates (`isPrivateUrl`, http/https), saves, emits `website-set`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `createFirstChronicle({ year })`               | server                                                     | `createChronicle`, moves the conversation into it, **starts the background work** (`discoverMunicipalityContext`, and the website crawl if a website is set, as the wizard's complete route does today), emits `chronicle-created` with the entry id.                                                                                                                                                                                                                                                                                                                                                                                 |

_My call:_ background work starts only when the first chronicle is created, not
on confirmation. Until then nothing has been derived from the municipality, so
correcting a wrongly confirmed municipality needs no cleanup.

After `createFirstChronicle` Dalimil ends the turn by saying what comes next and
offering the next step (typically downloading public data for that year). It
starts nothing costly on its own. The client navigates to the chronicle when
the turn has finished. _My call._

The wizard's news-import step is dropped (_my call_): the background crawl of
the website picks up the news anyway.

Events are transient data parts, as in the chronicle chat:
`municipality-confirmed` → the client calls `update()` and fills the card;
`website-set` → the card shows the website and crawl progress;
`chronicle-created` → the client navigates to `/chronicle/[id]`, where the
regular chronicle chat continues with the history.

### Chat request handling (both chats)

Today the client sends only the last message and the route accepts only
`role: "user"`. With client-side tools and approvals the last message can be
the assistant message carrying a tool output or an approval response. The
server accepts it, but takes over **only** outputs of client-side tools and
approval responses for tool calls that exist in the stored history; all other
content of assistant messages comes from the stored history. Client-sent
assistant text is never trusted.

### Right column in setup mode (_my call_)

A card "Vaše obec" that fills in as the conversation goes: name, district,
region, website. Before anything is known it says briefly what Dalimil needs
and why. Once the first chronicle exists, the normal chronicle page replaces
it (the crawl runs in the background from then on).

### When setup cannot finish (_my calls_)

- There is no AI-free fallback: Martin chose B over a scripted flow.
- Errors (Haiku, ARES, Nominatim unavailable) show a Czech error in the chat
  with "Zkusit znovu", like the chronicle chat.
- No `ANTHROPIC_API_KEY`: setup mode says AI is not set up yet; this is the
  operator's problem, not the user's.
- Message cap reached: Dalimil says it cannot continue and gives a contact from
  a new optional `SUPPORT_EMAIL` env variable (without it: "obraťte se na
  správce aplikace"). Unblocking is manual: deleting the user's setup
  conversation resets the cap.
- No in-app global spending budget. Total spend is capped outside the app
  with a spend limit on the Anthropic Console workspace that owns the key.

### File attachments in the chat

Martin: chroniclers will need to give Dalimil many files, "obrázky, pdfka,
všechno co bude potřeba", and should attach them right in the chat panel as
in claude.ai.

- **UI:** a paperclip button next to the message field, drag and drop onto the
  chat panel, several files at once. Attached files show as tiles above the
  field and then in the sent message, each with its processing state
  ("Nahrávám…", "Čtu…", "Hotovo – 14 podkladů", "Nepodařilo se přečíst").
  Works in the chronicle chat and in setup mode once the municipality is
  confirmed (before that the button is disabled: there is nothing to attach
  the files to).
- **Processing reuses the existing upload pipeline:** each file is uploaded on
  attach through the existing upload use cases (`initiateUpload`,
  `processUpload`: store → extract text by parsing, OCR or vision → AI turns it
  into knowledge items), so the files also appear on the Podklady page.
  The existing 50 MB per-file limit stays.
- **The conversation model never receives file contents through the message
  history.** A message stores only attachment references (upload id, name,
  type, size). Before the history goes to the model, each reference becomes a
  short note with the file's state and what was found. A new chat tool
  `readUpload({ uploadId, query? })` returns the extracted text, or the
  passages matching `query`, when Dalimil needs details. Reason: the whole
  history is resent every turn, so raw files would multiply cost and quickly
  overflow Haiku's context.
- **Dalimil speaks up when files are done** (_my call_): when every file
  attached to one message has finished processing and the chat is open, the
  client starts a turn automatically with no visible user message, and Dalimil
  sums up what it found. One Haiku call per batch.
- **Formats** (_my call_): today's set (PDF, DOCX, TXT, HTML, CSV, JPG, PNG,
  WEBP) plus HEIC/HEIF (phone photos), XLSX/ODS, ODT and PPTX. Anything else,
  including old `.doc`, is refused with a Czech message that lists what works
  and suggests saving as PDF or DOCX. Libraries are the builder's choice.
- **Photos are read, not placed** (_my call_): Dalimil reads what is in a photo
  (people, event, captions, dates) as source material. Inserting photos into
  the chronicle text and its export is a separate feature for later.
- Files stay in the existing `FileStorageService` (local disk today);
  production storage is out of scope.

### Removed

`src/app/(onboarding)/`, `src/components/onboarding/`,
`src/app/api/onboarding/*` (their logic moves into the tools; use cases and
services stay), the `/onboarding` redirects.

### Testing

- Unit tests per setup tool with a fake container: approval and denial,
  IČO re-read from ARES, URL guard, conversation moved on chronicle creation.
- Use-case test with `MockLanguageModelV3`: tool call → approval request →
  approval response → municipality created and event emitted.
- Route test: an assistant message from the client can only add tool outputs
  and approval responses.
- Attachments: references become notes for the model (no file content in the
  history), `readUpload` scoped to the user's municipality, refused formats.
- Browser checks are one-off manual runs through the Playwright MCP tools,
  not committed E2E tests, and there is no test-only model switch in
  production code. Setup mode renders without AI. The full flow (location
  denied, typed name, confirmation, resume after reload, first chronicle) is
  one run with real Haiku at the end, after Martin approves the spend.

## Left to the builder

- How the setup conversation is stored (nullable `entry_id` plus `user_id` on
  `chronicle_messages`, or a separate table).
- Exact caps (steps per turn, user messages in setup).
- Nominatim parameters and how to map a part of a municipality to the
  municipality.
- Whether to keep the `onboardingCompleted` column (it would now mean "has a
  municipality").
- The exact Czech copy.
- How many files one message may carry and how many process in parallel.
- How `readUpload` picks passages for `query`.

## Answered by Martin

- **A municipality that already exists in Dalimil (same IČO):** the new user
  gets their own independent copy, as today. Anyone may create a chronicle of
  any municipality. `confirmMunicipality` does no lookup by IČO and says
  nothing about other accounts.
