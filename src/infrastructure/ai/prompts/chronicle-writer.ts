import type { ModelMessage } from "ai";
import { z } from "zod";
import type {
  ChapterReview,
  ChroniclePlan,
  PlanChronicleInput,
  ReviewChapterInput,
  WriteChapterInput,
  WritingPrefix,
} from "@/domain/services/ai-service";

/**
 * Messages for the chapter writer and the planning call. Both start with the
 * same system message and the same first user part (all materials), marked
 * for prompt caching, so every chapter after the first reads them from the
 * cache (docs/plans/2026-12-08-chronicle-workflow-design.md, writer (b)).
 */

const WRITER_SYSTEM = `You write the official yearly chronicle (obecní kronika) of a Czech municipality, in Czech. Follow the guide below exactly: its chapters, style, rules and format. Use only facts from the materials and from the user; never invent names, numbers, dates or places.`;

const CACHED = { anthropic: { cacheControl: { type: "ephemeral" } } } as const;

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
          text: `PODKLADY:\n${input.materials}${about}`,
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

${writeWhat(input)} Follow the guide; use only facts from the materials; leave out what has no material. Do not repeat what other chapters already say.${wishes}`;
  return prefixMessages(input, task);
}

export function buildPlanMessages(input: PlanChronicleInput): ModelMessage[] {
  const task = `${outlineBlock(input.outline)}

Plan this year's chronicle before it is written:
1. Propose up to 8 extra chapters for what was special about this year in the materials (a flood, an anniversary, a new school) – only what the guide's chapters do not cover well. For each give the name, the reason (what in the materials shows it, in Czech) and after which chapter it belongs (null for the end).
2. For each chapter where information is missing, list short questions in Czech that the chronicler can answer (at most 5 per chapter; skip chapters the materials cover).`;
  return prefixMessages(input, task);
}

export function buildReviewMessages(input: ReviewChapterInput): ModelMessage[] {
  const facts = input.facts?.length
    ? `\n\nFACTS THE USER TOLD (true by definition):\n${input.facts.map((fact) => `- ${fact}`).join("\n")}`
    : "";
  const wishes = input.instructions?.trim()
    ? `\n\nUSER'S WISHES FOR THIS WRITING:\n${input.instructions.trim()}`
    : "";
  const task = `You are now the second reader of this chronicle, not its writer. The chapter "${input.chapter}" has just been written. Review it.

THE WHOLE CHRONICLE (with the new text in place):
${input.chronicleText.trim()}

THE CHAPTER TO REVIEW:
${input.chapterText.trim()}${facts}${wishes}

Read the chapter as a careful reader. Find:
- contradictions inside it and with the rest of the chronicle;
- things that cannot be right;
- awkward or unclear sentences;
- Czech spelling, grammar and typography.

Do not check every claim against the materials. Use them only to tell a writer's mistake from a mistake in the source.

A fix is only for what is clear. For each fix give:
- quote: an exact passage of the chapter, unique in it, never the heading line;
- replacement: its corrected form;
- reason: short Czech for the user.

A question is for what only the user can know: something implausible that a source states the same way, or sources that disagree. Write it in Czech and address the user with "vy".

The user's facts and wishes are true. Never change what the user's facts or wishes say. Do not change the style the guide asks for.

Give at most 7 fixes and 3 questions. If you find nothing, return empty lists.`;
  return prefixMessages(input, task);
}

const text = z.string().max(300);

export const chroniclePlanSchema: z.ZodType<ChroniclePlan> = z.object({
  extraChapters: z
    .array(z.object({ name: text, reason: text, after: text.nullable() }))
    .max(8),
  missing: z
    .array(z.object({ chapter: text, questions: z.array(text).max(5) }))
    .max(20),
});

export const chapterReviewSchema: z.ZodType<ChapterReview> = z.object({
  fixes: z
    .array(
      z.object({
        quote: z.string().max(1500),
        replacement: z.string().max(3000),
        reason: text,
      }),
    )
    .max(7),
  questions: z
    .array(z.object({ quote: z.string().max(1500), question: text }))
    .max(3),
});
