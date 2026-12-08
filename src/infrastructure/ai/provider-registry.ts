import {
  experimental_createProviderRegistry as createProviderRegistry,
  NoSuchModelError,
} from "ai";
import type { ProviderV3 } from "@ai-sdk/provider";
import { anthropic } from "@ai-sdk/anthropic";
import { openai } from "@ai-sdk/openai";
import { createSimulatedModel, shouldSimulateModels } from "./simulated-model";

const realRegistry = createProviderRegistry({
  anthropic,
  openai,
});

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
 * Every model call of the app goes through this registry. With
 * SIMULATE_MODELS=1 outside production the real providers are never asked:
 * see docs/dev/simulated-models.md.
 */
export const registry: typeof realRegistry = shouldSimulateModels(process.env)
  ? (createProviderRegistry({
      anthropic: simulatedProvider("anthropic"),
      openai: simulatedProvider("openai"),
    }) as unknown as typeof realRegistry)
  : realRegistry;
