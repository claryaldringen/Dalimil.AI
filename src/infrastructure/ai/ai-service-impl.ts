import { generateText, streamText } from "ai";
import { registry } from "./provider-registry";
import {
  buildChronicleDraftPrompt,
  buildSectionDraftPrompt,
} from "./prompts/chronicle-draft";
import type {
  AiService,
  GenerateDraftInput,
  GenerateSectionInput,
  GenerateDraftResult,
} from "@/domain/services/ai-service";

export class AiServiceImpl implements AiService {
  async generateDraft(
    modelId: string,
    input: GenerateDraftInput,
  ): Promise<GenerateDraftResult> {
    const prompt = buildChronicleDraftPrompt(input);
    const start = Date.now();

    const result = await generateText({
      // modelId comes from DB as "anthropic:claude-sonnet-4-20250514" etc.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: registry.languageModel(modelId as any),
      prompt,
      maxOutputTokens: 16384,
    });

    return {
      content: result.text,
      tokensUsed: result.usage?.totalTokens ?? 0,
      model: modelId,
      durationMs: Date.now() - start,
    };
  }

  async *streamDraft(
    modelId: string,
    input: GenerateDraftInput,
  ): AsyncIterable<string> {
    const prompt = buildChronicleDraftPrompt(input);

    const result = streamText({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: registry.languageModel(modelId as any),
      prompt,
      maxOutputTokens: 16384,
    });

    for await (const chunk of result.textStream) {
      yield chunk;
    }
  }

  streamDraftWithUsage(
    modelId: string,
    input: GenerateDraftInput,
  ): {
    textStream: AsyncIterable<string>;
    finalResult: Promise<GenerateDraftResult>;
  } {
    const prompt = buildChronicleDraftPrompt(input);
    const start = Date.now();

    const result = streamText({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: registry.languageModel(modelId as any),
      prompt,
      maxOutputTokens: 16384,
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
}
