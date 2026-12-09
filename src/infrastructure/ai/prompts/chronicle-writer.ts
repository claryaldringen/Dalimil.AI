import type { ModelMessage } from "ai";
import { z } from "zod";
import type {
  ChroniclePlan,
  PlanChronicleInput,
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

const text = z.string().max(300);

export const chroniclePlanSchema: z.ZodType<ChroniclePlan> = z.object({
  extraChapters: z
    .array(z.object({ name: text, reason: text, after: text.nullable() }))
    .max(8),
  missing: z
    .array(z.object({ chapter: text, questions: z.array(text).max(5) }))
    .max(20),
});
