import { DEFAULT_AI_MODEL_ID } from "./constants";

/**
 * Model used when a municipality has not picked one: the first provider
 * with an API key configured, otherwise the local Ollama model.
 * Server-only (reads API keys from the environment).
 */
export function getDefaultAiModelId(
  vars: Record<string, string | undefined> = process.env,
): string {
  if (vars.ANTHROPIC_API_KEY?.trim()) {
    return "anthropic:claude-sonnet-4-20250514";
  }
  if (vars.OPENAI_API_KEY?.trim()) return "openai:gpt-4o";
  return DEFAULT_AI_MODEL_ID;
}
