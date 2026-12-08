# Claude Code integration – design

Status: draft for approval. Martin chose variant C and binding expiry B.
Builds on `2026-12-07-chat-workspace-design.md` (which deferred "MCP server,
subscription auth" to the next iteration) and `2026-12-07-chat-onboarding-design.md`.

## Intent

Some chroniclers already use Claude Code (or Codex, Cursor and similar tools).
They want two things:

1. **Use their own subscription** for the AI work instead of the app's API key.
2. **Not switch to the web app** more than needed – work on the chronicle from
   the tool they already have open.

So Dalimil exposes its chronicle tools to the user's own Claude Code. Claude
Code does the conversation _and_ writes the chronicle text on the user's
subscription; Dalimil only stores data and text. Claude Code also pushes the
conversation into the app, so the user can later continue the same chronicle
conversation in the web app with Dalimil (which then runs on the app's API key,
as today).

One conversation per chronicle, shared by both places. **Taking turns is
supported, working in both at the same time is not.**

## How it works for the user

1. In the web app (user menu → "Claude Code a další nástroje") the user creates
   a personal access token. The page shows it once, with the commands to copy:
   - Claude Code: add the marketplace and install the Dalimil plugin, which
     asks for the token (and the app URL, default `https://dalimilai.cz`).
   - Other tools: the MCP URL `<app>/api/mcp` and the `Authorization: Bearer`
     header.
2. In Claude Code the user says e.g. "pojďme pracovat na kronice 2025". Claude
   lists or creates the chronicle and opens it: it gets the chronicle text and
   the **whole conversation history** of that chronicle (what was said in the
   app and earlier in Claude Code).
3. While they work, every user prompt and every final Claude reply of that
   session is pushed into the chronicle's conversation, together with short
   notes of what Claude did through Dalimil's tools ("Zapsáno: Úvod",
   "Staženo: počasí z ČHMÚ").
4. If the user goes back to the same Claude Code session after working in the
   app, each new prompt brings along the app messages Claude has not seen yet.
5. In the web app the chronicle chat shows the Claude Code part of the
   conversation, labelled as coming from Claude Code, and Dalimil in the app
   can continue from it.

```
Vy · z Claude Code       Doplň do úvodu výročí 700 let.
Claude Code              Úvod jsem doplnil.
                         ✓ Zapsáno: Úvod
──────────────────────────────────────────────
Vy                       Přidej ještě fotky z oslav.
Dalimil                  …
```

## Goals

- MCP server in the app (`/api/mcp`, streamable HTTP) with the chronicle tools,
  authenticated by a personal access token; usable from Claude Code, Codex,
  Cursor and any MCP client that can send a bearer header.
- Claude Code plugin in this (public) repo: MCP connection, a skill with the
  working and writing rules, and hooks that push the conversation.
- Clients without the plugin push the conversation through an MCP tool that the
  model calls after each reply.
- Pushed messages are part of the chronicle conversation: shown in the app and
  read by the in-app Dalimil.
- Token management page in the app: create (shown once), list with last use,
  revoke.

## Non-goals

- The app sending anything to Claude Code (no polling by Claude Code, no
  Claude Code channels). The only app → Claude Code flow is the history on
  open and the "new app messages" attached to responses.
- Simultaneous work in the app and Claude Code on one chronicle.
- OAuth, and with it claude.ai / Claude Desktop custom connectors (later).
- Registration and the first municipality setup from Claude Code – they stay in
  the web app (one-time, a few minutes).
- Moving the app's background AI work to the subscription: website crawl,
  municipality context discovery, reading files uploaded _in the app_, and the
  in-app chat keep using the API key.
- Uploading binary files from Claude Code. Claude Code reads local files itself
  and saves what matters as text.
- The Claude Code plugin on Windows in v1 (its hooks need `sh`). _(Builder
  check – my call:)_ the token page tells Windows users to connect Claude Code
  the generic way (MCP URL + header), which gets `record_exchange`, so the
  conversation still reaches the app.

## Anti-goals

- **Nothing from a Claude Code session that has not opened a chronicle may
  leave the user's machine.** The plugin is installed for all sessions; a
  coding session must never send prompts, replies, paths or session ids to
  Dalimil. The check is local.
- The AI must not change the chronicle text unless the user asked for it
  (inherited).
- Saving text in one place must not silently overwrite changes made in the
  other: neither Claude Code over the app, nor an app tab left open over what
  Claude Code saved.
- Concurrent use must not corrupt or lose messages – messages are only
  appended, in server time order.
- A token is a secret: stored hashed, shown once, never logged.

## Constraints

- Anthropic terms: a user signing in to the unmodified Claude Code with their
  own subscription is allowed; an app must not route requests through users'
  plans on their behalf. Here the user's own Claude Code calls Dalimil, the app
  never drives it – compliant.
- Hooks facts (code.claude.com/docs/en/hooks, plugins/manifest-reference):
  - `UserPromptSubmit` input has `session_id`, `prompt`, `cwd`,
    `transcript_path`; it can add context via
    `{"hookSpecificOutput":{"hookEventName":"UserPromptSubmit","additionalContext":"…"}}`.
    Its default timeout is 30 s.
  - `Stop` fires per turn and has `last_assistant_message`; use it instead of
    reading the transcript (written asynchronously).
  - `PostToolUse` fires after a tool call with `tool_name`, `tool_input`,
    `tool_response`, `session_id`.
  - Plugin `userConfig` (with `sensitive: true`) prompts for values on enable;
    `${user_config.KEY}` works in the plugin's MCP config; command hooks get
    `CLAUDE_PLUGIN_OPTION_<KEY>` env vars. `${CLAUDE_PLUGIN_DATA}` is a
    persistent per-plugin directory.
  - Claude Code sends **no session id to MCP servers**; tying MCP calls to a
    session must go through the hooks.
  - The native Claude Code installer brings no Node or Python. Hooks may rely
    only on `sh`, `curl`, `sed` (macOS, Linux).
- The repo is public, so `/plugin marketplace add claryaldringen/Dalimil.AI`
  works for anyone without credentials.
- The app must be reachable from the user's machine. For Martin locally
  `http://localhost:3007` works; production hosting is out of scope here.
- The chronicle tools that run without server-side AI and can be exposed as
  they are: `getSources`, `fetchPublicData`, `saveFacts`, `extractFromUrl`,
  `readUpload`, `readChronicle`. `generateChronicle` (curator → writer →
  grading pipeline, Sonnet) and `writeSection` (Sonnet writes from
  instructions) call the API and are **not** exposed; MCP gets tools that save
  finished text instead.

## Approaches considered

How the conversation gets into the app:

- **A. The model records it.** After each reply Claude calls a tool with the
  user message and its reply. Works in any MCP client; the model may forget or
  paraphrase, and writing the reply twice costs time and subscription quota.
- **B. Claude Code plugin with hooks.** Hooks push the exact prompt and reply;
  the prompt hook also injects new app messages. Exact and free, but Claude
  Code only.
- **C. B for Claude Code, A for everything else (chosen).** Plugin connections
  are recognised (a client header set in the plugin's MCP config) and do not
  get the recording tool; other clients do. Covers everything at the cost of two
  recording paths.

Authentication: **personal access token** (chosen) – simple, works in every
MCP client that takes a header. OAuth would add claude.ai / Claude Desktop but
needs an authorization server; later.

Earlier ideas dropped by Martin: Claude Code polling the app for new messages
(`/loop`) and Claude Code channels (push into a running session; research
preview, local process, Claude Code only). Both served "answer in the app via
Claude Code", which Martin replaced by "push only, take turns".

## Design

### Tokens

- Table `api_tokens`: id, userId, name, tokenHash (SHA-256), display prefix,
  createdAt, lastUsedAt, revokedAt.
- Token format with a recognisable prefix (e.g. `dlm_…`), 32+ random bytes.
- Every MCP and hook request resolves token → user → municipality (from the
  database, not the session). No municipality → a Czech error saying to finish
  the setup in the web app.
- A token acts as its user with full access to the user's municipality (all
  authenticated users have full access).

### MCP server (`/api/mcp`)

Stateless streamable HTTP. Server `instructions` describe the workflow: open a
chronicle first; the rules for writing; for clients that get it, call
`record_exchange` after every reply.

Tools (names are the builder's call; behaviour is fixed):

| Tool                | Behaviour                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_chronicles`   | Chronicles of the user's municipality: id, year, title, status.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `create_chronicle`  | New chronicle for a year (same rules as the app).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `open_chronicle`    | Chronicle text, its sections, a version stamp, the writing guide and the conversation history as plain text (oldest first; trimmed from the start beyond a size cap with a note). Marks the history as seen for this client.                                                                                                                                                                                                                                                                                                                          |
| `get_sources`       | As the in-app tool (coverage per section).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `read_sources`      | The source materials themselves, per chronicle section, paged by size: what Claude Code writes from. Uses the existing deterministic mapping (`mapItemsToSections`, no server AI). When the app already has a curator result for exactly these items (`preparation.curatedData` with a matching `itemsHash`), returns that instead. Also lists files uploaded in the app (id, name, note) for `read_upload`. _(Builder check – my call: the server never runs the curator for MCP clients, because that would spend the API key against the intent.)_ |
| `fetch_public_data` | As the in-app tool (may take minutes).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `save_facts`        | As the in-app tool.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `extract_from_url`  | As the in-app tool.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `read_upload`       | Text of a file uploaded in the app, as the in-app tool.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `read_chronicle`    | Current text (or a section) and version stamp.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `save_section`      | Replace or add one section with finished Markdown (heading + text). Requires the version stamp; if the chronicle changed since, refuses with "read it again".                                                                                                                                                                                                                                                                                                                                                                                         |
| `save_chronicle`    | Replace the whole text; same version check. Meant for the first full draft.                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `add_document`      | Save text Claude extracted from a local file (title, text, optional date) as a source (knowledge item, source type for external tools).                                                                                                                                                                                                                                                                                                                                                                                                               |
| `close_chronicle`   | Ends pushing of this session to the chronicle (see hooks).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `record_exchange`   | Only for clients without the plugin: user message + reply → appended; returns app messages added since this client last saw the conversation.                                                                                                                                                                                                                                                                                                                                                                                                         |

The writing guide returned by `open_chronicle` is built from the rules the
server-side writer uses today plus the municipality's `chronicleStyleText`, so
text from Claude Code reads like text from the app.

Every tool call that changes or fetches something for a chronicle adds a short
Czech action note to the conversation ("Zapsáno: Úvod", "Staženo: počasí z
ČHMÚ"). The server, not the client, writes these notes, so they are accurate
for both paths.

### Plugin (`claude-code-plugin/` in this repo, marketplace at repo root)

- `plugin.json` with `userConfig`: `token` (sensitive, required), `url`
  (default `https://dalimilai.cz`).
- MCP config: http transport, `${user_config.url}/api/mcp`, headers
  `Authorization: Bearer ${user_config.token}` and the plugin client header.
- Skill `dalimil`: how to work on a chronicle (open first; ask before changing
  text; write in the chronicle's style; read files locally and save what
  matters with `add_document`; `close_chronicle` when the user moves on).
- Hooks (command hooks, `sh` + `curl` + `sed` only; each forwards the hook's
  input JSON to the app and prints the app's response JSON):
  - `PostToolUse` on `open_chronicle`: binds this session to the chronicle –
    a local marker in `${CLAUDE_PLUGIN_DATA}` and a bind call to the app.
    Also sends the prompt of the current turn (kept locally by the prompt hook)
    so the opening request is part of the conversation.
  - `PostToolUse` on `close_chronicle`: removes the marker.
  - `PostToolUse` on any other Dalimil tool: refreshes the marker's time.
  - `SessionStart` with `source: resume`: removes the marker.
  - `UserPromptSubmit`: always keeps the prompt locally for the bind case;
    **only if the session has a live marker**, sends it to the app and passes the
    app's `additionalContext` (app messages Claude has not seen) back.
  - `Stop`: only with a live marker, sends `last_assistant_message`.
- Sessions without a live marker make no network call at all.
- **When pushing stops (Martin chose B):** a marker is live until
  `close_chronicle`, until **2 hours pass without any Dalimil tool call**, or
  until the session is resumed (`--resume` / `--continue`). Expiry is checked
  locally by the hooks. The skill tells Claude to call `close_chronicle` when
  the user moves to another topic and to open the chronicle again whenever the
  user comes back to it – which also brings the app messages added meanwhile.
  Accepted cost: a turn in which Claude did not re-open the chronicle after
  expiry is not pushed. Rejected alternative (A): only `close_chronicle` ends
  it – if Claude forgets, unrelated conversation leaks into the chronicle
  conversation that colleagues see.
- Hook failures never block Claude Code (short timeouts; an unreachable app
  just means the message is not pushed). Whether the plugin should tell the
  user that pushing failed is the builder's call.

### App side of the hooks

- `POST /api/claude-code/hooks` (token auth), dispatching on
  `hook_event_name`; answers in the hook output format.
- Table for bound sessions: session id, token id, chronicle id, last seen
  message position (the cursor for "what is new in the app").
- Prompt → user message appended (`source: claude-code`). Stop → assistant
  message appended with the reply text and the action notes logged since the
  prompt.
- Cursor for `record_exchange` clients: per token and chronicle.

### Conversation in the app

- Pushed messages are stored in `chronicle_messages` like any other, with
  message metadata saying where they came from (`claude-code`, or the MCP
  client name) and action notes as a data part.
- The chat panel labels them ("z Claude Code") and shows the notes.
- The in-app model sees them as plain text: user text, Claude's reply, and the
  notes as one short line.
- An app tab left open while the user worked in Claude Code shows the new
  messages at the latest when the tab regains focus, before the user types.
- `saveConversation` today deletes and re-inserts the whole conversation; it
  must stop doing that, or a push arriving during a long in-app turn is wiped.
  Pushed messages are appended; the in-app turn saves only its own messages.

### Chronicle text in the app _(builder check – my call)_

- The open chronicle reloads its text when the tab regains focus, unless the
  user has unsaved edits.
- The editor's autosave sends the version stamp. If the text changed meanwhile
  (e.g. from Claude Code), autosave stops, the editor says so in Czech and
  offers to load the new version, and the user's unsaved text stays available
  so nothing is lost.
- `mergeIncomingMessage` rules stay valid: the client still sends only its new
  message; the server history already contains the pushed ones.

## Testing

- Unit tests for token hashing/lookup and revocation, each MCP tool (including
  the version check), the hook endpoint (bind, prompt with/without binding,
  stop, cursor), the conversion of pushed messages for the in-app model, and
  the chat panel rendering of pushed messages.
- Hook scripts: a shell test with sample hook JSON (no marker → no request;
  marker → request with the token header).
- End to end with Martin's own Claude Code against `localhost:3007` – this uses
  his subscription, so it runs only with his consent.

## Left to the builder

MCP library (`@modelcontextprotocol/sdk` or `mcp-handler`), tool names and
schemas, history size cap, the token page layout and copy, the client header
name, how much in-app chat tool code is shared with the MCP tools, the hook
scripts' details, and whether a failed push is reported to the user.
