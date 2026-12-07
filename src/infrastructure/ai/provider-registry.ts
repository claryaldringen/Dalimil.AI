import { experimental_createProviderRegistry as createProviderRegistry } from "ai";
import { anthropic } from "@ai-sdk/anthropic";
import { openai } from "@ai-sdk/openai";

export const registry = createProviderRegistry({
  anthropic,
  openai,
});
