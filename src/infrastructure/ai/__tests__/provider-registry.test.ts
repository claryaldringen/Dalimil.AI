import { describe, it, expect } from "vitest";
import { registry } from "../provider-registry";

describe("provider registry", () => {
  it("has no local Ollama provider", () => {
    // Stored ids are plain strings; the registry's type only lists known providers.
    const storedId = "ollama:qwen2.5:14b" as Parameters<
      typeof registry.languageModel
    >[0];
    expect(() => registry.languageModel(storedId)).toThrow();
  });

  it("resolves the Claude models the app uses", () => {
    expect(() =>
      registry.languageModel("anthropic:claude-haiku-5-5"),
    ).not.toThrow();
    expect(() =>
      registry.languageModel("anthropic:claude-sonnet-5-5"),
    ).not.toThrow();
  });
});
