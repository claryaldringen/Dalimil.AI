import { describe, it, expect } from "vitest";
import { isAiConfigured, resolveWritingModelId } from "../ai-models";

describe("resolveWritingModelId", () => {
  it.each([[null], [undefined], [""], ["ollama:qwen2.5:14b"]])(
    "uses Sonnet when the municipality has no usable model (%s)",
    (stored) => {
      expect(resolveWritingModelId(stored)).toBe("anthropic:claude-sonnet-5-5");
    },
  );

  it.each([["anthropic:claude-opus-5-5"], ["openai:gpt-4o"]])(
    "keeps the municipality's own model (%s)",
    (stored) => {
      expect(resolveWritingModelId(stored)).toBe(stored);
    },
  );
});

describe("isAiConfigured", () => {
  it("is true with an Anthropic key", () => {
    expect(isAiConfigured({ ANTHROPIC_API_KEY: "sk-ant" })).toBe(true);
  });

  it("is false with a blank Anthropic key", () => {
    expect(isAiConfigured({ ANTHROPIC_API_KEY: " " })).toBe(false);
  });

  it("is false with only an OpenAI key (conversations need Claude)", () => {
    expect(isAiConfigured({ OPENAI_API_KEY: "sk" })).toBe(false);
  });
});
