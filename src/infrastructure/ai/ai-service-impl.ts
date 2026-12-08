import { generateText, Output, streamText } from "ai";
import { registry } from "./provider-registry";
import { buildSectionDraftPrompt } from "./prompts/chronicle-draft";
import {
  buildChapterMessages,
  buildPlanMessages,
  chroniclePlanSchema,
} from "./prompts/chronicle-writer";
import type {
  AiService,
  ChroniclePlan,
  GenerateSectionInput,
  GenerateDraftResult,
  PlanChronicleInput,
  WriteChapterInput,
} from "@/domain/services/ai-service";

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
}
