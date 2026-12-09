import { randomUUID } from "crypto";
import { existsSync } from "fs";
import { mkdir, readFile, rename, unlink, writeFile } from "fs/promises";
import { join, resolve } from "path";
import type {
  LanguageModelV3,
  LanguageModelV3CallOptions,
  LanguageModelV3Content,
  LanguageModelV3FinishReason,
  LanguageModelV3StreamPart,
  LanguageModelV3Usage,
} from "@ai-sdk/provider";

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
}

const WEB_SEARCH_TOOL_ID = "anthropic.web_search_20250305";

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
  options: { dir?: string; pollMs?: number; timeoutMs?: number } = {},
): LanguageModelV3 {
  // Statically scoped, so a production build does not trace the whole project.
  const dir = options.dir
    ? resolve(/* turbopackIgnore: true */ options.dir)
    : join(process.cwd(), SIMULATED_MODEL_DIR);
  const pollMs = options.pollMs ?? DEFAULT_POLL_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const [provider] = modelId.split(":");

  async function ask(
    call: LanguageModelV3CallOptions,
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

  function toContent(
    id: string,
    response: SimulatedResponse,
    tools: LanguageModelV3CallOptions["tools"],
  ): {
    content: LanguageModelV3Content[];
    finishReason: LanguageModelV3FinishReason;
  } {
    const content: LanguageModelV3Content[] = [];
    const webSearchTool =
      tools?.find((t) => t.type === "provider" && t.id === WEB_SEARCH_TOOL_ID)
        ?.name ?? "webSearch";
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
    (response.toolCalls ?? []).forEach((call, n) => {
      content.push({
        type: "tool-call",
        toolCallId: `call_${id}_${n}`,
        toolName: call.toolName,
        input: JSON.stringify(call.input ?? {}),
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

  return {
    specificationVersion: "v3",
    provider: `simulated.${provider}`,
    modelId,
    supportedUrls: {},
    async doGenerate(call) {
      const { id, response } = await ask(call);
      return {
        ...toContent(id, response, call.tools),
        usage: ZERO_USAGE,
        warnings: [],
      };
    },
    async doStream(call) {
      const { id, response } = await ask(call);
      const { content, finishReason } = toContent(id, response, call.tools);
      const parts: LanguageModelV3StreamPart[] = [
        { type: "stream-start", warnings: [] },
      ];
      for (const part of content) {
        if (part.type === "text") {
          parts.push(
            { type: "text-start", id: "text" },
            { type: "text-delta", id: "text", delta: part.text },
            { type: "text-end", id: "text" },
          );
        } else {
          parts.push(part as LanguageModelV3StreamPart);
        }
      }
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
