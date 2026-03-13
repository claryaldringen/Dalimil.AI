# Two-Agent Chronicle Generation — Design

## Goal

Split chronicle generation into two agents: a conversational Data Agent that prepares and validates data, and a Chronicle Writer that generates the text from clean, validated inputs.

## Architecture

### Overview

Chronicle generation becomes two steps in the wizard:

1. **Data preparation (Agent 1)** — conversational chat in the wizard. The Data Agent automatically fetches available sources, evaluates section coverage, asks the user for missing data (accepts text, URLs, uploaded documents), and produces a structured coverage report.

2. **Text generation (Agent 2)** — SSE stream as before, but the Chronicle Writer receives clean, validated data per section. Structured data (council members, weather, budget, elections) comes as JSON with instructions to write from data only. No boilerplate, no wrong-year items.

### Data flow

```
Wizard step 3 → useChat (Agent 1) → tool calls → DB (knowledge items)
                                                 → chronicle_preparations (coverage)
Wizard step 4 → SSE stream (Agent 2) → generated text → DB (chronicle entry)
```

## Agent 1 — Data Agent

**API route:** `/api/chronicle/prepare` — Vercel AI SDK route with `useChat`

**System prompt:** Agent receives municipality context (name, style profile, section tree) and instructions: go through sections, fetch what you can automatically, ask for the rest.

### Tool calls

| Tool                   | What it does                                                  | Trigger       |
| ---------------------- | ------------------------------------------------------------- | ------------- |
| `fetchWikipediaEvents` | Download world/national events from Wikipedia for target year | Automatic     |
| `fetchWeather`         | Download CHMU weather data                                    | Automatic     |
| `fetchElectionResults` | Download election results from CSU                            | Automatic     |
| `analyzeCrawledData`   | Scan crawled knowledge items, evaluate per-section coverage   | Automatic     |
| `extractFromUrl`       | Download and extract data from user-provided URL              | On request    |
| `processDocument`      | Process uploaded document (PDF/DOCX) via existing pipeline    | On request    |
| `saveKnowledgeItems`   | Save new/updated knowledge items to DB                        | Ongoing       |
| `getSectionCoverage`   | Return coverage summary: which sections have sufficient data  | On completion |

### Typical conversation flow

1. User opens step → Agent auto-calls `analyzeCrawledData`, `fetchWikipediaEvents`, `fetchWeather`
2. Agent: "I downloaded world events, weather, and election results. Council members from website. Missing: population changes, water infrastructure, municipal property. Do you have data for these?"
3. User: "Population data is here: [uploads PDF from registry]"
4. Agent calls `processDocument`, extracts data, saves
5. Agent: "Got births, deaths, and moves. Municipal property — do you have a list?"
6. User: "The municipality has an apartment, campsite, pub, shop, and forest"
7. Agent calls `saveKnowledgeItems`
8. Agent calls `getSectionCoverage`, displays summary
9. User: "Generate"

## Agent 2 — Chronicle Writer

Remains similar to current generation (SSE stream) with key input changes:

### Input per section

Each section receives a prepared bundle from Agent 1:

- `sectionId`, `sectionName`
- `items` — clean, relevant knowledge items (no boilerplate, target year only)
- `structuredData` — optional JSON for structured sections (weather, council, elections, budget)
- `dataQuality`: `"complete"` | `"partial"` | `"empty"`

### Prompt changes

- If section has `structuredData`: "You have exact data in JSON. Write them in chronicle style, do not invent any additional numbers/names/dates."
- If section has only `items`: works as today
- Empty sections are skipped — no "[Doplnit:]" placeholders

### What stays the same

- SSE streaming to frontend
- Writing style from style profile
- Section-by-section generation
- Output saved to chronicle entry in DB

## UI Integration

### Wizard steps

Current: Settings → Data Selection → Generation → Result

New: **Settings → Data Preparation (chat) → Generation → Result**

### Data Preparation step

- **Left panel:** Chat window (`useChat` hook) with Agent 1
- **Right panel:** Live coverage table — sections with status indicators (green/yellow/red), updates as Agent fetches data
- **Bottom bar:** "Generate chronicle" button (active after first coverage report), "Skip preparation" button (generate directly from existing data)
- **Input:** User can type text, drag/drop files, paste URLs — single chat input

### Generation step

- Same as current — SSE stream, section by section
- Receives data prepared by Agent 1 via `chronicle_preparations` record

### Removed

- Current "Data Selection" step (manual knowledge item selection) — replaced by Agent 1 conversation

## Data Model

### New table: `chronicle_preparations`

| Column            | Type      | Description                                                        |
| ----------------- | --------- | ------------------------------------------------------------------ |
| `id`              | uuid      | Primary key                                                        |
| `municipalityId`  | FK        | Municipality                                                       |
| `year`            | int       | Target chronicle year                                              |
| `userId`          | FK        | Who initiated                                                      |
| `sectionCoverage` | jsonb     | `{ sections: [{ id, name, status, itemCount, structuredData? }] }` |
| `chatHistory`     | jsonb     | Optional, for restoring conversation after refresh                 |
| `status`          | enum      | `in_progress` / `ready` / `generating`                             |
| `createdAt`       | timestamp |                                                                    |
| `updatedAt`       | timestamp |                                                                    |

### Existing tables — no changes

- `knowledge_items` — Agent 1 saves via `saveKnowledgeItems` tool
- `chronicle_entries` — Agent 2 writes output as before

### Step linking

- Agent 1 creates `chronicle_preparations` record at start
- Updates `sectionCoverage` as data comes in
- User clicks "Generate" → creates `chronicle_entry` linked to `preparation.id`
- Agent 2 reads `sectionCoverage` from preparation and generates accordingly
