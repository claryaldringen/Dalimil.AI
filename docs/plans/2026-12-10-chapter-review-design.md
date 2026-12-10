# A second reader for every chapter

Design, 2026-12-10. Martin chose approach C in the conversation, and a
Claude Sonnet reviewer in a fresh context, over Opus and over OpenAI
(Design 2).

## Why

The writer is blind to its own mistakes. Martin works the same way outside
the app: what Claude.ai writes, he gives Gemini to find what does not add up.
Claude Code does it with code, too: a fresh reviewer reads what was just
written.

This is a review in general, not a check against the materials. A careful
reader stops at:

- contradictions inside a chapter and between chapters;
- things that cannot be right, such as the 2024 budget approved in December
  2024 (Račice, `Kronika2024.docx.pdf` says it that way);
- awkward or unclear sentences;
- Czech spelling, grammar and typography.

Today nobody reads the text after the writer. Dalimil gets the new text and
retells it.

## Goals

- Every chapter or section the app's writer produces is read by a second
  model before Dalimil talks about it:
  - in `writeChronicle`, every chapter it writes;
  - in `writeSection`, the section it writes.
- What is clear gets fixed without asking:
  - a typo, a grammar or typography mistake;
  - an awkward sentence;
  - a contradiction or a wrong number, date or name whose right form the
    materials or the rest of the chronicle make clear.
- What only the user can know becomes a question that Dalimil asks, one at a
  time:
  - something implausible that the materials state the same way (an error in
    the source);
  - two sources that disagree, where the reviewer cannot tell which is right.
- Dalimil tells the user in a sentence what was corrected and asks the
  questions.

## Non-goals

- A line-by-line check of every claim against the materials.
- Reviewing text the user typed in the editor, or a review on request
  ("zkontroluj kroniku"). That can reuse this later.
- Text written from Claude Code over MCP: there the app calls no model.
  Claude Code can run its own reviewer.
- A loop of review, fix, review again. The fixes are small replacements (see
  Design 3), so one review is enough.
- Deterministic typography rules (non-breaking spaces and so on) outside the
  model.

## Anti-goals

- The reviewer "fixes" a fact the user told Dalimil. The user's facts and
  wishes win.
- A review that holds up every chapter by minutes, or doubles the writing
  time of the whole chronicle.
- A flood of questions after "napiš kroniku". The user gets the few that
  matter.
- The user hears about tools or materials. `WORKFLOW_RULES.talkAboutTheYear`
  still applies: Dalimil talks about the year and the chronicle.

## Approaches

| Approach                                         | What happens with the findings                                              | Trade-off                                                                                                                                              |
| ------------------------------------------------ | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A. Fix everything                                | The writer rewrites the chapter by the findings; Dalimil says what changed. | Fast, but a false finding silently changes a correct fact.                                                                                             |
| B. Only show                                     | Dalimil lists the findings and asks what to do.                             | The user keeps control, but every chapter adds a round of questions – too many for a whole chronicle.                                                  |
| **C. Fix the clear ones, ask the rest (chosen)** | Clear mistakes are fixed; what only the user knows becomes a question.      | Matches how Dalimil already works: it asks only what only the user knows. The reviewer has to tell the two kinds apart, so its rules must be explicit. |

## Design

1. **What the reviewer reads.**
   - The new chapter or section.
   - The rest of the chronicle as it is now, for contradictions between
     chapters.
   - The materials of the year (the writer's prefix: guide and materials).
     The reviewer uses them only to tell a writer's mistake from a mistake
     in the source, not to check every claim.
   - The user's wishes and facts for this writing (`instructions`, `facts`
     of `writeSection`). They are true by definition.

2. **Which model.** Always Claude Sonnet (`anthropic:claude-sonnet-5-5`),
   in a fresh call with the reviewer's role. Claude Code's reviewer subagents
   use the same model as the writer, too: the independence comes from the
   fresh context and the role. Reviewing is easier than writing, so Sonnet
   is enough.

   Martin chose this over:
   - a reviewer from OpenAI, as he uses Gemini outside the app:
     - the materials, with names from council minutes, would go to a second
       provider;
     - GPT-4o is older and weaker than the writer, and its context is small
       for the materials;
   - Claude Opus. A review reads the same ~30k tokens of materials as the
     writer, and at list prices it would cost about as much as writing with
     Opus. Per chronicle of ~15 chapters, without thinking tokens:

     | Writing and review     | Cost   |
     | ---------------------- | ------ |
     | Sonnet, no review      | ~$0.70 |
     | Sonnet + Sonnet review | ~$1.15 |
     | Opus, no review        | ~$1.45 |
     | Sonnet + Opus review   | ~$1.75 |

   **Shared cache.** The reviewer's messages start exactly like the writer's:
   - the same system message with the guide;
   - the same materials part, marked for caching.

   Its role and rules come in the task part, after the materials. When the
   municipality writes with Sonnet (the default), the review reads the
   materials from the writer's cache. The reviewer keeps the writer's
   thinking and effort settings (the defaults), which would otherwise
   invalidate the cache.

   _To check on the real API:_ `cache_read_input_tokens` of a review. A test
   pins the request (system and cached materials part equal to the writer's,
   no tools or output format), but only the API shows the cache hit.

   _My call:_ a failed review is not repeated on another model. The AI SDK
   already retries transient errors (`maxRetries` 2); after that, the
   chapter stays as the writer wrote it.

3. **What the reviewer returns.** JSON in plain text, which code parses and
   validates (`parseJsonAnswer`, as `planChronicle`), at most 10 findings per
   chapter. Not a structured output: on `@ai-sdk/anthropic` 3.0, Sonnet 5.5
   either refuses it with a 400 (a forced JSON tool) or, with
   `output_config.format`, gets a different prompt, which breaks the shared
   cache. The findings:
   - `fix`: the exact passage from the chapter (`quote`), its replacement and
     a short reason in Czech;
   - `question`: a question to the user in Czech, with the passage it is
     about.

   _My call:_ fixes are exact replacements of passages, applied by code, not
   a new writing of the chapter. A rewrite could bring new mistakes and
   would need another review. A `quote` that is not found exactly once in
   the chapter is dropped.

4. **When it runs.**
   - `writeSection`: after the writer, before the section is saved. The tool
     returns the corrected text, the fixes (reasons) and the questions.
   - `writeChronicle`: the review of a chapter runs while the next chapter
     is being written, so the whole chronicle takes about one review longer.
     The fixes are applied to the chapter in the current text (re-read, as
     the writing already does) and sent as `content-updated`. The result
     gets the fixes and questions per chapter.
   - When the review fails or times out, the chapter stays as the writer
     wrote it; the result says that it was not reviewed (and the server logs
     why). Writing never fails because of the review.
   - Aborting the writing drops the reviews still running.

   _My calls:_
   - In `writeSection` the reviewer gets the rest of the chronicle with the
     new section in place, so the old version of the same section is not
     taken for a contradiction.
   - Saving a chapter's fixes and saving the next chapter are serialized, so
     neither overwrites the other.
   - Applying fixes while the next chapter streams must not wipe its live
     text: `content-updated` clears the live chapter in
     `src/components/workspace/generation-state.ts` today. The fixes get
     their own event or the reducer keeps the live chapter.
   - The time limit of a review allows for simulated answers, which take
     minutes.

5. **What Dalimil says.** The tool descriptions of `writeChronicle` and
   `writeSection` tell Dalimil:
   - to say in one sentence what was corrected, in the user's terms (e.g.
     "opravil jsem překlep v názvu vyhlášky a datum zasedání");
   - to ask the questions one at a time, the most important first, and after
     "napiš kroniku" at most three, then offer the rest.

   The answer to a question goes the usual way: Dalimil saves it as a fact
   (`saveFacts`) and, if the user agrees, has the section rewritten with
   `writeSection`.

   _My call:_ `WORKFLOW_RULES.talkAboutTheYear` says to ask only about what
   no source says. A reviewer's question is about what a source says
   implausibly, so the tool descriptions allow it explicitly. The shared rule
   (also given to Claude Code) stays as it is.

6. **Progress.** The workspace shows "Kontroluji kapitolu …" while a review
   runs (a `data-activity` item or a step in the generation progress –
   left to the builder).

## Left to the builder

- The exact Czech wording of the reviewer's rules and the output schema.
- Where the review use case lives (`src/application/chronicle/`) and the new
  `AiService` method; keep the layer rules of `CLAUDE.md`.
- How progress shows (Design 6).
- A time limit for one review.
- Tests:
  - applying fixes: a found quote, a missing one, one found twice;
  - the reviewer model rule;
  - `writeSection` returns the corrected text and the questions;
  - `writeChronicle` applies a chapter's fixes after the next chapter
    started, keeps the chapter when the review fails, and drops reviews on
    abort;
  - the reviewer prompt carries the user's facts and wishes.
- Running it with `SIMULATE_MODELS=1` (`docs/dev/simulated-models.md`):
  the reviewer is answered by a Sonnet subagent.
- Update `CLAUDE.md` where it describes writing.
