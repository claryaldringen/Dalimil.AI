import { generateText, streamText } from "ai";
import { z } from "zod";
import { parseJsonAnswer } from "./json-answer";
import { registry } from "./provider-registry";
import { webTools } from "./web-search";
import {
  buildResearchYearPrompt,
  MAX_RESEARCHED_FACTS,
} from "./prompts/research-year";
import { buildSectionDraftPrompt } from "./prompts/chronicle-draft";
import {
  buildChapterMessages,
  buildPlanMessages,
  buildAssignTopicsMessages,
  buildReadChronicleMessages,
  buildReviewMessages,
  chapterReviewSchema,
  chronicleReadSchema,
  topicAssignmentSchema,
  chroniclePlanSchema,
} from "./prompts/chronicle-writer";
import type {
  AiService,
  ChapterReview,
  AssignTopicsInput,
  ChronicleRead,
  TopicAssignment,
  ChroniclePlan,
  GenerateSectionInput,
  GenerateDraftResult,
  PlanChronicleInput,
  ReadChronicleInput,
  ResearchYearInput,
  ReviewChapterInput,
  YearResearch,
  WriteChapterInput,
} from "@/domain/services/ai-service";

type ChapterStreamPart =
  ReturnType<typeof streamText>["fullStream"] extends AsyncIterable<infer P>
    ? P
    : never;

function errorOf(value: unknown): Error {
  if (value instanceof Error) return value;
  return new Error(
    typeof value === "string" ? value : JSON.stringify(value ?? "unknown"),
  );
}

/**
 * The chapter's text, read from the full stream: a chapter the provider broke
 * off (an error part, a broken connection, the output limit) is an error, not
 * a shorter chapter – `result.text` would resolve to the partial text or, on a
 * broken connection, never settle.
 */
async function chapterResult(
  parts: AsyncIterable<ChapterStreamPart>,
  modelId: string,
  start: number,
): Promise<GenerateDraftResult> {
  let content = "";
  let tokensUsed = 0;
  for await (const part of parts) {
    switch (part.type) {
      case "text-delta":
        content += part.text;
        break;
      case "error":
        throw errorOf(part.error);
      case "abort":
        throw new Error("Psaní kapitoly bylo přerušeno.");
      case "finish":
        if (part.finishReason === "length") {
          throw new Error("Kapitola byla příliš dlouhá, model ji nedopsal.");
        }
        if (part.finishReason === "error") {
          throw new Error("Model kapitolu kvůli chybě nedopsal.");
        }
        tokensUsed = part.totalUsage?.totalTokens ?? 0;
        break;
    }
  }
  return {
    content,
    tokensUsed,
    model: modelId,
    durationMs: Date.now() - start,
  };
}

/**
 * The plan and the review ask for JSON in plain text, parsed and validated
 * here, not for the provider's structured output: @ai-sdk/anthropic 3.0
 * does not know Sonnet and Opus 5.5 and forces a JSON tool, which they refuse
 * (400), and its `output_config.format` alternative changes the request before
 * the cached materials. Without either, both calls start exactly like the
 * writer's (system, cached materials) and read the materials from its cache;
 * no thinking or effort settings are sent, as the writer sends none.
 *
 * Their output limit: Sonnet 5.5 thinks adaptively when no thinking is set,
 * and its thinking counts against it.
 */
const JSON_ANSWER_MAX_TOKENS = 16000;
/** A year's research searches and reads more than one turn of a conversation. */
const RESEARCH_LIMITS = { searches: 12, fetches: 12 };

const yearResearchSchema = z.object({
  facts: z
    .array(
      z.object({
        title: z.string(),
        content: z.string(),
        category: z.string(),
        date: z
          .string()
          .nullable()
          .optional()
          .transform((d) => d ?? null),
        url: z.string(),
      }),
    )
    .transform((facts) => facts.slice(0, MAX_RESEARCHED_FACTS)),
});

export class AiServiceImpl implements AiService {
  streamSectionDraft(
    modelId: string,
    input: GenerateSectionInput,
  ): {
    textStream: AsyncIterable<string>;
    finalResult: Promise<GenerateDraftResult>;
  } {
    const prompt = buildSectionDraftPrompt(input);
    console.log(
      `[AI] === Section "${input.sectionName}" prompt (${prompt.length} chars) ===\n${prompt}\n[AI] === end prompt ===`,
    );
    const start = Date.now();

    const result = streamText({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: registry.languageModel(modelId as any),
      prompt,
      maxOutputTokens: 4096,
    });

    const finalResult = (async () => {
      const text = await result.text;
      const usage = await result.usage;
      return {
        content: text,
        tokensUsed: usage?.totalTokens ?? 0,
        model: modelId,
        durationMs: Date.now() - start,
      };
    })();

    return { textStream: result.textStream, finalResult };
  }

  streamChapter(
    modelId: string,
    input: WriteChapterInput,
    abortSignal?: AbortSignal,
  ): {
    textStream: AsyncIterable<string>;
    finalResult: Promise<GenerateDraftResult>;
  } {
    const start = Date.now();
    const result = streamText({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: registry.languageModel(modelId as any),
      messages: buildChapterMessages(input),
      maxOutputTokens: 8192,
      abortSignal,
    });
    const finalResult = chapterResult(result.fullStream, modelId, start);
    // The writer awaits it after reading the text; until then a rejection is
    // not unhandled.
    finalResult.catch(() => {});
    return { textStream: result.textStream, finalResult };
  }

  async planChronicle(
    modelId: string,
    input: PlanChronicleInput,
    abortSignal?: AbortSignal,
  ): Promise<ChroniclePlan> {
    const { text } = await generateText({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: registry.languageModel(modelId as any),
      messages: buildPlanMessages(input),
      maxOutputTokens: JSON_ANSWER_MAX_TOKENS,
      abortSignal,
    });
    return parseJsonAnswer(text, chroniclePlanSchema);
  }

  async reviewChapter(
    modelId: string,
    input: ReviewChapterInput,
    abortSignal?: AbortSignal,
  ): Promise<ChapterReview> {
    const { text } = await generateText({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: registry.languageModel(modelId as any),
      messages: buildReviewMessages(input),
      maxOutputTokens: JSON_ANSWER_MAX_TOKENS,
      abortSignal,
    });
    return parseJsonAnswer(text, chapterReviewSchema);
  }

  async assignTopics(
    modelId: string,
    input: AssignTopicsInput,
    abortSignal?: AbortSignal,
  ): Promise<TopicAssignment> {
    const { text } = await generateText({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: registry.languageModel(modelId as any),
      messages: buildAssignTopicsMessages(input),
      maxOutputTokens: JSON_ANSWER_MAX_TOKENS,
      abortSignal,
    });
    return parseJsonAnswer(text, topicAssignmentSchema);
  }

  async researchYear(
    modelId: string,
    input: ResearchYearInput,
    abortSignal?: AbortSignal,
  ): Promise<YearResearch> {
    const { text } = await generateText({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: registry.languageModel(modelId as any),
      prompt: buildResearchYearPrompt(input),
      tools: webTools(modelId, RESEARCH_LIMITS),
      maxOutputTokens: JSON_ANSWER_MAX_TOKENS,
      abortSignal,
    });
    return parseJsonAnswer(text, yearResearchSchema);
  }

  async readChronicle(
    modelId: string,
    input: ReadChronicleInput,
    abortSignal?: AbortSignal,
  ): Promise<ChronicleRead> {
    const { text } = await generateText({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: registry.languageModel(modelId as any),
      messages: buildReadChronicleMessages(input),
      maxOutputTokens: JSON_ANSWER_MAX_TOKENS,
      abortSignal,
    });
    return parseJsonAnswer(text, chronicleReadSchema);
  }
}
