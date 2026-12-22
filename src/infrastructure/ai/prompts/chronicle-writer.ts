import type { ModelMessage } from "ai";
import { z } from "zod";
import type {
  AssignTopicsInput,
  ChapterReview,
  ChapterTopic,
  ChronicleRead,
  ChroniclePlan,
  PlanChronicleInput,
  ReadChronicleInput,
  ReviewChapterInput,
  TopicAssignment,
  WriteChapterInput,
  WritingPrefix,
} from "@/domain/services/ai-service";

/**
 * Messages for the chapter writer, the planning call and the second reader.
 * All start with the same system message and the same first user part (what
 * the user gave, the municipality's website, the municipality and the public
 * data), marked for prompt caching, so every call after the first reads them
 * from the cache (docs/plans/2026-12-08-chronicle-workflow-design.md, writer
 * (b); docs/plans/2026-12-10-public-data-at-write-time-design.md). The plan
 * and the review ask for JSON in plain text rather than the provider's
 * structured output: its tools or output format would change the request
 * before the cached part (see AiServiceImpl).
 */

const WRITER_SYSTEM = `You write the official yearly chronicle (obecní kronika) of a Czech municipality, in Czech. Follow the guide below exactly: its chapters, style, rules and format. Use only facts from these sources and from the user: what the user gave (OD UŽIVATELE), the municipality's website (WEB OBCE) and the public data (VEŘEJNÁ DATA) – together called the materials; never invent names, numbers, dates or places. Write every table as a Markdown pipe table with a header row (\`| Pořadí | Strana | Počet hlasů | Procento |\`, then \`|---|---|---|---|\`), whatever the guide's style shows: a template read from an older chronicle's file (PDF, Word) may show tables as lines with tabs or spaces: take from it only the columns and their order.`;

const CACHED = { anthropic: { cacheControl: { type: "ephemeral" } } } as const;

/** Limits of the plan and the review, kept in code when the answer is parsed. */
const MAX_EXTRA_CHAPTERS = 8;
const MAX_MISSING_CHAPTERS = 20;
const MAX_QUESTIONS_PER_CHAPTER = 5;
const MAX_FIXES = 12;
const MAX_QUESTIONS = 3;
const MAX_WHOLE_READ_FIXES = 20;
const MAX_TOPICS = 30;
const QUOTE_MAX = 1500;
const REPLACEMENT_MAX = 3000;
const TEXT_MAX = 300;

function prefixMessages(input: WritingPrefix, task: string): ModelMessage[] {
  const about = input.municipalityContext?.trim()
    ? `\n\nO OBCI:\n${input.municipalityContext.trim()}`
    : "";
  return [
    { role: "system", content: `${WRITER_SYSTEM}\n\n${input.guide}` },
    {
      role: "user",
      content: [
        {
          type: "text",
          text: `OD UŽIVATELE:\n${input.materials}\n\nWEB OBCE:\n${input.website || "(nic)"}${about}\n\nVEŘEJNÁ DATA:\n${input.publicData}`,
          providerOptions: CACHED,
        },
        { type: "text", text: task },
      ],
    },
  ];
}

function outlineBlock(outline: string[]): string {
  return outline.length > 0
    ? `CURRENT CHAPTERS:\n${outline.join("\n")}`
    : "CURRENT CHAPTERS: none yet.";
}

function topicLines(topics: ChapterTopic[]): string {
  return topics.map((t) => `- ${t.topic} → ${t.chapter}`).join("\n");
}

/** What the writer of `chapter` is told about the matters given to chapters. */
function topicsBlock(topics: ChapterTopic[] | undefined): string {
  if (!topics?.length) return "";
  return `

WHERE THE YEAR'S MATTERS ARE TOLD (each in one chapter):
${topicLines(topics)}
A matter given to the chapter you write: tell it whole here – what it was, what was decided about it, its money and grants, and how it ended. A matter given to another chapter: do not tell it here, whatever kind of source you have it from (a council decision, a grant, a budget line); where this chapter cannot do without it, name it in a few words, without its numbers. Never send the reader to another chapter ("o tom vypráví kapitola…") and never say what this chapter leaves out.`;
}

function writeWhat(input: WriteChapterInput): string {
  const level = input.level ?? 1;
  const heading = `${"#".repeat(level)} ${input.chapter}`;
  return level === 1
    ? `Write the chapter "${heading}" with its subchapters (## …). Output only Markdown that starts with "${heading}".`
    : `Write the section "${heading}" (a part of its chapter). Output only Markdown that starts with "${heading}".`;
}

export function buildChapterMessages(input: WriteChapterInput): ModelMessage[] {
  const wishes = input.instructions?.trim()
    ? `\n\nUser's wishes: ${input.instructions.trim()}`
    : "";
  const task = `${outlineBlock(input.outline)}

CURRENT TEXT OF THE CHRONICLE:
${input.currentText.trim() || "(empty)"}

${writeWhat(input)}${topicsBlock(input.topics)}

Follow the guide; use only facts from the materials; leave out what has no material. Do not repeat what other chapters already say. Take every name, number and date from the materials or the user's facts, never from the current text: it may have been written before the materials had them, so where it says otherwise, the materials are right – also when the wishes say to keep the text's own.${wishes}`;
  return prefixMessages(input, task);
}

export function buildAssignTopicsMessages(
  input: AssignTopicsInput,
): ModelMessage[] {
  const wishes = input.instructions?.trim()
    ? `\n\nUser's wishes: ${input.instructions.trim()}`
    : "";
  const task = `The chronicle is written chapter by chapter, and a writer who goes by the kind of source tells one matter in pieces: the council's decision in one chapter, the grant in another, the building work in a third. Before the writing, decide where each matter is told.

CHAPTERS: ${input.chapters.map((c) => `"${c}"`).join(", ")}.

CURRENT TEXT OF THE CHRONICLE:
${input.currentText.trim() || "(empty)"}${wishes}

List the matters of this year that the materials have and that more than one chapter could tell: a building work or another project of the municipality (with the decisions, the money and the grants for it), a purchase or sale, an event or celebration, a dispute, a new service or its end, a change of people in a public role. Give each to exactly one chapter – the one the guide gives it to by what the matter is, not by where the source comes from; that chapter tells it whole. Whatever is a step of a matter belongs to it and goes with it: the public debate about a new playground, the council's vote on it and the day it opened are one matter in one chapter, not an event in the chapter of events and a decision in the chapter of the council. Then look at every chapter of the guide once more: a chapter must not stay empty because what belongs to it went elsewhere. What a chapter is for goes to it even when it was also an event or a decision – the seniors' club, a home for the elderly, a doctor or a gift for the sick to the chapter of social and health matters, a shop or a pub to the chapter of trade, the school's year to the chapter of schools. A matter the current text already tells stays in the chapter that tells it. Leave out what only one chapter could tell (the weather, the election results, the population numbers).

For each give:
- topic: a few Czech words by which a writer recognises the matter and all that belongs to it (e.g. "Přestavba kulturního domu na ordinaci – záměr, dotace, cena, otevření");
- chapter: the heading of its chapter, exactly as in CHAPTERS.

Give at most ${MAX_TOPICS}, the largest first, each topic under ${TEXT_MAX} characters. Answer with only the JSON object, no other text:
{"topics": [{"topic": "…", "chapter": "…"}]}`;
  return prefixMessages(input, task);
}

export function buildPlanMessages(input: PlanChronicleInput): ModelMessage[] {
  const task = `${outlineBlock(input.outline)}

Plan this year's chronicle before it is written:
1. Propose up to ${MAX_EXTRA_CHAPTERS} extra chapters for what was special about this year in the materials (a flood, an anniversary, a new school) – only what the guide's chapters do not cover well. For each give the name, the reason (what in the materials shows it, in Czech) and after which chapter it belongs (null for the end).
2. For each chapter where information is missing, list short questions in Czech that the chronicler can answer (at most ${MAX_QUESTIONS_PER_CHAPTER} per chapter; skip chapters the materials cover). A public source that could not be downloaded is never a question for the user: do not ask for what it gives.
   A chronicle also holds what no public source says. Where the materials lack it, ask for it in the chapter it belongs to, one question each: the year's births, weddings, anniversaries and deaths (společenská kronika – names only with the people's consent); how the year's events went, when the materials have only their date (what was on, who performed, how many came); what changed in the village's everyday life (a shop, a pub, a doctor, a service); and nature and weather as people saw them (a storm, a flood, the first snow, storks).
   A chronicle, a town's above all, also holds the year of the place's institutions in a few numbers, which they report to the chronicler and seldom publish: the school and nursery (pupils, classes, who leads them), the library (readers, loans), the fire brigade (call-outs), the police (offences), homes and services for the old and the sick (clients), the largest employers and farms (people employed, what changed), the clubs, and each part of the municipality with a life of its own. Name in a question, in the chapter it belongs to, every such institution that the materials show to exist and tell no numbers of, and say that a short report from it for the year is what is needed – one question may name several.

Answer with only the JSON object, no other text:
{"extraChapters": [{"name": "…", "reason": "…", "after": "…" or null}], "missing": [{"chapter": "…", "questions": ["…"]}]}
Keep each name, reason and question under ${TEXT_MAX} characters.`;
  return prefixMessages(input, task);
}

export function buildReviewMessages(input: ReviewChapterInput): ModelMessage[] {
  const facts = input.facts?.length
    ? `\n\nFACTS THE USER TOLD (true by definition):\n${input.facts.map((fact) => `- ${fact}`).join("\n")}`
    : "";
  const wishes = input.instructions?.trim()
    ? `\n\nUSER'S WISHES FOR THIS WRITING:\n${input.instructions.trim()}`
    : "";
  const own = (input.topics ?? []).filter((t) => t.chapter === input.chapter);
  const matters = own.length
    ? `

Last, read it for what it lacks. These matters of the year were given to this chapter, which tells each of them whole:
${own.map((t) => `- ${t.topic}`).join("\n")}
When the materials tell something of such a matter that the chapter does not – the day it happened, how it ended, what it cost in the end, who took part, how it began – or the chapter leaves the matter out, add it: a fix that quotes a sentence of the chapter next to which it belongs and gives that sentence back with the new one after it. Add only what the materials state, in the guide's style, one sentence for each, and only what a reader of the chronicle wants: never what the guide (CO JE KRONIKA) leaves out and the editor has just cut (the office's steps, dates of approval, areas, parcels, bids, the wording of a resolution), never what another chapter of the chronicle already tells, and not more than the chapter's length allows. Prices rounded as the guide says. When the materials do not tell how a matter ended, ask the user.`
    : "";
  const shown = `THE WHOLE CHRONICLE (with the new text in place):
${input.chronicleText.trim()}

THE CHAPTER TO REVIEW:
${input.chapterText.trim()}${facts}${wishes}`;
  const cut = input.edited?.cut.length
    ? `

THE EDITOR HAS JUST TAKEN THIS OUT of the chapter, because a chronicle leaves it out. Do not put any of it back, in other words either:
${input.edited.cut.map((passage) => `- ${passage.trim()}`).join("\n")}`
    : "";
  const asked = input.edited?.asked.length
    ? `

THE EDITOR ALREADY ASKS THE USER – do not ask the same thing again:
${input.edited.asked.map((question) => `- ${question.trim()}`).join("\n")}`
    : "";
  const reading = `You are now the second reader of this chronicle, not its writer. The chapter "${input.chapter}" has just been written and its editor has been through it. Review it.

${shown}

Read the chapter as a careful reader. Find:
- contradictions inside it and with the rest of the chronicle;
- things that cannot be right;
- awkward or unclear sentences;
- Czech spelling, grammar and typography.

Do not check every claim against the materials. Use them only to tell a writer's mistake from a mistake in the source. A contradiction the chapter or the materials settle is a clear fix, not a question: a score that does not fit the number of goals named, one visit or event told twice from two sources (make it one), an event without its day standing out of the order of time (give it its day and place when the materials have it).
Never make a sentence less certain than the writer wrote it: an event that "se konala" stays so – do not turn it into "obec připravila" or "byla připravena". When you doubt that it took place, ask the user.${matters}${cut}${asked}`;
  const editing = `You are now the editor of this chronicle, not its writer. The chapter "${input.chapter}" has just been written. Edit it: your only work is to take out what a chronicle leaves out. Spelling, style and mistakes of fact are the next reader's.

${shown}

The guide (CO JE KRONIKA) says what a chronicle leaves out, and a writer who goes through the council's minutes, the register of contracts and the budget leaves much of it in. Go through the chapter paragraph by paragraph and take it out – a fix that removes the passage ("" as the replacement) or puts a shorter one in its place:
- the office's routine: single sales, transfers and leases of land with their areas, prices and rents per square metre, easements, a stretch of a road or a pipe named by house numbers or parcels, budget measures one by one, contracts and small gifts one by one, who sits in a commission or a committee, what councillors are paid, bids that were compared, invoices approved, what the council only took note of, who said what at a meeting, what did not happen or did not change;
- the register of contracts: who supplied what for how much, the day a contract was signed or a sum was paid, a firm's legal form and seat ("s.r.o. z Prahy"). Of the year's main works keep who built them and what they cost in the end; a supplier of furnishings, lamps, a project or a small repair goes;
- price lists: what a tonne of waste, a cubic metre or an hour costs the municipality or is charged by it. Keep a fee people pay that changed in the year, once;
- the budget told by its items: taxes named one by one, a single budget line, a sector's name from the budget classification outside the one table the guide allows, the municipality's assets by accounts;
- what is true in any year: when and where a club meets and whom it takes, a firm's history and customers. Keep what happened in the chronicle's year;
- a matter told meeting by meeting ("v lednu zadalo…, v únoru schválilo…, v březnu vybralo…"): put in its place what the matter was and where it stood at the end of the year, as the materials tell it;
- what was only announced, ordered or approved: look in the materials – later minutes, the budget's actual spending, the newsletter – for how it ended, and write that. When they do not tell, leave the sentence as it is and ask the user how it ended; do not remove a work, a purchase or an event because its end is missing;
- a sentence that tells the chronicle's year in the future tense or as an intention ("plánuje se", "má vzniknout", "chystá se", "má být opravena"): the chronicle is written after the year ended. Write what the latest source of the year says was done; when none says, keep only what was done by then and ask the user how it ended;
- a matter of another year told as this year's: something the materials date to another year, or an undated note of the municipality's website that itself names another year ("oslavy plánované na červen 2020");
- words that explain the data to the reader: how votes are cast, what an average means, that the municipality's own records may differ, where a number comes from beyond naming the office or the station once;
- how an event was announced, the hour it began, a trace of the source ("zpravodaj oznámil", "podle zápisu"), an opening sentence that only judges;
- a season, an order of events or a cause that the materials do not state ("na podzim", "po vydatném dešti");
- a school's, a club's or a team's year told as a diary: every outing and every match. Keep its state, its results at the season's end and the few main events.
Removing is the rule and shortening the exception: a sentence that holds nothing but such a thing goes whole – do not keep it with "například" and two of its items.
Never remove what the materials show to be the year's main matters, a named person in a public role, what happened at an event (its programme, who performed, who organised it), who was supported, or the numbers of a table.
Never make a sentence less certain than the writer wrote it: an event that "se konala" stays so – do not turn it into "obec připravila" or "byla připravena". When you doubt that it took place, ask the user.
Cut whole sentences, and when you shorten one, give the whole new sentence. Then read the sentences around your cut: each still needs its subject, its unit and the order of time ("V listopadu zadala…" after a removed sentence that named the municipality is broken).`;
  const task = `${input.pass === "edit" ? editing : reading}

A fix is only for what is clear. For each fix give:
- quote: an exact passage of the chapter, unique in it, never the heading line;
- replacement: its corrected form;
- reason: short Czech for the user.

A question is for what only the user can know: something implausible that a source states the same way, or sources that disagree. For each question give:
- quote: the passage of the chapter it is about;
- question: in Czech, addressing the user with "vy".

In reason and question, name a source by what it is, e.g. "zápis ze zastupitelstva" or "rozpočet obce"; never use the words "podklady" or "materiály".

The user's facts and wishes are true. Never change what the user's facts or wishes say. An item's origin is the last field of its first line (\`[id] date | type | category | origin\`). An item whose origin is "od uživatele" or "odpověď uživatele" is what the user told: true by definition. Never change a passage that says what such an item says. The heading OD UŽIVATELE does not make an item the user's words: it also holds uploaded files, documents from Claude Code and facts from the internet, which are sources like any other. Do not change the style the guide asks for. Tables stay Markdown pipe tables: a fix inside a table quotes and replaces whole rows, pipes included, and never turns a table into lines. A table written as lines of values separated by tabs or spaces is a clear fix: replace those lines with the pipe table.

Give at most ${MAX_FIXES} fixes and ${MAX_QUESTIONS} questions, each reason and question under ${TEXT_MAX} characters. If you find nothing, return empty lists. Answer with only the JSON object, no other text:
{"fixes": [{"quote": "…", "replacement": "…", "reason": "…"}], "questions": [{"quote": "…", "question": "…"}]}`;
  return prefixMessages(input, task);
}

export function buildReadChronicleMessages(
  input: ReadChronicleInput,
): ModelMessage[] {
  const wishes = input.instructions?.trim()
    ? `\n\nUSER'S WISHES FOR THIS WRITING (never work against them):\n${input.instructions.trim()}`
    : "";
  const task = `You are now the editor of this chronicle, not its writer. Its chapters were written one by one, so the same thing may be told in several of them. Read the whole chronicle once, as its reader would.

THE WHOLE CHRONICLE:
${input.chronicleText.trim()}${wishes}

Find what the chronicle tells more than once: the same event, decision, building work, number or person's deed in two or more chapters. Each belongs in one chapter – the one the guide gives it to – and is told there in full. Everywhere else remove it, or, where the other chapter needs it to make sense, shorten it to a few words. The introduction (Úvod) may name the year's main events, one sentence each. A chapter of leftovers (Různé) keeps only what no other chapter tells. Also fix a sentence that contradicts what another chapter says (a summary that disagrees with the numbers): the materials tell which is right.

Change nothing else: no rewording for style, no new facts, nothing moved to another chapter – the full telling must already be there, so check it loses nothing when the other passage goes. The text around a removed passage must still read well: when a neighbouring sentence leans on it (\"také\", \"rovněž\", \"tamtéž\"), take that sentence into the quote and give it back in the replacement without the word.

${
  input.topics?.length
    ? `The writers were told to tell these matters each in one chapter – that chapter keeps it:\n${topicLines(input.topics)}\n\n`
    : ""
}You may change only these chapters: ${input.chapters.map((c) => `"${c}"`).join(", ")}. A chapter is everything under its "#" heading, its subchapters ("##") included.

For each fix give:
- chapter: the heading of the chapter ("#") the passage is in, without "#" – also when the passage stands in one of its subchapters;
- quote: an exact passage of that chapter, unique in it – whole sentences or a whole paragraph, never a heading line and never a part of a table;
- replacement: what stands in its place – "" to remove the passage;
- reason: short Czech for the user, naming the chapter that tells it (e.g. "Oprava mostu je popsána v kapitole Výstavba.").

Give at most ${MAX_WHOLE_READ_FIXES} fixes, the most repeated first, each reason under ${TEXT_MAX} characters. If nothing repeats, return an empty list. Answer with only the JSON object, no other text:
{"fixes": [{"chapter": "…", "quote": "…", "replacement": "…", "reason": "…"}]}`;
  return prefixMessages(input, task);
}

/**
 * The plan and the review are parsed from the model's text
 * (`parseJsonAnswer`). The schemas set no length or count limits, so one
 * over-long entry does not throw away the whole answer: the limits are applied
 * here, keeping the first entries within them.
 */
const upTo =
  <T>(max: number, fits: (entry: T) => boolean) =>
  (entries: T[]): T[] =>
    entries.filter(fits).slice(0, max);

const short = (value: string) => value.length <= TEXT_MAX;

export const chroniclePlanSchema: z.ZodType<ChroniclePlan> = z.object({
  extraChapters: z
    .array(
      z.object({
        name: z.string(),
        reason: z.string(),
        after: z.string().nullable(),
      }),
    )
    .transform(
      upTo(
        MAX_EXTRA_CHAPTERS,
        (c) => short(c.name) && short(c.reason) && short(c.after ?? ""),
      ),
    ),
  missing: z
    .array(
      z.object({
        chapter: z.string(),
        questions: z
          .array(z.string())
          .transform(upTo(MAX_QUESTIONS_PER_CHAPTER, short)),
      }),
    )
    .transform(upTo(MAX_MISSING_CHAPTERS, (m) => short(m.chapter))),
});

export const chapterReviewSchema: z.ZodType<ChapterReview> = z.object({
  fixes: z
    .array(
      z.object({
        quote: z.string(),
        replacement: z.string(),
        reason: z.string(),
      }),
    )
    .transform(
      upTo(
        MAX_FIXES,
        (f) =>
          f.quote.length <= QUOTE_MAX &&
          f.replacement.length <= REPLACEMENT_MAX &&
          short(f.reason),
      ),
    ),
  questions: z
    .array(z.object({ quote: z.string(), question: z.string() }))
    .transform(
      upTo(
        MAX_QUESTIONS,
        (q) => q.quote.length <= QUOTE_MAX && short(q.question),
      ),
    ),
});

export const topicAssignmentSchema: z.ZodType<TopicAssignment> = z.object({
  topics: z
    .array(z.object({ topic: z.string(), chapter: z.string() }))
    .transform(upTo(MAX_TOPICS, (t) => short(t.topic) && short(t.chapter))),
});

export const chronicleReadSchema: z.ZodType<ChronicleRead> = z.object({
  fixes: z
    .array(
      z.object({
        chapter: z.string(),
        quote: z.string(),
        replacement: z.string(),
        reason: z.string(),
      }),
    )
    .transform(
      upTo(
        MAX_WHOLE_READ_FIXES,
        (f) =>
          short(f.chapter) &&
          f.quote.length <= QUOTE_MAX &&
          f.replacement.length <= REPLACEMENT_MAX &&
          short(f.reason),
      ),
    ),
});
