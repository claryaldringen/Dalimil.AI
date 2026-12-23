// @vitest-environment node
import { describe, it, expect, vi } from "vitest";
import { simulateReadableStream, wrapLanguageModel } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import type {
  LanguageModelV3,
  LanguageModelV3StreamPart,
} from "@ai-sdk/provider";
import type { NewAiUsage } from "@/domain/entities/ai-usage";
import { PAYMENTS_OFF } from "@/application/billing/__tests__/fake-billing";

/*
 * A chat turn runs on after the route handler has returned, kept alive by
 * `after()`; so do the tools it calls. Every model call of the turn – the
 * chat model's and the one inside a tool – must still be recorded for the
 * chronicle and the user, and the kept-alive work must not settle before the
 * usage rows are written.
 */

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};
const finish = (unified: "stop" | "tool-calls") => ({
  type: "finish" as const,
  finishReason: { unified, raw: undefined },
  usage,
});

// The chat model: step 1 asks to rewrite a section, step 2 answers in text.
const chatSteps: LanguageModelV3StreamPart[][] = [
  [
    { type: "stream-start", warnings: [] },
    {
      type: "tool-call",
      toolCallId: "call-1",
      toolName: "writeSection",
      input: JSON.stringify({
        heading: "Úvod",
        instructions: "Doplň výročí obce.",
      }),
    },
    finish("tool-calls"),
  ],
  [
    { type: "stream-start", warnings: [] },
    { type: "text-start", id: "t" },
    { type: "text-delta", id: "t", delta: "Hotovo." },
    { type: "text-end", id: "t" },
    finish("stop"),
  ],
];
const chatModel = new MockLanguageModelV3({
  provider: "anthropic.messages",
  modelId: "claude-haiku-5-5",
  doStream: async () => ({
    stream: simulateReadableStream({ chunks: chatSteps.shift() ?? [] }),
  }),
});

// The writing model writes the section (stream) and reads it twice (JSON).
const writingModel = new MockLanguageModelV3({
  provider: "anthropic.messages",
  modelId: "claude-sonnet-5-5",
  doStream: async () => ({
    stream: simulateReadableStream({
      chunks: [
        { type: "stream-start" as const, warnings: [] },
        { type: "text-start" as const, id: "t" },
        {
          type: "text-delta" as const,
          id: "t",
          delta: "# Úvod\n\nObec slavila 700 let.",
        },
        { type: "text-end" as const, id: "t" },
        finish("stop"),
      ],
    }),
  }),
  doGenerate: async () => ({
    content: [
      { type: "text" as const, text: '{"fixes": [], "questions": []}' },
    ],
    finishReason: { unified: "stop" as const, raw: undefined },
    usage,
    warnings: [],
  }),
});

// Usage rows land only after a slow write, as with a busy database.
const recorded: NewAiUsage[] = [];
const { usageMiddleware, usageRecorded } =
  await import("@/infrastructure/ai/usage-middleware");
const middleware = usageMiddleware(async (row) => {
  await new Promise((resolve) => setTimeout(resolve, 30));
  recorded.push(row);
});
const languageModel = vi.fn((id: string) =>
  wrapLanguageModel({
    model: (id === "anthropic:claude-haiku-5-5"
      ? chatModel
      : writingModel) as LanguageModelV3,
    middleware,
  }),
);
vi.mock("@/infrastructure/ai/provider-registry", () => ({
  registry: { languageModel },
}));
vi.mock("@/infrastructure/wikipedia/wikipedia-client", () => ({
  fetchByTitle: vi.fn(async () => null),
}));

// What the route keeps alive after its response.
const kept: Promise<unknown>[] = [];
vi.mock("next/server", async (original) => ({
  ...(await original<object>()),
  after: (work: Promise<unknown>) => void kept.push(work),
}));
vi.mock("@/infrastructure/auth/auth", () => ({
  auth: async () => ({ user: { id: "u1" } }),
}));

const { AiServiceImpl } = await import("@/infrastructure/ai/ai-service-impl");
const { fakePublicDataDeps } =
  await import("@/application/public-data/__tests__/fake-public-data");

const entry = {
  id: "e1",
  municipalityId: "m1",
  title: "Kronika 2025",
  content: "# Úvod\n\nStarý text.",
  year: 2025,
  period: null,
  status: "draft",
  generatingStatus: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};
const container = {
  ...fakePublicDataDeps(),
  ...PAYMENTS_OFF,
  usageRecorded,
  aiService: new AiServiceImpl(),
  chronicleEntryRepository: {
    findById: async () => ({ ...entry }),
    update: async (_id: string, data: Partial<typeof entry>) => {
      Object.assign(entry, data);
      return { ...entry };
    },
  },
  municipalityMemberRepository: { isMember: async () => true },
  municipalityRepository: {
    findById: async () => ({
      id: "m1",
      name: "Testov",
      aiModelId: null,
      chronicleStyleText: null,
      context: null,
    }),
  },
  knowledgeItemRepository: { findByMunicipality: async () => [] },
  chronicleMessageRepository: {
    findByEntry: async () => [],
    saveMessages: async () => {},
  },
};
vi.mock("@/container", () => ({ getContainer: () => container }));

const { POST } = await import("../chat/route");

describe("POST /api/chronicle/entries/[id]/chat – usage", () => {
  it("records every model call of the turn for the chronicle and the user, also inside a tool", async () => {
    const res = await POST(
      new Request("http://localhost/api/chronicle/entries/e1/chat", {
        method: "POST",
        body: JSON.stringify({
          message: {
            id: "x",
            role: "user",
            parts: [{ type: "text", text: "Doplň do úvodu výročí." }],
          },
        }),
      }),
      { params: Promise.resolve({ id: "e1" }) },
    );
    // The handler has returned; the page went away without reading.
    expect(res.status).toBe(200);
    expect(recorded).toEqual([]);
    await res.body?.cancel();

    // What the platform waits for before it freezes the function.
    await Promise.all(kept);

    // The tool ran, and no row is written after the kept-alive work.
    expect(entry.content).toContain("Obec slavila 700 let.");
    expect(recorded.map((r) => r.purpose).sort()).toEqual([
      "chat",
      "chat",
      "review",
      "review",
      "write",
    ]);
    for (const row of recorded) {
      expect(row).toMatchObject({
        userId: "u1",
        municipalityId: "m1",
        chronicleEntryId: "e1",
      });
    }
  });
});
