import { describe, it, expect } from "vitest";
import { getDefaultAiModelId } from "../default-ai-model";
import { DEFAULT_AI_MODEL_ID } from "../constants";

describe("getDefaultAiModelId", () => {
  it("prefers Claude when an Anthropic key is set", () => {
    expect(
      getDefaultAiModelId({
        ANTHROPIC_API_KEY: "sk-ant",
        OPENAI_API_KEY: "sk",
      }),
    ).toBe("anthropic:claude-sonnet-4-20250514");
  });

  it("falls back to OpenAI when only an OpenAI key is set", () => {
    expect(getDefaultAiModelId({ OPENAI_API_KEY: "sk" })).toBe("openai:gpt-4o");
  });

  it("uses the local model when no API key is set", () => {
    expect(getDefaultAiModelId({})).toBe(DEFAULT_AI_MODEL_ID);
  });

  it("treats empty keys (as in .env.example) as missing", () => {
    expect(
      getDefaultAiModelId({ ANTHROPIC_API_KEY: "", OPENAI_API_KEY: " " }),
    ).toBe(DEFAULT_AI_MODEL_ID);
  });
});
