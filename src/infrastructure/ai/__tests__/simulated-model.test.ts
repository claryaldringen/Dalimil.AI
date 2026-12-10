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
import { anthropic } from "@ai-sdk/anthropic";
import {
  createSimulatedModel,
  downloadPage,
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

async function waitForRequest(except?: string): Promise<SimulatedRequest> {
  for (let i = 0; i < 400; i++) {
    const file = requestFiles().find((f) => f !== `${except}.json`);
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
async function answer(
  response: SimulatedResponse,
  after?: SimulatedRequest,
): Promise<SimulatedRequest> {
  const request = await waitForRequest(after?.id);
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

  it("answers with web searches the model ran itself", async () => {
    const result = streamText({
      model: model(),
      tools: { webSearch: anthropic.tools.webSearch_20250305({ maxUses: 3 }) },
      prompt: "Co se stalo v Česku v roce 2024?",
    });
    const request = await answer({
      webSearches: [
        {
          query: "události Česko 2024",
          results: [
            {
              url: "https://cs.wikipedia.org/wiki/2024",
              title: "2024",
              content: "26. května – Česko vyhrálo mistrovství světa v hokeji.",
            },
          ],
        },
      ],
      text: "Česko vyhrálo mistrovství světa v hokeji.",
    });
    expect(request.tools).toEqual([
      {
        name: "webSearch",
        provider: "anthropic.web_search_20250305",
        inputSchema: null,
      },
    ]);
    const content = await result.content;
    expect(content.map((p) => p.type)).toEqual([
      "tool-call",
      "tool-result",
      "text",
    ]);
    expect(content[0]).toMatchObject({
      toolName: "webSearch",
      input: { query: "události Česko 2024" },
      providerExecuted: true,
    });
    expect(content[1]).toMatchObject({
      toolName: "webSearch",
      output: [
        {
          type: "web_search_result",
          url: "https://cs.wikipedia.org/wiki/2024",
          title: "2024",
          // What the page says: the real API keeps it encrypted for the
          // model's later calls; the stand-in models read it in plain text.
          encryptedContent:
            "26. května – Česko vyhrálo mistrovství světa v hokeji.",
        },
      ],
    });
    expect(await result.finishReason).toBe("stop");
  });

  it("reads a page the stand-in asks for and lets it go on with it", async () => {
    const url = "https://www.irozhlas.cz/povodne";
    const fetchPage = vi.fn(async () => ({
      ok: true as const,
      title: "Povodně 2024",
      text: "V září 2024 zasáhly Česko povodně.",
    }));
    const result = streamText({
      model: createSimulatedModel("anthropic:claude-haiku-x", {
        dir,
        pollMs: 5,
        fetchPage,
      }),
      tools: { webFetch: anthropic.tools.webFetch_20250910({ maxUses: 3 }) },
      prompt: "Co povodně?",
    });
    const first = await answer({ text: "Přečtu si to.", webFetch: { url } });
    const second = await answer(
      { text: "V září zasáhly Česko povodně." },
      first,
    );
    expect(fetchPage).toHaveBeenCalledWith(url);
    // The stand-in goes on with its own answer, the page in it.
    expect(second.continues).toBe(first.id);
    const prompt = second.prompt as { role: string; content: unknown }[];
    expect(prompt.at(-1)?.role).toBe("assistant");
    expect(JSON.stringify(prompt.at(-1)?.content)).toContain(
      "V září 2024 zasáhly Česko povodně.",
    );

    const content = await result.content;
    expect(content.map((p) => p.type)).toEqual([
      "text",
      "tool-call",
      "tool-result",
      "text",
    ]);
    expect(content[1]).toMatchObject({
      toolName: "webFetch",
      input: { url },
      providerExecuted: true,
    });
    expect(content[2]).toMatchObject({
      toolName: "webFetch",
      output: {
        type: "web_fetch_result",
        url,
        content: {
          type: "document",
          title: "Povodně 2024",
          source: {
            type: "text",
            mediaType: "text/plain",
            data: "V září 2024 zasáhly Česko povodně.",
          },
        },
      },
    });
    expect(content[3]).toMatchObject({
      type: "text",
      text: "V září zasáhly Česko povodně.",
    });
  });

  it("tells the stand-in when a page cannot be read", async () => {
    const result = streamText({
      model: createSimulatedModel("anthropic:claude-haiku-x", {
        dir,
        pollMs: 5,
        fetchPage: async () => ({ ok: false, error: "url_not_accessible" }),
      }),
      tools: { webFetch: anthropic.tools.webFetch_20250910({ maxUses: 3 }) },
      prompt: "Co povodně?",
    });
    const first = await answer({
      webFetch: { url: "https://www.wikiwand.com/cs/2024" },
    });
    const second = await answer(
      { text: "Stránku se nepodařilo přečíst." },
      first,
    );
    expect(JSON.stringify(second.prompt)).toContain("url_not_accessible");
    const content = await result.content;
    expect(content.map((p) => p.type)).toEqual([
      "tool-call",
      "tool-error",
      "text",
    ]);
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

/** A one-page PDF with a line of text (ASCII). */
function textPdf(line: string): Buffer {
  const stream = `BT /F1 10 Tf 10 100 Td (${line}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [4 0 R] /Count 1 >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 200] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) pdf += `${String(o).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

describe("downloadPage", () => {
  it("reads the text of a PDF, as the provider reads PDF documents", async () => {
    const pdf = textPdf("Berounka ve Zbecne kulminovala 15. zari.");
    const fetchImpl = vi.fn(
      async () =>
        new Response(new Uint8Array(pdf), {
          headers: { "content-type": "application/pdf" },
        }),
    );
    const page = await downloadPage(
      "https://www.chmi.cz/documents/povoden.pdf",
      fetchImpl as unknown as typeof fetch,
    );
    expect(page).toMatchObject({ ok: true });
    expect(page.ok && page.text).toContain(
      "Berounka ve Zbecne kulminovala 15. zari.",
    );
  });

  it("still refuses what is neither text nor a PDF", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(new Uint8Array([1, 2, 3]), {
          headers: { "content-type": "image/png" },
        }),
    );
    const page = await downloadPage(
      "https://www.chmi.cz/mapa.png",
      fetchImpl as unknown as typeof fetch,
    );
    expect(page).toEqual({ ok: false, error: "unsupported_content_type" });
  });
});
