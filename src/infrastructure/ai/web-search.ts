import type { ToolSet } from "ai";
import { anthropic } from "@ai-sdk/anthropic";

/** Searches the model may run in one call (Anthropic bills each search). */
const MAX_SEARCHES_PER_CALL = 5;

/**
 * The provider's own web search for a conversation model: Anthropic runs the
 * searches and returns the pages within the same answer, so the app has
 * nothing to execute. Models of other providers get none.
 */
export function webSearchTools(modelId: string): ToolSet {
  if (!modelId.startsWith("anthropic:")) return {};
  return {
    webSearch: anthropic.tools.webSearch_20250305({
      maxUses: MAX_SEARCHES_PER_CALL,
      userLocation: {
        type: "approximate",
        country: "CZ",
        timezone: "Europe/Prague",
      },
    }),
  };
}
