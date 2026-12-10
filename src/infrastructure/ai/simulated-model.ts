import { randomUUID } from "crypto";
import { existsSync } from "fs";
import { mkdir, readFile, rename, unlink, writeFile } from "fs/promises";
import { join, resolve } from "path";
import { PDFParse } from "pdf-parse";
import type {
  LanguageModelV3,
  LanguageModelV3CallOptions,
  LanguageModelV3Content,
  LanguageModelV3FinishReason,
  LanguageModelV3StreamPart,
  LanguageModelV3Usage,
} from "@ai-sdk/provider";
import { pageText } from "@/lib/page-text";
import { isPrivateUrl } from "@/lib/url-safety";

/**
 * A stand-in for a real model during development: every call is written to
 * `<dir>/requests/<id>.json` and answered by whoever writes
 * `<dir>/responses/<id>.json` – in practice a Claude Code subagent on the
 * developer's subscription (see docs/dev/simulated-models.md). No request
 * leaves the machine.
 */

export const SIMULATED_MODEL_DIR = ".dev-model";
const DEFAULT_POLL_MS = 500;
const DEFAULT_TIMEOUT_MS = 15 * 60 * 1000;

export interface SimulatedRequest {
  id: string;
  modelId: string;
  createdAt: string;
  /** The prompt as the API would get it; file data is replaced by `path`. */
  prompt: unknown;
  /** The app's tools; a tool the provider runs (web search) has its id. */
  tools: {
    name: string;
    description?: string;
    provider?: string;
    inputSchema: unknown;
  }[];
  toolChoice: unknown;
  responseFormat: unknown;
  maxOutputTokens?: number;
  /**
   * Set when this request goes on with an earlier answer: the prompt ends
   * with that answer so far, the page the model asked to read in it.
   */
  continues?: string;
}

/** A web search the model ran itself (the provider's web search tool). */
export interface SimulatedWebSearch {
  query: string;
  results: {
    url: string;
    title: string;
    pageAge?: string | null;
    /**
     * What the page says, as far as the answer uses it. The real API keeps
     * the content encrypted for the model's later calls; here it stays plain
     * so the next stand-in model can read what was found.
     */
    content?: string;
  }[];
}

export interface SimulatedResponse {
  text?: string;
  toolCalls?: { toolName: string; input: unknown }[];
  /** Searches run before the text, as the provider runs them in one answer. */
  webSearches?: SimulatedWebSearch[];
  /**
   * A page to read after the text (the provider's page reading): the app
   * downloads it and asks the stand-in to go on with its answer.
   */
  webFetch?: { url: string };
}

/** What a page says, or why it could not be read (the API's error code). */
export type SimulatedPage =
  | { ok: true; title: string | null; text: string }
  | { ok: false; error: string };

const WEB_SEARCH_TOOL_ID = "anthropic.web_search_20250305";
const WEB_FETCH_TOOL_ID = "anthropic.web_fetch_20250910";
/** Pages one answer may read, as the app allows the real model. */
const MAX_PAGES_PER_ANSWER = 5;
const PAGE_TEXT_LIMIT = 40_000;

/** The text of a PDF: the provider reads PDF documents, the stand-in their text. */
async function pdfText(response: Response): Promise<string> {
  const parser = new PDFParse({
    data: new Uint8Array(await response.arrayBuffer()),
  });
  try {
    return (await parser.getText({ pageJoiner: "" })).text;
  } finally {
    await parser.destroy();
  }
}

/** Downloads a page for the stand-in the way the provider would read it. */
export async function downloadPage(
  url: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SimulatedPage> {
  try {
    if (isPrivateUrl(url)) return { ok: false, error: "url_not_allowed" };
    const response = await fetchImpl(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; Dalimil/1.0)" },
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) return { ok: false, error: "url_not_accessible" };
    const type = response.headers.get("content-type") ?? "";
    if (type.startsWith("application/pdf")) {
      const text = await pdfText(response);
      return { ok: true, title: null, text: text.slice(0, PAGE_TEXT_LIMIT) };
    }
    if (!type.startsWith("text/")) {
      return { ok: false, error: "unsupported_content_type" };
    }
    const body = await response.text();
    const page = type.includes("html")
      ? pageText(body)
      : { title: null, text: body };
    return { ...page, ok: true, text: page.text.slice(0, PAGE_TEXT_LIMIT) };
  } catch {
    return { ok: false, error: "url_not_accessible" };
  }
}

export function shouldSimulateModels(env: {
  SIMULATE_MODELS?: string;
  NODE_ENV?: string;
}): boolean {
  return env.SIMULATE_MODELS === "1" && env.NODE_ENV !== "production";
}

const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "application/pdf": "pdf",
  "text/plain": "txt",
};

const ZERO_USAGE: LanguageModelV3Usage = {
  inputTokens: {
    total: 0,
    noCache: 0,
    cacheRead: 0,
    cacheWrite: 0,
  },
  outputTokens: { total: 0, text: 0, reasoning: 0 },
};

function toBytes(data: unknown): Uint8Array | null {
  if (data instanceof Uint8Array) return data;
  if (typeof data === "string" && !/^[a-z]+:\/\//i.test(data)) {
    return Buffer.from(data, "base64");
  }
  return null;
}

/** Writes file parts to `files/` and replaces their data with the path. */
async function externalizeFiles(
  prompt: LanguageModelV3CallOptions["prompt"],
  filesDir: string,
  id: string,
): Promise<unknown> {
  let n = 0;
  const messages = [];
  for (const message of prompt) {
    if (!Array.isArray(message.content)) {
      messages.push(message);
      continue;
    }
    const content = [];
    for (const part of message.content as unknown as Array<
      Record<string, unknown>
    >) {
      const bytes = part.type === "file" ? toBytes(part.data) : null;
      if (!bytes) {
        content.push(part);
        continue;
      }
      await mkdir(filesDir, { recursive: true });
      const mediaType = String(part.mediaType ?? "");
      const path = join(
        filesDir,
        `${id}-${++n}.${EXTENSIONS[mediaType] ?? "bin"}`,
      );
      await writeFile(path, bytes);
      const { data: _data, ...rest } = part;
      void _data;
      content.push({ ...rest, path });
    }
    messages.push({ ...message, content });
  }
  return messages;
}

function abortError(): Error {
  const error = new Error("The simulated model call was aborted.");
  error.name = "AbortError";
  return error;
}

async function writeAtomically(path: string, text: string) {
  const tmp = `${path}.tmp`;
  await writeFile(tmp, text);
  await rename(tmp, path);
}

export function createSimulatedModel(
  modelId: string,
  options: {
    dir?: string;
    pollMs?: number;
    timeoutMs?: number;
    /** Reads a page the stand-in asks for; downloads it by default. */
    fetchPage?: (url: string) => Promise<SimulatedPage>;
  } = {},
): LanguageModelV3 {
  // Statically scoped, so a production build does not trace the whole project.
  const dir = options.dir
    ? resolve(/* turbopackIgnore: true */ options.dir)
    : join(process.cwd(), SIMULATED_MODEL_DIR);
  const pollMs = options.pollMs ?? DEFAULT_POLL_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchPage = options.fetchPage ?? downloadPage;
  const [provider] = modelId.split(":");

  async function ask(
    call: LanguageModelV3CallOptions,
    continues?: string,
  ): Promise<{ id: string; response: SimulatedResponse }> {
    const id = randomUUID();
    const requestsDir = join(dir, "requests");
    const responsesDir = join(dir, "responses");
    const doneDir = join(dir, "done");
    await Promise.all(
      [requestsDir, responsesDir, doneDir].map((d) =>
        mkdir(d, { recursive: true }),
      ),
    );
    const request: SimulatedRequest = {
      id,
      modelId,
      createdAt: new Date().toISOString(),
      prompt: await externalizeFiles(call.prompt, join(dir, "files"), id),
      tools: (call.tools ?? []).map((t) =>
        t.type === "function"
          ? {
              name: t.name,
              description: t.description,
              inputSchema: t.inputSchema,
            }
          : { name: t.name, provider: t.id, inputSchema: null },
      ),
      toolChoice: call.toolChoice ?? null,
      responseFormat: call.responseFormat ?? null,
      maxOutputTokens: call.maxOutputTokens,
      ...(continues ? { continues } : {}),
    };
    const requestPath = join(requestsDir, `${id}.json`);
    const responsePath = join(responsesDir, `${id}.json`);
    await writeAtomically(requestPath, JSON.stringify(request, null, 2));

    const deadline = Date.now() + timeoutMs;
    while (!existsSync(responsePath)) {
      if (call.abortSignal?.aborted) {
        await unlink(requestPath).catch(() => {});
        throw abortError();
      }
      if (Date.now() >= deadline) {
        await unlink(requestPath).catch(() => {});
        throw new Error(
          `Simulated model ${modelId} did not answer within ${timeoutMs} ms.`,
        );
      }
      await new Promise((r) => setTimeout(r, pollMs));
    }

    const raw = await readFile(responsePath, "utf8");
    await rename(requestPath, join(doneDir, `${id}.request.json`)).catch(
      () => {},
    );
    await rename(responsePath, join(doneDir, `${id}.response.json`));
    try {
      return { id, response: JSON.parse(raw) as SimulatedResponse };
    } catch {
      throw new Error(
        `Simulated model ${modelId}: the answer ${id}.json is not valid JSON.`,
      );
    }
  }

  function toolNameOf(
    tools: LanguageModelV3CallOptions["tools"],
    id: string,
    fallback: string,
  ): string {
    return (
      tools?.find((t) => t.type === "provider" && t.id === id)?.name ?? fallback
    );
  }

  /** The searches and the text of one response, as the provider sends them. */
  function searchesAndText(
    id: string,
    response: SimulatedResponse,
    tools: LanguageModelV3CallOptions["tools"],
  ): LanguageModelV3Content[] {
    const content: LanguageModelV3Content[] = [];
    const webSearchTool = toolNameOf(tools, WEB_SEARCH_TOOL_ID, "webSearch");
    (response.webSearches ?? []).forEach((search, n) => {
      const toolCallId = `srvtoolu_${id}_${n}`;
      content.push(
        {
          type: "tool-call",
          toolCallId,
          toolName: webSearchTool,
          input: JSON.stringify({ query: search.query }),
          providerExecuted: true,
        },
        {
          type: "tool-result",
          toolCallId,
          toolName: webSearchTool,
          result: search.results.map((r) => ({
            type: "web_search_result",
            url: r.url,
            title: r.title,
            pageAge: r.pageAge ?? null,
            encryptedContent: r.content ?? "",
          })),
        },
      );
    });
    if (response.text) content.push({ type: "text", text: response.text });
    return content;
  }

  /** The page reading as the provider sends it: the call and the page. */
  async function readPage(
    id: string,
    url: string,
    tools: LanguageModelV3CallOptions["tools"],
  ): Promise<LanguageModelV3Content[]> {
    const toolName = toolNameOf(tools, WEB_FETCH_TOOL_ID, "webFetch");
    const toolCallId = `srvtoolu_${id}_fetch`;
    const page = await fetchPage(url);
    return [
      {
        type: "tool-call",
        toolCallId,
        toolName,
        input: JSON.stringify({ url }),
        providerExecuted: true,
      },
      page.ok
        ? {
            type: "tool-result",
            toolCallId,
            toolName,
            result: {
              type: "web_fetch_result",
              url,
              retrievedAt: new Date().toISOString(),
              content: {
                type: "document",
                title: page.title,
                source: {
                  type: "text",
                  mediaType: "text/plain",
                  data: page.text,
                },
              },
            },
          }
        : {
            type: "tool-result",
            toolCallId,
            toolName,
            isError: true,
            result: {
              type: "web_fetch_tool_result_error",
              errorCode: page.error,
            },
          },
    ];
  }

  /** The answer so far as the last message of the prompt, for going on. */
  function asAssistantMessage(content: LanguageModelV3Content[]) {
    return {
      role: "assistant" as const,
      content: content.map((part) => {
        if (part.type === "tool-call") {
          return {
            type: "tool-call" as const,
            toolCallId: part.toolCallId,
            toolName: part.toolName,
            input: JSON.parse(part.input),
            providerExecuted: true,
          };
        }
        if (part.type === "tool-result") {
          return {
            type: "tool-result" as const,
            toolCallId: part.toolCallId,
            toolName: part.toolName,
            output: {
              type: part.isError ? ("error-json" as const) : ("json" as const),
              value: part.result,
            },
          };
        }
        return part;
      }),
    } as LanguageModelV3CallOptions["prompt"][number];
  }

  /**
   * Asks the stand-in, and when it wants to read a page, reads it and asks
   * it to go on – one answer, as the provider runs its tools within one.
   */
  async function answer(call: LanguageModelV3CallOptions): Promise<{
    content: LanguageModelV3Content[];
    finishReason: LanguageModelV3FinishReason;
  }> {
    const content: LanguageModelV3Content[] = [];
    let first: string | undefined;
    for (let pages = 0; ; pages++) {
      const next = first
        ? { ...call, prompt: [...call.prompt, asAssistantMessage(content)] }
        : call;
      const { id, response } = await ask(next, first);
      first ??= id;
      content.push(...searchesAndText(id, response, call.tools));
      if (response.webFetch?.url && pages < MAX_PAGES_PER_ANSWER) {
        content.push(
          ...(await readPage(id, response.webFetch.url, call.tools)),
        );
        continue;
      }
      (response.toolCalls ?? []).forEach((toolCall, n) => {
        content.push({
          type: "tool-call",
          toolCallId: `call_${id}_${n}`,
          toolName: toolCall.toolName,
          input: JSON.stringify(toolCall.input ?? {}),
        });
      });
      const hasToolCalls = (response.toolCalls ?? []).length > 0;
      return {
        content,
        finishReason: {
          unified: hasToolCalls ? "tool-calls" : "stop",
          raw: undefined,
        },
      };
    }
  }

  return {
    specificationVersion: "v3",
    provider: `simulated.${provider}`,
    modelId,
    supportedUrls: {},
    async doGenerate(call) {
      return {
        ...(await answer(call)),
        usage: ZERO_USAGE,
        warnings: [],
      };
    },
    async doStream(call) {
      const { content, finishReason } = await answer(call);
      const parts: LanguageModelV3StreamPart[] = [
        { type: "stream-start", warnings: [] },
      ];
      content.forEach((part, n) => {
        if (part.type === "text") {
          const id = `text-${n}`;
          parts.push(
            { type: "text-start", id },
            { type: "text-delta", id, delta: part.text },
            { type: "text-end", id },
          );
        } else {
          parts.push(part as LanguageModelV3StreamPart);
        }
      });
      parts.push({ type: "finish", usage: ZERO_USAGE, finishReason });
      return {
        stream: new ReadableStream<LanguageModelV3StreamPart>({
          start(controller) {
            for (const part of parts) controller.enqueue(part);
            controller.close();
          },
        }),
      };
    },
  };
}
