# Munipolis Adapter — Design Document

## Goal

Integrate Munipolis as a data source for chronicle generation. Munipolis is a Czech municipal communication platform — municipalities publish announcements (closures, events, council meetings, waste collection, etc.) that are valuable chronicle material.

## Data Source

**RSS feed**: `https://{slug}.munipolis.cz/rss`

- Standard RSS 2.0 format
- Each `<item>` has: `<title>`, `<description>` (HTML in CDATA), `<pubDate>`, `<link>`, `<guid>`
- Returns ~20-25 most recent posts (approx. 2 months of history)
- No public API available — RSS is the only reliable data source

### Example Item

```xml
<item>
  <title>Silnice směr Tetín</title>
  <description><![CDATA[<p>Dle aktuálních informací budou na silnici III/116 14
  směr Tetín zahájeny stavební práce až od úterý 17.03. 2026.</p>]]></description>
  <pubDate>Thu, 12 Mar 2026 08:55:24 +0100</pubDate>
  <link>https://obecsrbsko.munipolis.cz/nastenka/3590328</link>
  <guid isPermaLink="false">https://obecsrbsko.munipolis.cz/nastenka/3590328</guid>
</item>
```

## Architecture

Follows existing adapter pattern: thin adapter (metadata + validation) + use case (orchestration) + cron (scheduling).

### Components

1. **`MunipolisAdapter`** (`src/infrastructure/adapters/munipolis-adapter.ts`)
   - Implements `SourceAdapter`
   - `id: "munipolis"`, `supportsScheduled: true`, `requiresConfig: true`
   - `validate()` checks that `config.slug` is a non-empty string

2. **`MunipolisRssService`** (`src/infrastructure/munipolis/munipolis-rss-service.ts`)
   - Fetches and parses RSS feed using `rss-parser` library (already a dependency)
   - Strips HTML from `<description>` to plain text
   - Returns array of `{ title, content, date, url, guid }`

3. **`fetchMunipolis` use case** (`src/application/use-cases/fetch-munipolis.ts`)
   - Gets/creates `MunicipalitySource` with `adapterId: "munipolis"`
   - Calls `MunipolisRssService` to fetch RSS items
   - Deduplicates by `guid` hash (SHA256 of `"munipolis:" + guid`)
   - AI categorization of each new item (regex fallback, same as web crawler)
   - Creates `KnowledgeItem` per new announcement
   - Updates `lastFetchAt` on source

4. **Auto-fetch step** — add `"munipolis"` to the preparation auto-fetch flow
5. **Cron endpoint** — add Munipolis fetch to the existing cron route

### KnowledgeItem Mapping

| Field         | Value                                                        |
| ------------- | ------------------------------------------------------------ |
| `title`       | RSS `<title>` (max 200 chars)                                |
| `content`     | RSS `<description>` stripped of HTML                         |
| `type`        | `"event"`                                                    |
| `category`    | AI-assigned (zastupitelstvo, infrastruktura, socialni, etc.) |
| `sourceType`  | `"api"`                                                      |
| `sourceUrl`   | RSS `<link>`                                                 |
| `contentHash` | SHA256 of `"munipolis:" + guid`                              |
| `date`        | RSS `<pubDate>`                                              |
| `tags`        | `["munipolis"]`                                              |
| `metadata`    | `{ munipolisGuid: guid }`                                    |
| `confidence`  | `0.9`                                                        |

### Configuration

`MunicipalitySource.config`:

```json
{ "slug": "obecracice" }
```

Feed URL derived as: `https://${slug}.munipolis.cz/rss`

### Category Detection

Reuse existing AI categorization from the web crawler (`content-extractor-service-impl.ts`). If AI unavailable, regex fallback:

- `zastupitelstvo|zasedání|zastupitel` → `zastupitelstvo`
- `uzavírka|silnice|oprava|stavba` → `infrastruktura`
- `odpad|svoz|popelnice` → `zivotni_prostredi`
- `akce|ples|slavnost|koncert` → `kultura`
- Default: `ostatni`

### Cron Schedule

Daily fetch — add to existing `src/app/api/cron/crawl/route.ts` or create `src/app/api/cron/munipolis/route.ts`. Over time, this builds a complete archive of all municipality announcements.

## What NOT to Build

- No API client (API is not public)
- No web scraping of post detail pages (SPA-rendered, would need headless browser)
- No archive backfill (RSS only provides recent ~25 posts)
- No Munipolis-specific UI — items appear as standard KnowledgeItems
