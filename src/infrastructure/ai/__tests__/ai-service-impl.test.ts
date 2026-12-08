import { describe, expect, it, vi } from "vitest";
import { MockLanguageModelV3, simulateReadableStream } from "ai/test";

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

const streamModel = new MockLanguageModelV3({
  doStream: async () => ({
    stream: simulateReadableStream({
      chunks: [
        { type: "stream-start" as const, warnings: [] },
        { type: "text-start" as const, id: "t" },
        { type: "text-delta" as const, id: "t", delta: "# Úvod\n\nText." },
        { type: "text-end" as const, id: "t" },
        {
          type: "finish" as const,
          usage,
          finishReason: { unified: "stop" as const, raw: undefined },
        },
      ],
    }),
  }),
});

const plan = {
  extraChapters: [{ name: "Povodeň", reason: "Září 2025", after: "Úvod" }],
  missing: [
    { chapter: "Školství", questions: ["Kolik dětí nastoupilo do 1. třídy?"] },
  ],
};

const generateModel = new MockLanguageModelV3({
  doGenerate: async () => ({
    content: [{ type: "text" as const, text: JSON.stringify(plan) }],
    finishReason: { unified: "stop" as const, raw: undefined },
    usage,
    warnings: [],
  }),
});

const languageModel = vi.fn((id: string) =>
  id === "mock:plan" ? generateModel : streamModel,
);
vi.mock("@/infrastructure/ai/provider-registry", () => ({
  registry: { languageModel },
}));

const { AiServiceImpl } = await import("../ai-service-impl");

const prefix = {
  guide: "GUIDE",
  materials: "[a] Pouť",
  municipalityContext: null,
};

describe("AiServiceImpl", () => {
  it("streamChapter sends the cache breakpoint to the model", async () => {
    const { finalResult } = new AiServiceImpl().streamChapter("mock:model", {
      ...prefix,
      outline: [],
      currentText: "",
      chapter: "Úvod",
    });
    expect((await finalResult).content).toBe("# Úvod\n\nText.");
    const prompt = streamModel.doStreamCalls[0].prompt;
    const user = prompt.find((m) => m.role === "user")!;
    const first = (user.content as Array<{ providerOptions?: unknown }>)[0];
    expect(first.providerOptions).toEqual({
      anthropic: { cacheControl: { type: "ephemeral" } },
    });
  });

  it("planChronicle returns the model's plan", async () => {
    const result = await new AiServiceImpl().planChronicle("mock:plan", {
      ...prefix,
      outline: ["# Úvod"],
    });
    expect(result).toEqual(plan);
    expect(generateModel.doGenerateCalls[0].responseFormat).toMatchObject({
      type: "json",
    });
  });
});
