import type { ToolSet } from "ai";
import { anthropic } from "@ai-sdk/anthropic";

/** Searches the model may run in one call (Anthropic bills each search). */
const MAX_SEARCHES_PER_CALL = 5;
/** Pages the model may read in one call. */
const MAX_FETCHES_PER_CALL = 5;
/** A long page is cut here, so one page does not fill the conversation. */
const MAX_PAGE_TOKENS = 10_000;

/**
 * The provider's own web search and page reading for a conversation model:
 * Anthropic runs them and returns the pages within the same answer, so the
 * app has nothing to execute. Models of other providers get none.
 */
export function webTools(
  modelId: string,
  limits: { searches?: number; fetches?: number } = {},
): ToolSet {
  if (!modelId.startsWith("anthropic:")) return {};
  return {
    webSearch: anthropic.tools.webSearch_20250305({
      maxUses: limits.searches ?? MAX_SEARCHES_PER_CALL,
      userLocation: {
        type: "approximate",
        country: "CZ",
        timezone: "Europe/Prague",
      },
    }),
    webFetch: anthropic.tools.webFetch_20250910({
      maxUses: limits.fetches ?? MAX_FETCHES_PER_CALL,
      maxContentTokens: MAX_PAGE_TOKENS,
    }),
  };
}
