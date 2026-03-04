# Dalimil.AI — Knowledge Pipeline Design

## Problem

Current architecture only crawls the municipality homepage. Chronicle writers need data from many sources (uploaded documents, weather APIs, national news, transport info, social media, previous chronicles). The app should automate the boring mechanical work and let the chronicler focus on local context and personal perspective.

## Architecture: Pipeline-First

Core system is a data pipeline with pluggable source adapters:

```
[Sources] → Ingest → Normalize → Enrich (AI) → Store → Generate → Export
```

Each source is an adapter with a unified interface. Data flows continuously into a single store of normalized "knowledge items". Chronicle generation draws from this store.

---

## 1. Data Model — Knowledge Items

Universal unit of information replacing the current `SourceEvent`:

```
KnowledgeItem {
  id
  municipalityId

  // What it is
  title: string
  content: string | null              // full text or summary
  type: "event" | "fact" | "statistic" | "document_excerpt" | "weather" | "transport"
  category: EventCategory | null      // kultura, sport, zastupitelstvo...

  // Where it came from
  sourceType: "crawl" | "upload" | "api" | "manual" | "question"
  sourceId: string | null             // FK to specific source (crawl job, upload, api fetch...)
  sourceUrl: string | null
  contentHash: string | null          // deduplication

  // When it happened
  date: Date | null
  dateEnd: Date | null                // for ranges (road closure from-to, 3-day festival...)

  // Quality and status
  confidence: number                  // 0-1, AI confidence (auto-extraction low, manual 1.0)
  verified: boolean                   // chronicler confirmed
  relevance: number                   // 0-1, relevance for chronicle

  // Metadata
  tags: string[]
  metadata: jsonb                     // free structure for source-specific data

  createdAt, updatedAt
}
```

Migration: `SourceEvent` becomes a special case of `KnowledgeItem` with `type: "event"`.

---

## 2. Source Adapters

Each data source is a `SourceAdapter` with a unified interface:

```typescript
interface SourceAdapter {
  id: string; // "web_crawl", "chmu_weather"...
  name: string; // "Webový crawler", "Počasí ČHMÚ"...
  supportsScheduled: boolean;
  supportsOnDemand: boolean;
  requiresConfig: boolean;

  fetch(config: jsonb, since?: Date): Promise<KnowledgeItem[]>;
  validate(config: jsonb): Promise<boolean>;
}
```

### Adapters by implementation priority

| #   | Adapter           | Data Source                              | Item Types              |
| --- | ----------------- | ---------------------------------------- | ----------------------- |
| 1   | `document_upload` | Uploaded files (PDF, DOCX, scans...)     | document_excerpt, event |
| 2   | `web_crawl`       | Municipality website (exists)            | event                   |
| 3   | `chmu_weather`    | ČHMÚ API — historical weather            | weather, statistic      |
| 4   | `chmu_hydro`      | ČHMÚ — water levels, flood alerts        | fact, statistic         |
| 5   | `ctk_news`        | ČTK / public news                        | event, fact             |
| 6   | `regional_web`    | Regional/district websites               | event                   |
| 7   | `transport_info`  | ŘSD road closures, SŽDC rail disruptions | transport, fact         |
| 8   | `facebook_page`   | Municipality Facebook (Graph API)        | event                   |
| 9   | `imunis`          | iMunis — council sessions, resolutions   | event, document_excerpt |

### Per-municipality configuration

```
MunicipalitySource {
  municipalityId
  adapterId: string           // "chmu_weather"
  enabled: boolean
  config: jsonb               // {"stationId": "P1PRUZ01", "river": "Vltava"}
  schedule: string | null     // cron expression
  lastFetchAt
}
```

Basic adapters (web_crawl, chmu_weather) activate automatically during onboarding.

---

## 3. Document Processing Pipeline

Three-step pipeline for uploaded documents:

### Step 1: Extraction (file → text)

| File Type         | Strategy                                          |
| ----------------- | ------------------------------------------------- |
| PDF (digital)     | Text parsing (pdf-parse / pdfjs)                  |
| PDF (scanned)     | OCR / vision model (provider-agnostic via AI SDK) |
| DOCX              | XML parsing (mammoth.js)                          |
| XLSX              | Table parsing (SheetJS)                           |
| Images (JPG, PNG) | Vision model                                      |
| Plaintext, email  | Direct use                                        |

Scanned PDF detection: if pdf-parse returns empty/very short text → fallback to vision model.

OCR/vision implementation is provider-agnostic — works with Claude, GPT-4o, or local Ollama models via the existing provider registry.

### Step 2: AI Processing (text → knowledge items)

AI receives extracted text + metadata and:

1. Classifies document type (council minutes, decree, invitation, chronicle...)
2. Extracts items — one document can produce 1-50 knowledge items
3. For each item: title, content, date, category, type
4. Assigns confidence score per extraction

For old chronicles: instead of event extraction → **style analysis** (tone, vocabulary, sentence length, typical phrases). Output stored as `StyleProfile` on municipality.

### Step 3: Storage + Review

- Items saved with confidence score
- Low confidence → offered to chronicler for review
- High confidence → straight to knowledge base

### Upload model

```
Upload {
  id
  municipalityId
  fileName, fileSize, mimeType
  storagePath                  // Vercel Blob / S3 / R2 path
  status: "processing" | "completed" | "failed"
  documentType: string | null  // AI-detected: "zastupitelstvo_zapis", "kronika"...
  extractedText: text | null
  itemsCreated: number
  uploadedBy
  createdAt
}
```

---

## 4. Chronicle Generation — Wizard + Q&A

### Wizard flow

```
1. Select period     → "Which period?" (year, quarter, month, custom range)
2. Review data       → AI shows collected items summary.
                       Chronicler can: upload more documents, remove irrelevant items.
3. Q&A questions     → AI asks 5-15 questions based on gap analysis:
                       Facts: "Road reconstruction in June — do you know the cost?"
                       Context: "Wine festival — how would you rate the atmosphere?"
                       Choice: "Include EU election results in detail, or just mention?"
4. Generate draft    → AI generates chronicle draft using knowledge items + style profile
5. Review + iterate  → Chronicler reads, can: approve / edit / request rewrite of sections
6. Export            → Word / PDF / Markdown download
```

### Style Profile

If municipality uploaded previous chronicles, AI derives:

- Preferred entry length
- Tone (formal vs. readable)
- Typical phrases and patterns
- Structure (chronological vs. thematic)

Stored as `StyleProfile` on municipality. Default chronicler style used when no previous chronicle exists.

### Q&A Mechanism

AI generates questions via gap analysis:

1. Reviews knowledge items for the period
2. Identifies gaps — events without details, incomplete data, missing context
3. Compares with typical chronicle template
4. Generates 5-15 questions sorted by importance

Chronicler answers in text. Each answer stored as `KnowledgeItem` with `sourceType: "question"`, `confidence: 1.0`.

---

## 5. Job Queue + Background Processing

### Strategy: Vercel-native first, migrate if needed

- **Cron jobs** trigger adapters on schedule (weather daily, web crawl daily, news 2x daily...)
- **`after()`** for on-demand jobs (upload processing, manual crawl)
- **Progress tracking** via DB polling (existing pattern from crawler)

If/when Vercel function timeouts become a problem (especially document processing), migrate to **Inngest** (serverless, runs on Vercel, declarative step functions).

Adapter interface stays clean — job orchestration is an infrastructure concern, not a domain concern.

---

## 6. File Storage

Start with **Vercel Blob** (zero-config, native integration). Abstract behind `FileStorageService` interface for future migration to R2/S3 if moving to VPS.

---

## 7. System Overview

```
┌─────────────────────────────────────────────┐
│                   UI Layer                   │
│  Onboarding Wizard │ Chronicle Wizard │ Upload│
│  Dashboard │ Knowledge Browser │ Settings    │
└──────────────┬──────────────────────────────┘
               │
┌──────────────▼──────────────────────────────┐
│              Application Layer               │
│  GenerateChronicle │ ProcessUpload │ AskQ&A  │
│  StartCrawl │ FetchWeather │ ReviewItems     │
└──────────────┬──────────────────────────────┘
               │
┌──────────────▼──────────────────────────────┐
│              Domain Layer                    │
│  KnowledgeItem │ StyleProfile │ Municipality │
│  SourceAdapter(interface) │ ChronicleDoc     │
└──────────────┬──────────────────────────────┘
               │
┌──────────────▼──────────────────────────────┐
│           Infrastructure Layer               │
│  Adapters: WebCrawl│Upload│CHMU│CTK│FB│...   │
│  AI: Categorizer│Extractor│Generator│Q&A     │
│  DB: Drizzle/PG │ Files: Vercel Blob         │
│  Jobs: after() + Cron                        │
└─────────────────────────────────────────────┘
```

### Migration from current state

- `SourceEvent` → migrates to `KnowledgeItem` (add fields, rename table)
- `CrawlJob` + `CrawledPage` → stay, specific to web_crawl adapter
- Existing crawler → becomes first `SourceAdapter` implementation
- Container → extends with new services and adapters
- Onboarding → stays, additionally activates basic adapters

---

## 8. Pricing Model Implications

Continuous data collection = cheaper processing:

- Incremental fetches (smaller batches, cheaper AI calls)
- Content caching and deduplication (contentHash)
- Pre-processing with cheaper models, final generation with better models
- Background scheduling during off-peak hours

Last-minute burst = expensive:

- All data fetched and processed at once
- No caching benefit
- Priority processing needed

Architecture supports this naturally — adapters track `lastFetchAt` and process incrementally.

---

## Decisions

| Decision          | Choice                                   | Rationale                                             |
| ----------------- | ---------------------------------------- | ----------------------------------------------------- |
| Core architecture | Pipeline-first with adapter pattern      | Many sources, continuous collection, clean interfaces |
| Primary data unit | KnowledgeItem (replaces SourceEvent)     | Universal, supports all source types                  |
| Document OCR      | Provider-agnostic via AI SDK             | Swap between Claude vision, GPT-4o, Ollama freely     |
| Job queue         | Vercel-native first (after + cron)       | Zero new infra, migrate to Inngest when needed        |
| File storage      | Vercel Blob, abstracted behind interface | Simple start, swappable                               |
| Hosting           | Vercel primary, VPS fallback             | Serverless first, add infra only when needed          |
| AI provider       | Provider-agnostic (existing registry)    | Ollama for dev, Claude/GPT for prod                   |
