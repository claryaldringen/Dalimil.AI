/** Model for conversations: the setup chat and the chronicle chat. */
export const CHAT_MODEL_ID = "anthropic:claude-haiku-5-5";

/** Model for background helper tasks that extract rather than write. */
export const HELPER_MODEL_ID = "anthropic:claude-haiku-5-5";

/** Model that writes chronicle text when a municipality has not chosen one. */
export const DEFAULT_WRITING_MODEL_ID = "anthropic:claude-sonnet-5-5";

/** Choices for the municipality's writing model. */
export const AI_MODEL_OPTIONS = [
  {
    value: "anthropic:claude-sonnet-5-5",
    label: "Claude Sonnet 5.5 (doporučeno)",
  },
  {
    value: "anthropic:claude-opus-5-5",
    label: "Claude Opus 5.5 (nejkvalitnější, dražší)",
  },
  {
    value: "anthropic:claude-haiku-5-5",
    label: "Claude Haiku 5.5 (nejlevnější)",
  },
  { value: "openai:gpt-4o", label: "GPT-4o" },
  { value: "openai:gpt-4o-mini", label: "GPT-4o Mini (ekonomický)" },
] as const;

/** The second reader of a written chapter, whatever model writes. */
export const REVIEW_MODEL_ID = "anthropic:claude-sonnet-5-5";
