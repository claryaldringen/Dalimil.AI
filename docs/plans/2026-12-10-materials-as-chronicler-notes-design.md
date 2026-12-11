# Materials as a chronicler's notes

> Public data and the municipality website changed later: see `docs/plans/2026-12-10-public-data-at-write-time-design.md`.

Short design, 2026-12-10. Martin approved the approach in the conversation:
"Zkusíme to jak navrhuješ."

## Why

Martin meant the materials (podklady) for what cannot easily be found on
the internet from public sources. Today they are a dump: Račice has 739 items
for 2024, among them:

- 278 rivers from a vodnistav.cz link;
- a procurement directive cut into 34 paragraph items, a night-quiet
  ordinance into 15;
- office hours, a post office's opening hours and items from 2026
  (budget measures, a Christmas tree lighting).

Dalimil and the writer take every item as a fact. The junk takes the writer's
budget (all materials go into one call per chapter, cut to fit) and misleads
the conversation.

Causes:

- The helper prompt (`process-document.ts`) asks for "VŠECHNY informace",
  "Neslučuj", "maximální detail". That suits an older chronicle, not a
  website or ordinances.
- Nothing asks whether an item belongs in the chronicle of the year.
- The year's materials (`filterItemsForYear`) take every undated item and
  two years on either side.
- The website crawl stores every content block of every page through a regex
  extractor (88 of its 103 Račice items have no date).

## Goals

- An item is what a chronicler would note about the year from the source:
  - what happened in the municipality;
  - what was decided;
  - the year's numbers.

  Each thing that happened is one item, with its names, numbers and dates.

- A regulation, directive or budget measure is one item: what it is, who
  approved it, when.
- Lists, directories, contacts, opening hours, general descriptions and
  other years give no item.
- From a source about the whole country or many municipalities, store only
  what concerns the municipality: from vodnistav.cz at most the Berounka.
- The year's materials are only the items of that year.

## Non-goals

- Dalimil weighing sources against each other (ČSÚ over the website).
  Martin agreed to start with the intake.
- Moving public data (ČSÚ, ČHMÚ, elections, the year's events from
  Wikipedia) out of the materials. The writer cannot search the internet,
  so it needs them there.

## Approaches

| Approach                                | What it means                                        | Trade-off                                                                                                                  |
| --------------------------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| **A. Stricter intake (chosen)**         | The helper writes a chronicler's notes for the year. | The source stays for details.                                                                                              |
| B. No materials                         | The writer reads the sources directly.               | Far more text per chapter, mostly about other things and years; more expensive and does not fit for a larger municipality. |
| C. Keep everything, filter when reading | Rank or filter the items when they are read.         | The junk stays in search and in the writer's budget; more logic in every reader.                                           |

Under A, the uploaded file's text stays readable (`readUpload`), and so do
the links of website documents and pages.

## Design

1. **Helper prompt.** `buildDocumentProcessingPrompt` gets the chronicle
   year and asks for a chronicler's notes about the municipality's year Y,
   with the goals above as its rules:
   - detail inside an item stays;
   - "nothing worth noting" is a valid answer (no items);
   - an item whose day is unknown but which belongs to year Y is still
     stored, and marked as being of year Y.

   `DocumentProcessorService.processDocument` takes the year. Every caller
   knows it from the chronicle it works for:
   - uploads in the chat;
   - `useChronicleContent`;
   - website documents;
   - linked pages.

2. **Year of an item.** Items from a year-scoped reading get
   `metadata.year`.

   _My call:_ `metadata` (jsonb) instead of a new column – no migration.

3. **Year's materials.** `filterItemsForYear` keeps:
   - items dated within the year, or whose range overlaps it;
   - undated items with `metadata.year` equal to the year;
   - undated facts from the user (`manual`, `question`).

   Everything else – other years and undated website blocks – stays out.

   This also applies to `findMissingPublicSources`, which uses the same
   filter: check that public data of the year is still recognised.

4. **Website crawl.** The regex blocks keep feeding the website summary.
   They count for a year only when dated in it (point 3 does that). No
   model call per page.
5. **Račice (local DB only).**
   - Delete the items from uploads, website documents and the vodnistav
     link, then read them again with the new rules.
   - Keep public data and the user's facts.
   - Report the counts before and after to Martin.

## Left to the builder

- The exact Czech wording of the helper prompt.
- Whether one prompt serves an older chronicle too. An older chronicle is
  already a chronicler's notes, so the same rules should keep its detail;
  check on Kronika2024.
- Tests:
  - the prompt carries the year and the rules;
  - `filterItemsForYear` covers the cases above;
  - every caller passes the year.
- Update `CLAUDE.md` where it describes the materials.
