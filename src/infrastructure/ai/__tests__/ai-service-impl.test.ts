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

const review = {
  fixes: [
    { quote: "sešlo 5x", replacement: "sešlo pětkrát", reason: "Pravopis." },
  ],
  questions: [{ quote: "5x", question: "Kolikrát jste se opravdu sešli?" }],
};
const reviewModel = new MockLanguageModelV3({
  doGenerate: async () => ({
    content: [{ type: "text" as const, text: JSON.stringify(review) }],
    finishReason: { unified: "stop" as const, raw: undefined },
    usage,
    warnings: [],
  }),
});

const delta = (text: string) => [
  { type: "stream-start" as const, warnings: [] },
  { type: "text-start" as const, id: "t" },
  { type: "text-delta" as const, id: "t", delta: text },
];
const finish = (unified: "stop" | "error" | "length") => ({
  type: "finish" as const,
  usage,
  finishReason: { unified, raw: undefined },
});

/** The provider reports an error mid-stream (e.g. overloaded). */
const errorPartModel = new MockLanguageModelV3({
  doStream: async () => ({
    stream: simulateReadableStream({
      chunks: [
        ...delta("# Úvod\n\nK 1. lednu měla"),
        { type: "error" as const, error: { type: "overloaded_error" } },
        finish("error"),
      ],
    }),
  }),
});

/** The connection to the provider breaks after some text. */
const brokenModel = new MockLanguageModelV3({
  doStream: async () => ({
    stream: new ReadableStream({
      start(controller) {
        for (const chunk of delta("# Úvod\n\nK 1. lednu měla")) {
          controller.enqueue(chunk);
        }
        setTimeout(() => controller.error(new Error("socket hang up")), 10);
      },
    }),
  }),
});

/** The chapter hit the output token limit. */
const lengthModel = new MockLanguageModelV3({
  doStream: async () => ({
    stream: simulateReadableStream({
      chunks: [
        ...delta("# Úvod\n\nK 1. lednu měla"),
        { type: "text-end" as const, id: "t" },
        finish("length"),
      ],
    }),
  }),
});

const models: Record<string, MockLanguageModelV3> = {
  "mock:plan": generateModel,
  "mock:review": reviewModel,
  "mock:error-part": errorPartModel,
  "mock:broken": brokenModel,
  "mock:length": lengthModel,
};
const languageModel = vi.fn((id: string) => models[id] ?? streamModel);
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

  /** Reads a chapter the way the writer does; fails instead of hanging. */
  async function readChapter(modelId: string): Promise<string> {
    const { textStream, finalResult } = new AiServiceImpl().streamChapter(
      modelId,
      { ...prefix, outline: [], currentText: "", chapter: "Úvod" },
    );
    const settled = (async () => {
      try {
        for await (const chunk of textStream) void chunk;
      } catch {
        // The final result carries the error.
      }
      return (await finalResult).content;
    })();
    const timeout = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("did not settle")), 2000),
    );
    return Promise.race([settled, timeout]);
  }

  it("streamChapter rejects a chapter the provider broke off with an error", async () => {
    await expect(readChapter("mock:error-part")).rejects.toThrow();
  });

  it("streamChapter rejects, without hanging, when the connection breaks", async () => {
    await expect(readChapter("mock:broken")).rejects.toThrow(/socket hang up/);
  });

  it("streamChapter rejects a chapter cut off at the output limit", async () => {
    await expect(readChapter("mock:length")).rejects.toThrow(/nedopsal/);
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

  it("reviewChapter returns the model's review", async () => {
    const result = await new AiServiceImpl().reviewChapter("mock:review", {
      ...prefix,
      chapter: "Úvod",
      chapterText: "# Úvod\n\nZastupitelstvo se sešlo 5x.",
      chronicleText: "# Úvod\n\nZastupitelstvo se sešlo 5x.",
    });
    expect(result).toEqual(review);
    expect(reviewModel.doGenerateCalls[0].responseFormat).toMatchObject({
      type: "json",
    });
  });
});
