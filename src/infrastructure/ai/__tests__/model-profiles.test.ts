import { describe, it, expect } from "vitest";
import { getModelProfile } from "../model-profiles";

describe("getModelProfile", () => {
  it("returns Anthropic profile for anthropic: prefix", () => {
    const profile = getModelProfile("anthropic:claude-sonnet-4-20250514");
    expect(profile.curatorStrategy).toBe("classify-all");
    expect(profile.monthListStrategy).toBe("per-year");
    expect(profile.monthGroupedStrategy).toBe("full-section");
    expect(profile.generationAttempts).toBe(1);
  });

  it("returns OpenAI profile for openai: prefix", () => {
    const profile = getModelProfile("openai:gpt-4o");
    expect(profile.curatorStrategy).toBe("classify-all");
    expect(profile.generationAttempts).toBe(2);
  });

  it("treats the removed ollama: provider like an unknown one", () => {
    const profile = getModelProfile("ollama:qwen2.5:14b");
    expect(profile).toEqual(getModelProfile("unknown:some-model"));
  });

  it("returns the conservative profile for an unknown provider", () => {
    const profile = getModelProfile("unknown:some-model");
    expect(profile.curatorStrategy).toBe("per-section");
    expect(profile.generationAttempts).toBe(3);
  });

  it("handles empty string modelId", () => {
    const profile = getModelProfile("");
    expect(profile.curatorStrategy).toBe("per-section");
  });

  it("returns a fresh copy — mutation does not affect future calls", () => {
    const profile1 = getModelProfile("anthropic:claude-sonnet-4-20250514");
    profile1.generationAttempts = 99;
    profile1.maxOutputTokens.sectionDraft = 1;

    const profile2 = getModelProfile("anthropic:claude-sonnet-4-20250514");
    expect(profile2.generationAttempts).toBe(1);
    expect(profile2.maxOutputTokens.sectionDraft).toBe(8192);
  });

  it("Anthropic has higher maxOutputTokens than the conservative profile", () => {
    const anthropic = getModelProfile("anthropic:claude-sonnet-4-20250514");
    const conservative = getModelProfile("unknown:model");
    expect(anthropic.maxOutputTokens.sectionDraft).toBeGreaterThan(
      conservative.maxOutputTokens.sectionDraft,
    );
    expect(anthropic.maxOutputTokens.curatorClassification).toBeGreaterThan(
      conservative.maxOutputTokens.curatorClassification,
    );
  });
});
