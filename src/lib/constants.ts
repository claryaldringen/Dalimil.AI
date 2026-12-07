/** Local fallback when no API key is configured (see getDefaultAiModelId). */
export const DEFAULT_AI_MODEL_ID = "ollama:qwen2.5:14b";

export const AI_MODEL_OPTIONS = [
  {
    value: "anthropic:claude-sonnet-4-20250514",
    label: "Claude Sonnet 4 (doporučeno)",
  },
  {
    value: "anthropic:claude-haiku-4-5-20251001",
    label: "Claude Haiku 4.5 (rychlejší)",
  },
  { value: "openai:gpt-4o", label: "GPT-4o" },
  { value: "openai:gpt-4o-mini", label: "GPT-4o Mini (ekonomický)" },
  { value: "ollama:qwen2.5:14b", label: "Qwen 2.5 14B (lokální)" },
  { value: "ollama:llama3.1", label: "Llama 3.1 8B (lokální)" },
] as const;
