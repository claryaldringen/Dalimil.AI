import { generateText, Output, streamText } from "ai";
import { registry } from "./provider-registry";
import { buildSectionDraftPrompt } from "./prompts/chronicle-draft";
import {
  buildChapterMessages,
  buildPlanMessages,
  buildReviewMessages,
  chapterReviewSchema,
  chroniclePlanSchema,
} from "./prompts/chronicle-writer";
import type {
  AiService,
  ChapterReview,
  ChroniclePlan,
  GenerateSectionInput,
  GenerateDraftResult,
  PlanChronicleInput,
  ReviewChapterInput,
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
    const { output } = await generateText({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: registry.languageModel(modelId as any),
      messages: buildPlanMessages(input),
      output: Output.object({ schema: chroniclePlanSchema }),
      abortSignal,
    });
    return output;
  }

  async reviewChapter(
    modelId: string,
    input: ReviewChapterInput,
    abortSignal?: AbortSignal,
  ): Promise<ChapterReview> {
    const { output } = await generateText({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: registry.languageModel(modelId as any),
      messages: buildReviewMessages(input),
      output: Output.object({ schema: chapterReviewSchema }),
      abortSignal,
    });
    return output;
  }
}
