# Public data at write time, materials only from the user

Design, 2026-12-10. Martin chose approach 2 (public data fetched when the
writer writes, never stored) and option B for the municipality website (read
each document once and keep its extracts as a cache).

## Why

Today every source ends up as a "material" (podklad), a `knowledge_items`
row: the user's files and facts, and also copies of public data the app
downloaded (Wikipedia events, ČHMÚ weather, ČSÚ population, elections, the
Monitor budget, Munipolis) and extracts from the municipality website. For
Račice 2024 that is ~110 items from the user's file, 112 Wikipedia events,
weather, elections, population, budget and 13 website items.

Martin: materials should be only what the user gave. Keeping copies of what
can be downloaded again is pointless. They clutter the materials on the
municipality page, Dalimil talks about "podklady" the user never made, and
the copies go stale. The rule that the writer uses only facts with a source
stays. It needs a source, not a stored copy.

## Goals

- **Materials (podklady)** are only what the user gave: uploaded files (`upload`),
  links the user gave (`external`, `extractFromUrl` and MCP `add_document`),
  facts and answers (`manual`, `question`) and facts Dalimil looked up on the
  internet in the conversation (`web`, see My calls).
- **Public data** (Wikipedia events of the year in Czechia and the world, ČHMÚ
  weather, ČSÚ population, election results, the Monitor budget, Munipolis)
  is downloaded when the writer, the planner or the second reader needs it,
  and never saved as items.
- **The municipality website** (crawled pages and the year's documents) is a
  cache: each document is read by the helper model once. Its extracts are
  kept and given to the writer. The extracts are neither shown nor talked
  about as materials. A document is read again only when it changed on the
  web.
- The writer, the planner and the second reader still see everything at once
  in one cached prefix: the user's materials, the website extracts, the
  municipality summary and the public data.

## Non-goals

- The writer does not search the internet itself.
- No new public sources.
- No change to how the user's files are read (`process-upload`) or to the
  year rule for the user's materials (`isMaterialOfYear`).

## Anti-goals

- A chapter must not lose a fact it has today only because the data moved:
  Počasí, Volby, Pohyb obyvatelstva, Hospodaření and the year's events have
  to be written as well as now.
- One source that is down must not stop the writing: the other chapters are
  written, and the chapter without data stays empty as today.
- No new place where Dalimil asks the user to fetch, check or manage data.

## Approaches

Where the writer gets what does not come from the user:

1. **Store as today.** Download ahead, save as materials. Works, but it is
   what Martin rejects.
2. **Fetch at write time (chosen by Martin).** The app downloads the public
   data when the writer needs it and passes it to the model without saving
   it. Costs: each write waits for the downloads, and a source that is down
   leaves its chapter without data for that write.
3. **From the model's memory.** The model writes national and world events
   itself. Nobody can check it, it knows nothing about the current year, and
   it knows nothing local like weather or population. Rejected.

For the municipality website, Martin chose **B (a cache of extracts)** over
**A (read the website at every write)**. A would add minutes and a helper
model call per document to every chapter rewrite.

## Design

### One loader for public data

A use case `loadPublicData(municipality, year)` returns the year's public
data as text blocks, one per source, plus the sources that failed or do not
apply:

- **Wikipedia:** the year's events in Czechia and the world.
- **Weather:** monthly summary from the municipality's ČHMÚ station.
- **Elections:** only in years with elections.
- **Budget:** needs the IČO.
- **Population:** needs the ČSÚ municipality code.
- **Munipolis:** needs the slug. It gives only the latest posts, so it
  applies only when the year is within ±2 years of today, as now.

The existing fetchers stop writing `knowledge_items`. Each of them returns
the formatted text of its own source. The text is what they put in `content`
today: one block per month of weather, a budget summary with the top
revenue and expenditure lines, and so on. The bulk downloads that serve
every municipality (Monitor, ČSÚ population) keep only what this
municipality needs.

The sources are fetched in parallel, each with a timeout. A failed source
is reported by name; the others are used.

**When a source fails (my call).** The loader retries once. A source that
still fails is named in the `VEŘEJNÁ DATA` block, and `writeChronicle`,
`writeSection` and `planChronicle` return the failed sources. Dalimil says
in one sentence which chapter stayed without data and why ("ČHMÚ teď
neodpovídá"). He offers a later retry with buttons. He never asks the user
for what a public source gives. The planner gets the same rule: it does
not turn a failed source into a question for the user. The next write
downloads again anyway.

Whether a source applies for the municipality and year is a pure function
over the municipality's data. It replaces `findMissingPublicSources`, which
today looks for stored items and deletes stale budget items as a side
effect. Nothing is "missing" any more. A source is available, not applicable
(no IČO, no election that year), or failed at this write.

### What the writer, planner and second reader get

`WritingPrefix` gets the public data next to the materials. The cached user
text part keeps one order, so all calls of one run share it:

1. the user's materials (`OD UŽIVATELE`, as today's material lines);
2. the website extracts (`WEB OBCE`);
3. the municipality summary (`O OBCI`);
4. the public data (`VEŘEJNÁ DATA`), one block per source with its name, and
   a line for each source that failed.

- `writeChronicle` loads the public data once per run, so every chapter and
  every second reader of that run reads the same cached prefix.
- `writeSection` and `planChronicle` load it per call.

The writer rules keep "only facts from the sources or the user". The
sources are now the three kinds above.

### Website as a cache

- The crawl and the year's documents keep writing `crawl` items. These
  items are the cache. They are given to the writer in the `WEB OBCE` block
  and are no longer listed or counted among the materials.
- The `website_documents` memory (`config.read`) is keyed by document URL
  and year, and holds the document's content hash. It is keyed by year
  because a document read for 2024 gives extracts for 2024 only; reading
  it again for 2025 must not delete them (my call).
- Already-read documents of the year are checked again at most once a day
  per municipality and year, on the first `readWebsiteDocuments` call that
  day (my call). Each such document is downloaded and hashed:
  - same hash: skipped without the model;
  - changed hash: that URL's extracts for that year are deleted and the
    document is read again.
- A document read before hashes existed gets its hash at its next check
  and is not read again.

### Chat

- `fetchPublicData` goes away, because there is nothing to download ahead.
- `searchMaterials` searches everything the writer sees: the user's
  materials, the website extracts and the public data. The public data comes
  through the loader and its cache. Dalimil thus looks where the writer
  looks before he asks the user. With `events` it lists the year's Czech
  and world events from the loader. There is no separate tool for public
  data (my call: fewer tools for the chat model).
- `getSources` counts the user's materials by origin, says how much of the
  website was read for the year, and lists which public sources apply. It
  does not download, so it says what the writer gets "if the source
  responds".
- The system prompt drops "Public data not downloaded yet". When a source
  does not apply for a reason the user can fix, the prompt says so: no IČO,
  or no ČSÚ code.
- The `chronicle-created` trigger asks for the website and its documents
  only.
- `removeFacts` is unchanged.

### Claude Code (MCP)

- `fetch_public_data` goes away.
- `read_materials` returns the user's materials, the website extracts and
  the public data, each under its own heading. Claude Code writes the
  chronicle itself and needs all three (my call: one read path, as in the
  chat).
- `CHRONICLE_WORKFLOW` is updated to match.

### Municipality page

- The materials section keeps two tabs: **Soubory a odkazy** and **Fakta**.
- The **Veřejná data** tab is removed. The municipality data section lists
  the public sources the writer uses, with what one needs: "Rozpočet: chybí
  IČO".
- The **Web obce** tab moves into the municipality data section as a
  status: what was read and when, and a button to read the website again.
  The list of extracts is not shown.

### Existing data

- A migration deletes every `api` knowledge item. That covers public data
  of all years and the undated items that context discovery made from
  Wikipedia: geography, nature, culture, transport and other. Nothing reads
  the undated items, because `isMaterialOfYear` drops them.
- Context discovery keeps setting `municipality.context` (the `O OBCI`
  summary), its codes and the ČHMÚ station. It stops creating items.

## My calls (Martin can change them)

- **Public data per run, not per chapter.** I told Martin each chapter
  would get only its own data. One block for the whole run keeps a single
  cached prefix for all chapters and the second reader, and needs no
  mapping from chapters to sources. Per chapter would need either the model
  asking for data through a tool, which is an extra round trip per chapter,
  or a fragile heading-to-source mapping. The block is about 15k
  characters, and cache reads make it cheap.
- **Facts found on the internet (`web`) stay among the facts.** Dalimil
  looked them up in the conversation for the user, and the writer has no
  other way to them, because it does not search the web.
- **The `O OBCI` summary stays.** It describes the municipality, not the
  year, and it is shown on the municipality card.
- **Short in-memory cache of downloads (24 h, per server process).** A
  series of rewrites then does not download the Monitor or ČSÚ bulk files
  every time. It is not stored anywhere and not visible.
- **The cron routes that store public data are removed:** weather, hydro,
  news and Munipolis. Nothing schedules them (there is no `vercel.json`),
  and storing is what this design ends. Hydro and news cannot be fetched
  for a past year, so they drop out. The crawl cron stays, because it
  refreshes the website cache.
- **The unused agent tools that write `api` items** (`agent-tools/fetch-*-tool.ts`)
  are deleted.

## Left to the builder

- The exact text format of each public data block and its order. It should
  read like today's item content.
- The timeout per source, within a minute.
- Whether the in-memory cache lives in the loader or in each client.
- The wording of the tool descriptions and the trigger. They follow
  `WORKFLOW_RULES` and say nothing about "podklady" to the user.
- Which tests to rewrite and which to drop. The map of affected code and
  tests is in the conversation of 2026-12-10. Each area must keep a test
  that pins its new behaviour.

## Docs

- `CLAUDE.md`: update the lines on the municipality page, materials of the
  year, public data, the chat tools, the workflow and the MCP tools.
- `docs/plans/2026-12-10-materials-as-chronicler-notes-design.md`: add one
  line at the top that points to this design for public data and the
  website.
