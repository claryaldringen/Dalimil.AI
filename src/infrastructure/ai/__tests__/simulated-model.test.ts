import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { generateText, Output, streamText, tool } from "ai";
import { z } from "zod";
import {
  createSimulatedModel,
  shouldSimulateModels,
  type SimulatedRequest,
  type SimulatedResponse,
} from "../simulated-model";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "simulated-model-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function requestFiles(): string[] {
  try {
    return readdirSync(join(dir, "requests")).filter((f) =>
      f.endsWith(".json"),
    );
  } catch {
    return [];
  }
}

async function waitForRequest(): Promise<SimulatedRequest> {
  for (let i = 0; i < 400; i++) {
    const [file] = requestFiles();
    if (file) {
      return JSON.parse(
        readFileSync(join(dir, "requests", file), "utf8"),
      ) as SimulatedRequest;
    }
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error("no request was written");
}

/** Waits for the first request and answers it, as the responder would. */
async function answer(response: SimulatedResponse): Promise<SimulatedRequest> {
  const request = await waitForRequest();
  writeFileSync(
    join(dir, "responses", `${request.id}.json`),
    JSON.stringify(response),
  );
  return request;
}

const model = () =>
  createSimulatedModel("anthropic:claude-haiku-x", { dir, pollMs: 5 });

describe("simulated model", () => {
  it("writes the request and returns the text answer", async () => {
    const done = generateText({
      model: model(),
      system: "Jsi Dalimil.",
      prompt: "Ahoj",
    });
    const request = await answer({ text: "Dobrý den." });
    expect(request.modelId).toBe("anthropic:claude-haiku-x");
    expect(JSON.stringify(request.prompt)).toContain("Jsi Dalimil.");
    expect((await done).text).toBe("Dobrý den.");
    expect(readdirSync(join(dir, "done"))).toHaveLength(2);
  });

  it("answers with tool calls the app then runs", async () => {
    const saveFacts = tool({
      description: "Saves facts",
      inputSchema: z.object({ fact: z.string() }),
      execute: async () => ({ ok: true }),
    });
    const done = generateText({
      model: model(),
      tools: { saveFacts },
      prompt: "Ulož fakt",
    });
    const request = await answer({
      toolCalls: [{ toolName: "saveFacts", input: { fact: "Nová škola" } }],
    });
    expect(request.tools.map((t) => t.name)).toEqual(["saveFacts"]);
    const result = await done;
    expect(result.toolCalls[0]).toMatchObject({
      toolName: "saveFacts",
      input: { fact: "Nová škola" },
    });
  });

  it("streams the answer", async () => {
    const result = streamText({ model: model(), prompt: "Ahoj" });
    await answer({ text: "Dobrý den." });
    expect(await result.text).toBe("Dobrý den.");
  });

  it("answers a structured request with JSON", async () => {
    const done = generateText({
      model: model(),
      prompt: "Plán",
      output: Output.object({ schema: z.object({ n: z.number() }) }),
    });
    const request = await answer({ text: '{"n": 3}' });
    expect(request.responseFormat).toMatchObject({ type: "json" });
    expect((await done).output).toEqual({ n: 3 });
  });

  it("saves attached files for the answering model", async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const done = generateText({
      model: model(),
      messages: [
        {
          role: "user",
          content: [{ type: "file", data: bytes, mediaType: "image/png" }],
        },
      ],
    });
    const request = await answer({ text: "Obrázek." });
    const path = JSON.stringify(request.prompt).match(/"path":"([^"]+)"/)![1];
    expect(new Uint8Array(readFileSync(path))).toEqual(bytes);
    await done;
  });

  it("stops waiting when aborted", async () => {
    const controller = new AbortController();
    const done = generateText({
      model: model(),
      prompt: "Ahoj",
      abortSignal: controller.signal,
      maxRetries: 0,
    });
    await waitForRequest();
    controller.abort();
    await expect(done).rejects.toThrow();
    expect(requestFiles()).toEqual([]);
  });

  it("gives up after the timeout", async () => {
    const quick = createSimulatedModel("anthropic:claude-haiku-x", {
      dir,
      pollMs: 5,
      timeoutMs: 50,
    });
    await expect(
      generateText({ model: quick, prompt: "Ahoj", maxRetries: 0 }),
    ).rejects.toThrow("did not answer within 50 ms");
  });

  it("names the file when the answer is not JSON", async () => {
    const done = generateText({
      model: model(),
      prompt: "Ahoj",
      maxRetries: 0,
    });
    const request = await waitForRequest();
    writeFileSync(join(dir, "responses", `${request.id}.json`), "nope");
    await expect(done).rejects.toThrow(`${request.id}.json`);
  });

  it("simulates only when asked and never in production", () => {
    expect(
      shouldSimulateModels({ SIMULATE_MODELS: "1", NODE_ENV: "development" }),
    ).toBe(true);
    expect(
      shouldSimulateModels({ SIMULATE_MODELS: "1", NODE_ENV: "production" }),
    ).toBe(false);
    expect(shouldSimulateModels({ NODE_ENV: "development" })).toBe(false);
  });
});

describe("provider registry", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("hands out simulated models when asked", async () => {
    vi.stubEnv("SIMULATE_MODELS", "1");
    vi.resetModules();
    const { registry } = await import("../provider-registry");
    expect(registry.languageModel("anthropic:claude-haiku-4-5")).toMatchObject({
      provider: "simulated.anthropic",
      modelId: "anthropic:claude-haiku-4-5",
    });
    expect(registry.languageModel("openai:gpt-5")).toMatchObject({
      provider: "simulated.openai",
    });
  });

  it("hands out the real models otherwise", async () => {
    vi.stubEnv("SIMULATE_MODELS", "");
    vi.resetModules();
    const { registry } = await import("../provider-registry");
    expect(
      registry.languageModel("anthropic:claude-haiku-4-5").provider,
    ).not.toMatch(/^simulated/);
  });
});
