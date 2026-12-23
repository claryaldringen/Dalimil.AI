// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateText, streamText, wrapLanguageModel } from "ai";
import { createAnthropic } from "@ai-sdk/anthropic";
import type {
  LanguageModelV3,
  LanguageModelV3CallOptions,
  LanguageModelV3StreamPart,
  LanguageModelV3Usage,
} from "@ai-sdk/provider";
import type { NewAiUsage } from "@/domain/entities/ai-usage";
import { costHaler } from "@/lib/model-prices";
import { withUsageScope } from "@/lib/usage-scope";
import { usageMiddleware, usageRecorded } from "../usage-middleware";

const scope = {
  userId: "u1",
  municipalityId: "m1",
  chronicleEntryId: "c1",
  purpose: "write" as const,
};

const params: LanguageModelV3CallOptions = {
  prompt: [{ role: "user", content: [{ type: "text", text: "Ahoj" }] }],
};

/** Anthropic's usage as @ai-sdk/anthropic reports it: input without the cached tokens. */
const usage: LanguageModelV3Usage = {
  inputTokens: {
    total: 21_100,
    noCache: 100,
    cacheRead: 20_000,
    cacheWrite: 1_000,
  },
  outputTokens: { total: 50, text: undefined, reasoning: undefined },
  raw: {
    input_tokens: 100,
    output_tokens: 50,
    cache_read_input_tokens: 20_000,
    cache_creation_input_tokens: 1_000,
    server_tool_use: { web_search_requests: 2, web_fetch_requests: 1 },
  },
};

const sonnetCall = {
  modelId: "anthropic:claude-sonnet-5-5",
  inputTokens: 100,
  outputTokens: 50,
  cacheReadTokens: 20_000,
  cacheWriteTokens: 1_000,
  webSearches: 2,
  webFetches: 1,
};

/** A model whose stream holds its `finish` part back until `release()`. */
function fakeModel(
  options: {
    provider?: string;
    modelId?: string;
    generate?: () => Promise<never>;
  } = {},
) {
  let release: () => void = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  let cancelled = false;
  const parts: LanguageModelV3StreamPart[] = [
    { type: "stream-start", warnings: [] },
    { type: "text-start", id: "t" },
    { type: "text-delta", id: "t", delta: "Ahoj" },
    { type: "text-end", id: "t" },
    {
      type: "finish",
      usage,
      finishReason: { unified: "stop", raw: "end_turn" },
    },
  ];
  const model: LanguageModelV3 = {
    specificationVersion: "v3",
    provider: options.provider ?? "anthropic.messages",
    modelId: options.modelId ?? "claude-sonnet-5-5",
    supportedUrls: {},
    doGenerate:
      options.generate ??
      (async () => ({
        content: [{ type: "text", text: "Ahoj" }],
        finishReason: { unified: "stop", raw: "end_turn" },
        usage,
        warnings: [],
      })),
    async doStream() {
      let next = 0;
      return {
        stream: new ReadableStream<LanguageModelV3StreamPart>({
          async pull(controller) {
            const part = parts[next++];
            if (!part) return controller.close();
            if (part.type === "finish") await released;
            controller.enqueue(part);
          },
          cancel() {
            cancelled = true;
          },
        }),
      };
    },
  };
  return { model, release, wasCancelled: () => cancelled };
}

function recorder() {
  return vi.fn(async (_row: NewAiUsage) => {});
}

function metered(
  model: LanguageModelV3,
  record: (row: NewAiUsage) => Promise<void>,
) {
  return wrapLanguageModel({ model, middleware: usageMiddleware(record) });
}

async function readAll(stream: ReadableStream<LanguageModelV3StreamPart>) {
  const parts: LanguageModelV3StreamPart[] = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return parts;
    parts.push(value);
  }
}

let warn: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  error = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("usageMiddleware", () => {
  it("records a generated call with the scope, the four kinds of tokens and its cost", async () => {
    const record = recorder();
    const model = metered(fakeModel().model, record);

    const result = await withUsageScope(scope, () => model.doGenerate(params));

    expect(result.content).toEqual([{ type: "text", text: "Ahoj" }]);
    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith({
      ...scope,
      ...sonnetCall,
      costHaler: costHaler(sonnetCall),
    });
    expect(costHaler(sonnetCall)).toBeGreaterThan(0);
    expect(warn).not.toHaveBeenCalled();
  });

  it("records a streamed call once its finish part has come, with the scope it started in", async () => {
    const record = recorder();
    const fake = fakeModel();
    const model = metered(fake.model, record);

    const { stream } = await withUsageScope(scope, () =>
      model.doStream(params),
    );
    // Read outside the scope, as a route streams the answer after the turn began.
    const reader = stream.getReader();
    for (let n = 0; n < 4; n++) await reader.read();
    expect(record).not.toHaveBeenCalled();

    fake.release();
    const { value } = await reader.read();
    expect(value?.type).toBe("finish");
    expect((await reader.read()).done).toBe(true);
    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith({
      ...scope,
      ...sonnetCall,
      costHaler: costHaler(sonnetCall),
    });
  });

  it("passes every part of the stream through unchanged", async () => {
    const wrapped = fakeModel();
    const plain = fakeModel();
    wrapped.release();
    plain.release();
    const { stream } = await withUsageScope(scope, () =>
      metered(wrapped.model, async () => {}).doStream(params),
    );
    expect(await readAll(stream)).toEqual(
      await readAll((await plain.model.doStream(params)).stream),
    );
  });

  it("records nothing and throws nothing when the consumer cancels before the finish part", async () => {
    const record = recorder();
    const fake = fakeModel();
    const { stream } = await withUsageScope(scope, () =>
      metered(fake.model, record).doStream(params),
    );

    const reader = stream.getReader();
    await reader.read();
    await expect(reader.cancel("stopped")).resolves.toBeUndefined();

    expect(fake.wasCancelled()).toBe(true);
    expect(record).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it("records nothing for a call that fails, and lets its error through", async () => {
    const record = recorder();
    const failure = new Error("overloaded");
    const model = metered(
      fakeModel({ generate: () => Promise.reject(failure) }).model,
      record,
    );

    await expect(
      withUsageScope(scope, () => model.doGenerate(params)),
    ).rejects.toBe(failure);
    expect(record).not.toHaveBeenCalled();
  });

  it("logs a failed recording and still returns the call", async () => {
    const rejecting = vi.fn(async () => {
      throw new Error("database down");
    });
    const result = await withUsageScope(scope, () =>
      metered(fakeModel().model, rejecting).doGenerate(params),
    );
    expect(result.content).toEqual([{ type: "text", text: "Ahoj" }]);
    await vi.waitFor(() => expect(error).toHaveBeenCalledTimes(1));

    const throwing = vi.fn((): Promise<void> => {
      throw new Error("not even a promise");
    });
    const fake = fakeModel();
    fake.release();
    const { stream } = await withUsageScope(scope, () =>
      metered(fake.model, throwing).doStream(params),
    );
    expect((await readAll(stream)).at(-1)?.type).toBe("finish");
    expect(throwing).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(error).toHaveBeenCalledTimes(2));
  });

  it("records a call outside any scope without ids, as 'other', with one warning", async () => {
    const record = recorder();
    await metered(fakeModel().model, record).doGenerate(params);

    expect(record).toHaveBeenCalledWith({
      userId: null,
      municipalityId: null,
      chronicleEntryId: null,
      purpose: "other",
      ...sonnetCall,
      costHaler: costHaler(sonnetCall),
    });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain(
      "anthropic:claude-sonnet-5-5",
    );
  });

  it("records a simulated model's call at cost 0 under the app's model id", async () => {
    const record = recorder();
    const simulated = fakeModel({
      provider: "simulated.anthropic",
      modelId: "anthropic:claude-sonnet-5-5",
    }).model;

    await withUsageScope(scope, () =>
      metered(simulated, record).doGenerate(params),
    );

    expect(record).toHaveBeenCalledWith({
      ...scope,
      ...sonnetCall,
      costHaler: 0,
    });
  });

  it("names an OpenAI model by the app's id", async () => {
    const record = recorder();
    const gpt = fakeModel({ provider: "openai.responses", modelId: "gpt-4o" });
    await withUsageScope(scope, () =>
      metered(gpt.model, record).doGenerate(params),
    );
    expect(record.mock.calls[0][0]).toMatchObject({ modelId: "openai:gpt-4o" });
  });
});

describe("usageMiddleware with the Anthropic provider", () => {
  const body = {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "claude-sonnet-5-5",
    content: [{ type: "text", text: "Ahoj" }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: {
      input_tokens: 100,
      output_tokens: 50,
      cache_creation_input_tokens: 1_000,
      cache_read_input_tokens: 20_000,
      server_tool_use: { web_search_requests: 2, web_fetch_requests: 1 },
    },
  };

  const events = [
    {
      type: "message_start",
      message: {
        ...body,
        content: [],
        stop_reason: null,
        usage: {
          input_tokens: 100,
          output_tokens: 1,
          cache_creation_input_tokens: 1_000,
          cache_read_input_tokens: 20_000,
        },
      },
    },
    {
      type: "content_block_start",
      index: 0,
      content_block: { type: "text", text: "" },
    },
    {
      type: "content_block_delta",
      index: 0,
      delta: { type: "text_delta", text: "Ahoj" },
    },
    { type: "content_block_stop", index: 0 },
    {
      type: "message_delta",
      delta: { stop_reason: "end_turn", stop_sequence: null },
      usage: {
        output_tokens: 50,
        server_tool_use: { web_search_requests: 2, web_fetch_requests: 1 },
      },
    },
    { type: "message_stop" },
  ];

  function anthropicModel(answer: () => Response) {
    const provider = createAnthropic({
      apiKey: "test",
      fetch: async () => answer(),
    });
    return provider("claude-sonnet-5-5");
  }

  it("splits the tokens of a generated answer as Anthropic reports them", async () => {
    const record = recorder();
    const model = metered(
      anthropicModel(() => Response.json(body)),
      record,
    );

    await withUsageScope(scope, () => generateText({ model, prompt: "Ahoj" }));

    expect(record).toHaveBeenCalledWith({
      ...scope,
      ...sonnetCall,
      costHaler: costHaler(sonnetCall),
    });
  });

  it("splits the tokens of a streamed answer as Anthropic reports them", async () => {
    const record = recorder();
    const sse = events
      .map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
      .join("");
    const model = metered(
      anthropicModel(
        () =>
          new Response(sse, {
            headers: { "content-type": "text/event-stream" },
          }),
      ),
      record,
    );

    const result = withUsageScope(scope, () =>
      streamText({ model, prompt: "Ahoj" }),
    );
    expect(await result.text).toBe("Ahoj");

    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith({
      ...scope,
      ...sonnetCall,
      costHaler: costHaler(sonnetCall),
    });
  });
});

describe("usageRecorded", () => {
  it("resolves once every record started so far is written, without holding up the calls", async () => {
    const written: string[] = [];
    const slow = vi.fn(async (row: NewAiUsage) => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      written.push(row.purpose);
    });
    const model = metered(fakeModel().model, slow);

    await withUsageScope({ purpose: "write" }, () => model.doGenerate(params));
    await withUsageScope({ purpose: "review" }, () => model.doGenerate(params));
    expect(slow).toHaveBeenCalledTimes(2);
    expect(written).toEqual([]);

    await usageRecorded();
    expect(written.sort()).toEqual(["review", "write"]);
  });

  it("does not reject when a record fails", async () => {
    const rejecting = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      throw new Error("database down");
    });
    await withUsageScope(scope, () =>
      metered(fakeModel().model, rejecting).doGenerate(params),
    );

    await expect(usageRecorded()).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledTimes(1);
  });
});
