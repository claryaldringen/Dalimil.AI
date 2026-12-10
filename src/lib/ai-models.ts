import { DEFAULT_WRITING_MODEL_ID } from "./constants";

/**
 * Model that writes the chronicle text for a municipality: its own setting,
 * or the default when it has none (or an id of a removed provider).
 */
export function resolveWritingModelId(
  aiModelId: string | null | undefined,
): string {
  if (!aiModelId?.trim() || aiModelId.startsWith("ollama:")) {
    return DEFAULT_WRITING_MODEL_ID;
  }
  return aiModelId;
}

/**
 * Whether AI features can run. Conversations always use Claude, so an
 * Anthropic key is required – unless the models are simulated in development
 * (the same switch as `shouldSimulateModels`). Server-only (reads the
 * environment).
 */
export function isAiConfigured(
  vars: Record<string, string | undefined> = process.env,
): boolean {
  if (vars.SIMULATE_MODELS === "1" && vars.NODE_ENV !== "production") {
    return true;
  }
  return Boolean(vars.ANTHROPIC_API_KEY?.trim());
}

/**
 * How long the review of one chapter may take. Simulated answers take
 * minutes (the simulated model waits up to 15), so it waits longer then.
 * Server-only (reads the environment).
 */
export function reviewTimeoutMs(
  vars: Record<string, string | undefined> = process.env,
): number {
  if (vars.SIMULATE_MODELS === "1" && vars.NODE_ENV !== "production") {
    return 960_000;
  }
  return 180_000;
}
