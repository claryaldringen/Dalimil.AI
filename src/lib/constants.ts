export const DEFAULT_AI_MODEL_ID = "anthropic:claude-sonnet-4-20250514";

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
] as const;
