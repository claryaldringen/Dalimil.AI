# Chat Workspace — Design

Date: 2026-12-07 · Branch: `feature/chat-workspace`

## Intent

Replace the current dashboard + 4-step wizard (prepare → generate → edit) with a
workspace modelled on ChatGPT / claude.ai:

| Left column                                                          | Middle column                                         | Right column                                          |
| -------------------------------------------------------------------- | ----------------------------------------------------- | ----------------------------------------------------- |
| Chronicles ("topics", one per year/period), logged-in user at bottom | Chat with the AI that collects data, writes and edits | The chronicle itself, live-updated, directly editable |

AI runs on **API keys** through the existing provider registry and the
per-municipality model setting. Letting users spend their own Claude / ChatGPT
subscription is **deferred** (see Constraints) — the planned path is an MCP
server that users connect to their own Claude Code / claude.ai / Codex / ChatGPT.

## Constraints

- Anthropic's terms forbid third-party apps from offering Claude.ai login,
  routing requests through users' Free/Pro/Max plans, or holding their tokens
  (code.claude.com/docs/en/legal-and-compliance). A hosted Dalimil cannot run
  its in-app chat on a user's Claude subscription. The compliant route is the
  reverse: Dalimil exposes MCP, the user's own Claude client does the work.
- OpenAI "Sign in with ChatGPT" plan usage is open for open-source / locally
  hosted apps; hosted commercial apps go through a partner waitlist.
- Existing generation pipeline (curator → per-section writer → grading,
  `executeChronicleGeneration`) and the data adapters stay as they are.

## Goals

- Three-column workspace as above; chronicle list replaces dashboard + list page.
- One persisted chat per chronicle.
- From chat the AI can: show what data exists for the year, download public
  data (Wikipedia, ČHMÚ, ČSÚ elections & population, budget, Munipolis), save
  facts the user tells it, generate the whole chronicle or selected sections,
  read the chronicle, and rewrite a section on request.
- Right column updates live while the AI generates / edits; user can edit the
  markdown directly (autosave), change status, export (DOCX/TXT/MD/copy).

## Non-goals

- MCP server, subscription auth (next iteration).
- Multiple chats per chronicle, collaborative editing, mobile-first layout.
- Rewriting data adapters or the generation pipeline.

## Anti-goals

- Regenerating one section must never wipe the rest of the chronicle.
- The AI must not change the chronicle text unless the user asked for it.

## Approaches considered

- **A. Chat as orchestrator with tools (chosen).** One agent per chronicle;
  tools wrap existing use cases. Long generation runs inside a tool and streams
  progress to the right column as UI-message data parts. One mental model:
  "tell Dalimil what you want".
- **B. Chat for conversation, buttons for actions.** The wizard laid out in
  columns. Keeps two parallel ways of driving the app; less like ChatGPT.
- **C. Single agent writes the whole chronicle freely.** Simpler, but throws
  away the curator / multi-attempt grading that exists for quality.

## Design

### Routes & layout

- `(dashboard)/layout.tsx` → workspace shell: left `ChronicleSidebar` + content.
- `/` → redirect to the most recently updated chronicle, or an empty state with
  "Založit kroniku".
- `/chronicle/[id]` → `ChatPanel` (middle, flexible) + `ChronicleDocument`
  (right, ~45 %).
- `/events` (Podklady), `/municipality` (Obec), `/admin` (Uživatelé) stay and
  render in the content area; reached from the user menu at the bottom-left.
- Removed: dashboard page, `/chronicle` list, `/chronicle/new` wizard and its
  steps, the old entry-detail page, `/api/chronicle/prepare` (+ `auto-fetch`).

### Left column

Logo, "Nová kronika" button (dialog: year, default last year → creates entry
and navigates), list of chronicles sorted by year desc (title, year, status
dot, spinner while generating). Bottom: user block (initials, name,
municipality) → menu: Podklady, Obec, Uživatelé, Odhlásit se.

### Data

- New table `chronicle_messages`: `id` (UIMessage id, PK), `entry_id` (FK,
  cascade), `role`, `message` (jsonb UIMessage), `created_at`.
- Each chronicle gets a `chronicle_preparations` row on creation (existing
  `preparation_id`), reused as the curator cache across generations.

### Chat endpoint `POST /api/chronicle/entries/[id]/chat`

Client sends only the new user message; server loads history, appends, runs
`streamText` (municipality model, `stopWhen: stepCountIs(10)`), streams via
`createUIMessageStream`, persists all messages on finish.

Tools (wrapping existing code):

| Tool                | Does                                                                                                                     |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `getSources`        | Section coverage for the chronicle's year + which public sources are missing                                             |
| `fetchPublicData`   | Runs missing public-data fetchers (logic moved from auto-fetch route to a use case)                                      |
| `saveFacts`         | Existing save-knowledge-items tool                                                                                       |
| `extractFromUrl`    | Existing extract-from-url tool                                                                                           |
| `readChronicle`     | Outline (headings) of current text, optionally one section's text                                                        |
| `generateChronicle` | `executeChronicleGeneration` for all or selected sections; with a subset, result is merged into existing text by section |
| `rewriteSection`    | Replaces one section (by heading) with new markdown and saves                                                            |

Data parts streamed to the client (`data-chronicle`): generation progress
(current section, steps, streamed text) and `updated` (new full content).

### Right column

Header: title, status select, export menu, Náhled / Upravit toggle. Body:
rendered markdown (prose) or textarea with 1 s debounced autosave (existing
PATCH). While the AI generates: streamed draft shown, editing disabled. On
`updated` the document reloads from the server.

### Markdown section utilities (pure, unit-tested)

`listSections(markdown)`, `getSection(markdown, heading)`,
`replaceSection(markdown, heading, newBody)`, `mergeSections(existing, generated)`
— a section is a heading plus everything up to the next heading of the same or
higher level.

## Left to the builder

Prompt wording, visual details, exact progress UI.
