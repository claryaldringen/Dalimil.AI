// @vitest-environment node
import { afterEach, describe, it, expect, vi } from "vitest";
import { generateText } from "ai";
import { withUsageScope } from "@/lib/usage-scope";
import { registry } from "../provider-registry";

const container = vi.hoisted(() => ({
  loaded: false,
  record: vi.fn(async () => {}),
}));
vi.mock("@/container", () => {
  container.loaded = true;
  return {
    getContainer: () => ({
      aiUsageRepository: { record: container.record },
    }),
  };
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("provider registry", () => {
  it("does not load the container, and so the database, on import", () => {
    expect(container.loaded).toBe(false);
  });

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

  it("records the usage of every call of its models", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          id: "msg_1",
          type: "message",
          role: "assistant",
          model: "claude-haiku-5-5",
          content: [{ type: "text", text: "Ahoj" }],
          stop_reason: "end_turn",
          stop_sequence: null,
          usage: { input_tokens: 10, output_tokens: 5 },
        }),
      ),
    );

    await withUsageScope({ chronicleEntryId: "c1", purpose: "plan" }, () =>
      generateText({
        model: registry.languageModel("anthropic:claude-haiku-5-5"),
        prompt: "Ahoj",
      }),
    );

    await vi.waitFor(() => expect(container.record).toHaveBeenCalledTimes(1));
    expect(container.record.mock.calls[0]).toEqual([
      expect.objectContaining({
        chronicleEntryId: "c1",
        purpose: "plan",
        modelId: "anthropic:claude-haiku-5-5",
        inputTokens: 10,
        outputTokens: 5,
      }),
    ]);
  });
});
