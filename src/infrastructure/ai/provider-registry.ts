import {
  experimental_createProviderRegistry as createProviderRegistry,
  NoSuchModelError,
} from "ai";
import type { ProviderV3 } from "@ai-sdk/provider";
import { anthropic } from "@ai-sdk/anthropic";
import { openai } from "@ai-sdk/openai";
import type { NewAiUsage } from "@/domain/entities/ai-usage";
import { createSimulatedModel, shouldSimulateModels } from "./simulated-model";
import { usageMiddleware } from "./usage-middleware";

/**
 * Writes the usage of a call through the container, loaded at the first
 * call: the container imports this registry, and importing the registry must
 * not open a database connection.
 */
async function recordUsage(row: NewAiUsage): Promise<void> {
  const { getContainer } = await import("@/container");
  await getContainer().aiUsageRepository.record(row);
}

const metered = { languageModelMiddleware: usageMiddleware(recordUsage) };

const realRegistry = createProviderRegistry({ anthropic, openai }, metered);

/** Answers every language model of `name` from files (development only). */
function simulatedProvider(name: string): ProviderV3 {
  const unsupported =
    (modelType: "embeddingModel" | "imageModel") =>
    (modelId: string): never => {
      throw new NoSuchModelError({ modelId, modelType });
    };
  return {
    specificationVersion: "v3",
    languageModel: (modelId) => createSimulatedModel(`${name}:${modelId}`),
    embeddingModel: unsupported("embeddingModel"),
    imageModel: unsupported("imageModel"),
  };
}

/**
 * Every model call of the app goes through this registry, and every call of
 * its language models – real or simulated – is recorded in `ai_usage`
 * (usage-middleware.ts). With SIMULATE_MODELS=1 outside production the real
 * providers are never asked: see docs/dev/simulated-models.md.
 */
export const registry: typeof realRegistry = shouldSimulateModels(process.env)
  ? (createProviderRegistry(
      {
        anthropic: simulatedProvider("anthropic"),
        openai: simulatedProvider("openai"),
      },
      metered,
    ) as unknown as typeof realRegistry)
  : realRegistry;
