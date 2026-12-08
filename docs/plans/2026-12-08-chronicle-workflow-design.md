# Chronicle workflow and Claude Code integration – design

Status: approved. Plan 1 (Claude Code integration,
`2026-12-08-claude-code-plan.md`) implemented on 2026-12-08; Plan 2 (in-app
workflow, `2026-12-08-in-app-workflow-plan.md`) implemented on 2026-12-08; real
runs of the planner and writer wait for Martin's consent. Decisions by Martin: Claude Code integration
variant C, binding expiry B, the new workflow in both the app and Claude Code
at once, in-app writing variant b, materials given whole (not pre-sorted).
Builds on `2026-12-07-chat-workspace-design.md` and
`2026-12-07-chat-onboarding-design.md`.

## Intent

Two things, built together because they share one way of working.

**1. One workflow for creating a chronicle (Martin's).** Dalimil works the way
a good human helper would:

1. Make clear which municipality and which year the chronicle is for.
2. Find all materials it can, and ask for an older chronicle of the
   municipality – take its chapters and its style.
3. Propose further chapters for this year and ask for missing information.
4. Write the chronicle.
5. Take proposals for changes.

Martin's experience behind it: **give the model the materials and say what
the output should be, rather than directing it step by step.** Today the app
does the opposite – rules sort materials into sections, a curator model picks
and summarises them, a writer writes section by section from the curated
pieces, a grader scores the result (~1 400 lines in
`execute-chronicle-generation.ts`). That pipeline is replaced.

**2. Claude Code integration.** Chroniclers who use Claude Code (or Codex,
Cursor…) want to use their own subscription and not switch to the web app.
Dalimil exposes its tools to the user's own Claude Code, which follows the same
workflow, does the conversation and writes the chronicle on the user's
subscription; Dalimil stores data and text. Claude Code pushes the
conversation into the app, so the user can continue the same chronicle
conversation in the app later (on the app's API key). One conversation per
chronicle; **taking turns is supported, working in both at the same time is
not.**

## The workflow in detail (both places)

1. **Municipality and year.** In the app: the setup chat, unchanged (location →
   municipality → website → first chronicle). In Claude Code: list or create a
   chronicle of the user's municipality (registration and municipality setup
   stay in the web app).
2. **Materials.** At the start of work on an empty chronicle, download the
   missing public data without asking (no AI cost). The website crawl and
   context discovery already ran at setup. The user can add files, links and
   facts at any time.
3. **Older chronicle → template.** If the municipality has no template yet,
   ask for an older chronicle (file or link). From it take the **chapters**
   (a tree with what belongs in each) and the **style**, show them, and save
   them as the municipality's template. Without an older chronicle the default
   chapters and style are used. The older chronicle is **not** a material for
   this year.
4. **Plan for this year.** With all materials, the template and the style,
   propose extra chapters for this year (e.g. a flood, an anniversary) and list
   what is missing; ask one question at a time and save the answers as facts.
   The agreed chapter outline is written into the chronicle text as headings,
   so the user sees it on the right. Extra chapters belong to this chronicle;
   the template changes only if the user says they should apply to later years
   too.
5. **Writing**, when the user asks: all materials + outline + style → text,
   chapter by chapter. _(Builder check – my call:)_ "write the chronicle"
   fills the chapters that have no text yet; a chapter that already has text
   (written by hand, by Claude Code or by an earlier run) is rewritten only
   when the user names it or confirms.
6. **Changes** the user proposes: as today (one chapter rewritten on request,
   facts added, wording changed).

## How Claude Code works for the user

1. In the web app (user menu → "Claude Code a další nástroje") the user creates
   a personal access token. The page shows it once with the commands to copy:
   - Claude Code (macOS, Linux): add the marketplace and install the Dalimil
     plugin, which asks for the token and the app URL (the page pre-fills its
     own URL into the command).
   - Other tools and Windows: the MCP URL `<app>/api/mcp` and the
     `Authorization: Bearer` header.
2. In Claude Code the user says e.g. "pojďme pracovat na kronice 2025". Claude
   opens the chronicle and gets its text, the template, the guide and the
   **whole conversation history** (app and earlier Claude Code), then follows
   the workflow.
3. Every user prompt and final Claude reply of that session is pushed into the
   chronicle conversation, with short notes of what Claude did through
   Dalimil's tools ("Zapsáno: Úvod", "Staženo: počasí z ČHMÚ").
4. Back in the same Claude Code session after working in the app, each new
   prompt brings along the app messages Claude has not seen.
5. The app's chronicle chat shows the Claude Code part, labelled, and Dalimil
   in the app continues from it.

```
Vy · z Claude Code       Doplň do úvodu výročí 700 let.
Claude Code              Úvod jsem doplnil.
                         ✓ Zapsáno: Úvod
──────────────────────────────────────────────
Vy                       Přidej ještě fotky z oslav.
Dalimil                  …
```

## Goals

- The workflow above in the app's chronicle chat and in Claude Code.
- Municipality template (chapters + style) from an older chronicle, created in
  the chat (app) or by Claude Code; the existing upload on the municipality
  settings page keeps working.
- New in-app writer (all materials + outline + style, chapter by chapter); the
  curator / rules-based sorting / grading pipeline is removed.
- MCP server `/api/mcp` with token auth; Claude Code plugin (MCP connection,
  skill, hooks); `record_exchange` for clients without the plugin.
- Pushed messages are part of the chronicle conversation, shown and read by
  the in-app Dalimil.
- Token management page: create (shown once), list with last use, revoke.

## Non-goals

- The app sending anything to Claude Code (no polling, no channels). App →
  Claude Code is only the history on open and the new app messages attached to
  responses.
- Simultaneous work in the app and Claude Code on one chronicle.
- OAuth and with it claude.ai / Claude Desktop connectors (later).
- Registration and municipality setup from Claude Code.
- Moving the app's own AI work to the subscription: in the app, the crawl,
  context discovery, reading uploaded files, processing an older chronicle,
  the planning call and writing all use the API key.
- Uploading binary files from Claude Code; Claude reads local files itself and
  saves what matters as text.
- The Claude Code plugin on Windows in v1 (hooks need `sh`); Windows users use
  the generic MCP connection, which gets `record_exchange`.
- Grading the written text (dropped with the old pipeline).

## Anti-goals

- **Nothing from a Claude Code session that has not opened a chronicle may
  leave the user's machine** – no prompts, replies, paths or session ids. The
  check is local.
- The AI must not change the chronicle text unless the user asked for it.
  Writing the agreed outline counts as asked.
- Saving text in one place must not silently overwrite changes made in the
  other (Claude Code over the app, or an app tab left open over Claude Code).
- Concurrent use must not corrupt or lose messages – messages are appended in
  server time order.
- An older chronicle must not leak into this year's materials.
- Materials must not be dropped silently: if they do not fit, the writer is
  told what was shortened.
- A token is a secret: stored hashed, shown once, never logged.

## Constraints

- Anthropic terms: the user's own unmodified Claude Code on their own
  subscription is allowed; the app never drives it.
- Hooks (code.claude.com/docs/en/hooks, plugins/manifest-reference):
  `UserPromptSubmit` has `session_id`, `prompt` and can return
  `{"hookSpecificOutput":{"hookEventName":"UserPromptSubmit","additionalContext":"…"}}`
  (default timeout 30 s); `Stop` fires per turn with `last_assistant_message`;
  `PostToolUse` has `tool_name`, `tool_input`, `tool_response`, `session_id`;
  `SessionStart` has `source` (startup/resume/…). Plugin `userConfig`
  (`sensitive: true`) prompts on enable; `${user_config.KEY}` works in the
  plugin's MCP config; command hooks get `CLAUDE_PLUGIN_OPTION_<KEY>`;
  `${CLAUDE_PLUGIN_DATA}` persists. Claude Code sends **no session id to MCP
  servers**. The native installer brings no Node or Python – hooks use only
  `sh`, `curl`, `sed`.
- The repo is public: `/plugin marketplace add claryaldringen/Dalimil.AI` works
  without credentials. A plugin's MCP tools are named
  `mcp__plugin_<plugin>_<server>__<tool>`; hook matchers must use that form.
- **No live data.** Nobody uses the app yet (Martin is the first user); the
  database is dev-only. Schema changes go by `db:push`, old tables and columns
  (curator cache in `chronicle_preparations`, model-profile settings…) can be
  dropped, no data migration. Old `chronicleStyleText` formats (plain text,
  flat `structure.sections`) keep being read, as `resolveSections` does today.
- The app must be reachable from the user's machine; `http://localhost:3007`
  for Martin; production hosting is out of scope.
- Existing pieces to reuse: the template format is the `StyleProfile` JSON
  stored in `municipality.chronicleStyleText` (`structure.sectionTree` nodes
  with name, description, optional key terms, exemplars, phrases, length
  guidance, children; `style` with tone, formality, person, tense…),
  produced today by `processStyleReference` / `StyleProfileService` and read
  by `resolveSections`. Defaults: `default-sections.json` (14 chapters incl.
  "Různé"). Year filter: `filterItemsForYear` (±2 years, undated included).
  Tools without server AI: `fetchPublicData`, `saveFacts`, `extractFromUrl`,
  `readUpload`, `readChronicle`.

## Approaches considered

- **Scope** – Claude Code first, app later vs **both at once (Martin)**.
- **In-app writing** – (a) keep the pipeline and add the workflow around it;
  **(b) all materials + outline + style, chapter by chapter, materials cached
  between calls (Martin)**; (c) the whole chronicle in one call – purest, but a
  long chronicle can hit the output limit and a failure redoes everything.
- **Materials for the model** – sorted into chapters by rules and curated vs
  **all materials, the model decides (Martin)**.
- **How the conversation gets into the app** – (A) the model records it with a
  tool; (B) Claude Code plugin hooks; **(C) B for Claude Code, A for other
  clients (Martin)**.
- **When pushing stops** – (A) only when Claude closes the chronicle; **(B) also
  after 2 hours without Dalimil tools and on session resume (Martin)**.
- **Auth** – **personal access token (chosen)**; OAuth later.
- Dropped earlier: Claude Code polling the app (`/loop`), Claude Code channels.

## Design

### Shared core

- **Materials for a year**: one function returns all knowledge items for the
  chronicle year (`filterItemsForYear`), each with date, type, category, origin
  and content, formatted for a model, within a size budget. Over budget: long
  contents are shortened (never whole items dropped silently) and the result
  says so. Used by the in-app planner and writer and by `read_materials`
  (paged).
- **Template**: read = `StyleProfile` from `chronicleStyleText`, or defaults.
  Write = validated `StyleProfile` JSON (chapter tree + style). Sources: the
  existing `processStyleReference` (app, API key) or Claude Code's
  `save_template`.
- **Outline in the text**: setting the chapters of a chronicle adds missing
  headings (in template order, extra chapters where agreed) and never removes a
  chapter that has text; removing an empty heading needs the user's request.
- **Guide**: one text describing the desired output – chapters with what
  belongs in each (from the template), style, truthfulness ("only what the
  materials or the user say, never invent"), format (Markdown, `#` per chapter,
  `##` per subchapter). Used by the in-app writer, planner and system prompt
  and returned to Claude Code by `open_chronicle`.
- **Workflow text**: one source describing steps 1–6, used by the in-app chat
  system prompt and the MCP server `instructions`; the plugin skill stays short
  and points to it, so the two never drift.

### In-app (Dalimil chat on Haiku, writing on the municipality's model)

- System prompt follows the workflow text; at the start of an empty chronicle
  it downloads missing public data, then checks the template.
- **Older chronicle**: the user attaches a file (or gives a link); a tool turns
  that upload into the municipality template via `processStyleReference`,
  removes the materials already extracted from that file, and Dalimil shows the
  chapters and a short style summary. The user can ask for changes (rename,
  add, remove chapters; "for this year only" vs "for all years").
- **Planning call** _(my call)_: one call to the writing model with all
  materials + template + style → proposed extra chapters (with the reason) and
  the missing information per chapter. Dalimil presents them, asks one
  question at a time, saves answers with `saveFacts`, and writes the agreed
  outline into the text. Rules-based coverage per chapter is not used.
- **Writer (b)**: per chapter one call with: style and rules, **all materials**
  (marked for prompt caching so later chapters reuse them), the outline, the
  text written so far, and "write chapter X with its subchapters". Chapters are
  written in order; progress events to the right column as today
  (generation-started / step / text / finished); a failed chapter is retried
  alone. Rewriting one chapter = the same call for that chapter. The facts the
  user gave are materials like any other.
- **Edits** (`writeSection` with instructions) stay as today.
- The old pipeline (rules sorting for writing, curator, cleaning, grading,
  related model-profile settings and scripts) is removed.

### Claude Code: tokens

- Table `api_tokens`: id, userId, name, tokenHash (SHA-256), display prefix,
  createdAt, lastUsedAt, revokedAt. Format `dlm_…`, 32+ random bytes.
- Every MCP and hook request: token → user → municipality from the database.
  No municipality → Czech error "finish the setup in the web app". Full access
  to the user's municipality.

### Claude Code: MCP server (`/api/mcp`)

Stateless streamable HTTP; `instructions` = the workflow text (+ for clients
that get it: call `record_exchange` after every reply). Tool names and schemas
are the builder's call; behaviour:

| Tool                                                                 | Behaviour                                                                                                                                                                                  |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `list_chronicles` / `create_chronicle`                               | Chronicles of the municipality; create one for a year.                                                                                                                                     |
| `open_chronicle`                                                     | Text, outline, version stamp, template, guide, conversation history as plain text (oldest first, trimmed from the start beyond a cap, with a note). Marks history as seen for this client. |
| `read_materials`                                                     | All materials for the year (shared core), paged, plus files uploaded in the app (id, name, note). Not sorted, not curated.                                                                 |
| `fetch_public_data`, `save_facts`, `extract_from_url`, `read_upload` | As the in-app tools.                                                                                                                                                                       |
| `save_template`                                                      | Chapters tree + style Claude derived from an older chronicle it read locally; validated, saved as the municipality template. Replacing an existing template needs the user's confirmation. |
| `set_chapters`                                                       | Takes the full agreed outline and writes it into the text (shared core rules), so a chapter dropped "for this year only" does not come back.                                               |
| `read_chronicle`                                                     | Current text or a chapter, with version stamp.                                                                                                                                             |
| `save_section` / `save_chronicle`                                    | Save finished Markdown for one chapter / the whole text; require the version stamp, refuse with "read it again" if it changed.                                                             |
| `add_document`                                                       | Text Claude extracted from a local file → a material (knowledge item with an origin for external tools).                                                                                   |
| `close_chronicle`                                                    | Ends pushing for this session.                                                                                                                                                             |
| `record_exchange`                                                    | Clients without the plugin only: user message + reply → appended; returns app messages added since this client last saw the conversation.                                                  |

Every tool call that changes or fetches something for a chronicle adds a short
Czech action note to the conversation; the server writes it, so it is accurate
for both recording paths. Notes are kept even when no reply push follows.

### Claude Code: plugin (`claude-code-plugin/`, marketplace at repo root)

- `plugin.json` `userConfig`: `token` (sensitive, required), `url` (required,
  no default until production exists – _builder check, my call_). MCP config: http, `${user_config.url}/api/mcp`,
  `Authorization: Bearer ${user_config.token}` and a plugin client header (so
  the server hides `record_exchange`).
- Skill `dalimil`: short; open the chronicle first and follow the server's
  workflow; read older chronicles and other files locally; ask before changing
  text; `close_chronicle` when the user moves on; open again when they return.
- Hooks (command hooks, `sh` + `curl` + `sed`; forward the hook input JSON, print
  the app's response JSON):
  - `PostToolUse` on `open_chronicle`: bind – local marker per `session_id` in
    `${CLAUDE_PLUGIN_DATA}` + bind call; also sends this turn's prompt (kept
    locally by the prompt hook) so the opening request is in the conversation.
  - `PostToolUse` on `close_chronicle`: remove the marker; on other Dalimil
    tools: refresh its time. `SessionStart` with `source: resume`: remove it.
  - `UserPromptSubmit`: always keep the prompt locally; **only with a live
    marker** send it and pass back `additionalContext` (unseen app messages).
  - `Stop`: only with a live marker, send `last_assistant_message`.
- A marker is live until `close_chronicle`, **2 hours without a Dalimil tool
  call**, or a session resume (Martin's B). No live marker → no network call.
  Accepted cost: a turn after expiry in which Claude did not reopen the
  chronicle is not pushed.
- Hook failures never block Claude Code (short timeouts).

### Claude Code: app side of the hooks

- `POST /api/claude-code/hooks` (token auth), dispatching on
  `hook_event_name`, answering in hook output format.
- Bound sessions table: session id, token id, chronicle id, cursor (last
  message seen). Prompt → user message appended (`source: claude-code`); Stop →
  assistant message with the reply and the action notes logged since the
  prompt. `record_exchange` cursor: per token and chronicle.

### Conversation and text in the app

- Pushed messages live in `chronicle_messages` with metadata saying where they
  came from and action notes as a data part; the chat labels them ("z Claude
  Code"); the in-app model sees them as plain text.
- `saveConversation` stops deleting and re-inserting the whole conversation
  (a push during a long in-app turn would be wiped); each side appends its own
  messages. `mergeIncomingMessage` rules stay.
- An open tab shows new messages and reloads the chronicle text when it regains
  focus (text only without unsaved edits). The editor's autosave sends the
  version stamp; on a mismatch it stops, says so in Czech, offers the new
  version and keeps the user's unsaved text.

## Build order _(my call)_

1. Shared core (materials, template read/write, outline, guide, workflow text).
2. Claude Code (tokens, MCP, plugin, hooks, conversation sync, app display,
   editor version check) – Martin can use it on his subscription without an
   API key.
3. In-app workflow (prompt, older-chronicle tool, planning call, new writer,
   removal of the old pipeline).

## Testing

- Unit tests: materials (year filter, budget, shortening note), template
  validation and defaults, outline rules (never removes written chapters),
  token lookup/revocation, each MCP tool incl. version check, hook endpoint
  (bind, prompt with/without binding, stop, cursor), pushed-message conversion
  and rendering, planner and writer with mock models (all materials in every
  chapter call, cache marking, one failed chapter retried alone).
- Hook scripts: shell test with sample hook JSON (no marker → no request; live
  marker → request with the token; expired marker → none).
- Real runs need consent: the in-app writer and planner spend the API key;
  Claude Code end to end spends Martin's subscription.

## Left to the builder

MCP library, tool names and schemas, materials budget and paging size,
history cap, how the template-from-upload tool asks for confirmation, the
token page layout and copy, the client header name, code shared between
in-app tools and MCP tools, hook script details, whether a failed push is
reported to the user, and which old pipeline files and scripts go.
