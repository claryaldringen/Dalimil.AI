import { describe, expect, it, vi } from "vitest";
import { experimental_createProviderRegistry as createProviderRegistry } from "ai";
import { MockLanguageModelV3, simulateReadableStream } from "ai/test";
import { createAnthropic } from "@ai-sdk/anthropic";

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
/**
 * The real Anthropic provider; its requests are captured and answered here,
 * never sent: they show what the API would get.
 */
type AnthropicBody = Record<string, unknown> & {
  system?: unknown;
  messages: { role: string; content: unknown[] }[];
};
const requests: AnthropicBody[] = [];
let answer = "";

function anthropicResponse(body: AnthropicBody): Response {
  const usage = { input_tokens: 10, output_tokens: 5 };
  const message = {
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "test",
    stop_sequence: null,
  };
  if (!body.stream) {
    return Response.json({
      ...message,
      content: [{ type: "text", text: answer }],
      stop_reason: "end_turn",
      usage,
    });
  }
  const events = [
    {
      type: "message_start",
      message: { ...message, content: [], stop_reason: null, usage },
    },
    {
      type: "content_block_start",
      index: 0,
      content_block: { type: "text", text: "" },
    },
    {
      type: "content_block_delta",
      index: 0,
      delta: { type: "text_delta", text: answer },
    },
    { type: "content_block_stop", index: 0 },
    {
      type: "message_delta",
      delta: { stop_reason: "end_turn", stop_sequence: null },
      usage: { output_tokens: 5 },
    },
    { type: "message_stop" },
  ];
  return new Response(
    events
      .map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
      .join(""),
    { headers: { "content-type": "text/event-stream" } },
  );
}

const anthropicRegistry = createProviderRegistry({
  anthropic: createAnthropic({
    apiKey: "test",
    fetch: async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as AnthropicBody;
      requests.push(body);
      return anthropicResponse(body);
    },
  }),
});

const languageModel = vi.fn((id: string) =>
  id.startsWith("anthropic:")
    ? anthropicRegistry.languageModel(id as `anthropic:${string}`)
    : (models[id] ?? streamModel),
);
vi.mock("@/infrastructure/ai/provider-registry", () => ({
  registry: { languageModel },
}));

const { AiServiceImpl } = await import("../ai-service-impl");

const prefix = {
  guide: "GUIDE",
  materials: "[a] Pouť",
  website: "[w] Hasičské cvičení",
  municipalityContext: null,
  publicData: "## Počasí (ČHMÚ)\n\n[public:weather:0] Leden",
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
  });

  it("reviewChapter returns the model's review", async () => {
    const result = await new AiServiceImpl().reviewChapter("mock:review", {
      ...prefix,
      chapter: "Úvod",
      chapterText: "# Úvod\n\nZastupitelstvo se sešlo 5x.",
      chronicleText: "# Úvod\n\nZastupitelstvo se sešlo 5x.",
      pass: "read",
    });
    expect(result).toEqual(review);
  });
});

describe("AiServiceImpl requests to Anthropic", () => {
  const SONNET = "anthropic:claude-sonnet-5-5";
  const reviewInput = {
    ...prefix,
    chapter: "Úvod",
    chapterText: "# Úvod\n\nZastupitelstvo se sešlo 5x.",
    chronicleText: "# Úvod\n\nZastupitelstvo se sešlo 5x.",
    pass: "read" as const,
  };

  /** The request the writer sends for a chapter with this prefix. */
  async function writerRequest(modelId: string): Promise<AnthropicBody> {
    answer = "# Úvod\n\nText.";
    const { textStream, finalResult } = new AiServiceImpl().streamChapter(
      modelId,
      { ...prefix, outline: [], currentText: "", chapter: "Úvod" },
    );
    for await (const chunk of textStream) void chunk;
    expect((await finalResult).content).toBe("# Úvod\n\nText.");
    return requests.at(-1)!;
  }

  /**
   * Asks for JSON in plain text: no tools or output format, which Sonnet and
   * Opus 5.5 refuse (a forced tool) or which change the request before the
   * cached materials. Thinking may use part of the 16000 output tokens.
   */
  function expectPlainJsonRequest(body: AnthropicBody, writer: AnthropicBody) {
    expect(body).not.toHaveProperty("tools");
    expect(body).not.toHaveProperty("tool_choice");
    expect(body).not.toHaveProperty("output_config");
    expect(body.max_tokens).toBe(16000);
    expect(body.system).toEqual(writer.system);
    expect(body.messages[0].content[0]).toEqual(writer.messages[0].content[0]);
    expect(body.messages[0].content[0]).toMatchObject({
      cache_control: { type: "ephemeral" },
    });
    // The public data is cached with the rest, not sent after the breakpoint.
    expect((body.messages[0].content[0] as { text: string }).text).toContain(
      `VEŘEJNÁ DATA:\n${prefix.publicData}`,
    );
    // Nothing else differs that the cache depends on (thinking, tools…).
    const rest = ({
      messages: _m,
      max_tokens: _t,
      stream: _s,
      ...other
    }: AnthropicBody) => other;
    expect(rest(body)).toEqual(rest(writer));
  }

  it("reviewChapter starts its request like the writer's, through the cached materials", async () => {
    const writer = await writerRequest(SONNET);
    answer = `\`\`\`json\n${JSON.stringify(review)}\n\`\`\``;
    const result = await new AiServiceImpl().reviewChapter(SONNET, reviewInput);
    expect(result).toEqual(review);
    expectPlainJsonRequest(requests.at(-1)!, writer);
  });

  it.each(["anthropic:claude-sonnet-5-5", "anthropic:claude-opus-5-5"])(
    "planChronicle on %s starts its request like the writer's",
    async (modelId) => {
      const writer = await writerRequest(modelId);
      answer = JSON.stringify(plan);
      const result = await new AiServiceImpl().planChronicle(modelId, {
        ...prefix,
        outline: ["# Úvod"],
      });
      expect(result).toEqual(plan);
      expectPlainJsonRequest(requests.at(-1)!, writer);
    },
  );

  it("reviewChapter fails when the answer is not JSON", async () => {
    answer = "Kapitola je v pořádku.";
    await expect(
      new AiServiceImpl().reviewChapter(SONNET, reviewInput),
    ).rejects.toThrow("Odpověď modelu se nepodařilo přečíst.");
  });
});
