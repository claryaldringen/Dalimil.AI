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
 * Anthropic key is required. Server-only (reads the environment).
 */
export function isAiConfigured(
  vars: Record<string, string | undefined> = process.env,
): boolean {
  return Boolean(vars.ANTHROPIC_API_KEY?.trim());
}
