import type {
  JSONValue,
  LanguageModelV3,
  LanguageModelV3Middleware,
  LanguageModelV3StreamPart,
  LanguageModelV3Usage,
  SharedV3ProviderMetadata,
} from "@ai-sdk/provider";
import type { NewAiUsage } from "@/domain/entities/ai-usage";
import { costHaler, type CallUsage } from "@/lib/model-prices";
import {
  currentUsageScope,
  inUsageScope,
  type UsageScope,
} from "@/lib/usage-scope";

/*
 * Where a finished call reports its usage (read in ai 6.0.111,
 * @ai-sdk/anthropic 3.0.53 and @ai-sdk/openai 3.0.39):
 *
 * - doGenerate: `result.usage`. doStream: `usage` of the single `finish`
 *   part, the last one; no part before it carries usage, so a stream
 *   cancelled or broken off before `finish` has nothing to record.
 * - `usage.inputTokens.noCache` is input without cached tokens (Anthropic
 *   `input_tokens`; OpenAI `prompt_tokens` minus `cached_tokens`),
 *   `.cacheRead` is Anthropic `cache_read_input_tokens` / OpenAI
 *   `cached_tokens`, `.cacheWrite` is Anthropic `cache_creation_input_tokens`
 *   (OpenAI has none), `.total` the three together.
 *   `usage.outputTokens.total` includes reasoning tokens.
 * - Anthropic runs web search and web fetch itself, so the standard usage
 *   does not count them; Anthropic's raw usage does, in
 *   `server_tool_use.web_search_requests` and `.web_fetch_requests`. The
 *   provider passes the raw usage on as `usage.raw` and as
 *   `providerMetadata.anthropic.usage` – for a stream merged from
 *   `message_start` and `message_delta`, where the counts arrive.
 */

export type UsageRecorder = (row: NewAiUsage) => Promise<void>;

/** A count from the provider: a whole number, 0 when missing or nonsense. */
function amount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : 0;
}

function field(value: JSONValue | undefined, key: string): JSONValue {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value[key] ?? null)
    : null;
}

/** The app's id of a model (`anthropic:claude-sonnet-5-5`) and whether it is a stand-in. */
function identify(model: LanguageModelV3): {
  modelId: string;
  simulated: boolean;
} {
  // Providers are named `anthropic.messages`, `openai.responses`, …; a
  // stand-in is `simulated.anthropic` and its model id is the app's already.
  const provider = model.provider.split(".")[0];
  return provider === "simulated"
    ? { modelId: model.modelId, simulated: true }
    : { modelId: `${provider}:${model.modelId}`, simulated: false };
}

function rowOf(
  model: LanguageModelV3,
  scope: UsageScope,
  usage: LanguageModelV3Usage,
  providerMetadata: SharedV3ProviderMetadata | undefined,
): NewAiUsage {
  const { modelId, simulated } = identify(model);
  const input = usage.inputTokens;
  const cacheReadTokens = amount(input.cacheRead);
  const cacheWriteTokens = amount(input.cacheWrite);
  const serverTools = field(
    usage.raw ?? providerMetadata?.anthropic?.usage,
    "server_tool_use",
  );
  const call: CallUsage = {
    modelId,
    inputTokens:
      input.noCache !== undefined
        ? amount(input.noCache)
        : amount((input.total ?? 0) - cacheReadTokens - cacheWriteTokens),
    outputTokens: amount(usage.outputTokens.total),
    cacheReadTokens,
    cacheWriteTokens,
    webSearches: amount(field(serverTools, "web_search_requests")),
    webFetches: amount(field(serverTools, "web_fetch_requests")),
  };
  return { ...scope, ...call, costHaler: simulated ? 0 : costHaler(call) };
}

/** Records still being written; each one settles without rejecting. */
const pending = new Set<Promise<void>>();

/** Records a finished call without waiting for it; never throws. */
function save(record: UsageRecorder, scoped: boolean, row: () => NewAiUsage) {
  const write = (async () => {
    try {
      const value = row();
      if (!scoped) {
        console.warn(
          `Model call outside a usage scope (${value.modelId}): recorded without user and chronicle`,
        );
      }
      await record(value);
    } catch (error) {
      console.error("Could not record the usage of a model call:", error);
    }
  })();
  pending.add(write);
  void write.then(() => pending.delete(write));
}

/**
 * Resolves once every record started so far has been written or has failed;
 * never rejects. Recording does not hold up the model call, so a script
 * awaits this before it exits, or it may lose the last rows.
 */
export async function usageRecorded(): Promise<void> {
  await Promise.allSettled([...pending]);
}

/**
 * Records the usage of every call of the wrapped model – generated or
 * streamed – with the usage scope the call started in. Recording runs beside
 * the call: it neither delays nor fails it.
 */
export function usageMiddleware(
  record: UsageRecorder,
): LanguageModelV3Middleware {
  return {
    specificationVersion: "v3",

    async wrapGenerate({ doGenerate, model }) {
      const scope = currentUsageScope();
      const scoped = inUsageScope();
      const result = await doGenerate();
      save(record, scoped, () =>
        rowOf(model, scope, result.usage, result.providerMetadata),
      );
      return result;
    },

    async wrapStream({ doStream, model }) {
      // Read now: the stream is consumed later, often outside the scope.
      const scope = currentUsageScope();
      const scoped = inUsageScope();
      const { stream, ...rest } = await doStream();
      const metered = new TransformStream<
        LanguageModelV3StreamPart,
        LanguageModelV3StreamPart
      >({
        // Only the finish part carries usage, so a stream cancelled or broken
        // off before it records nothing.
        transform(part, controller) {
          if (part.type === "finish") {
            save(record, scoped, () =>
              rowOf(model, scope, part.usage, part.providerMetadata),
            );
          }
          controller.enqueue(part);
        },
      });
      return { ...rest, stream: stream.pipeThrough(metered) };
    },
  };
}
