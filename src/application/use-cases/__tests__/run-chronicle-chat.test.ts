import { describe, it, expect, vi, beforeEach } from "vitest";
import { MockLanguageModelV3 } from "ai/test";
import { readUIMessageStream, simulateReadableStream } from "ai";
import type { Container } from "@/container";
import type { ChronicleUIMessage } from "@/lib/chronicle-chat";

const usage = {
  inputTokens: {
    total: 10,
    noCache: 10,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: { total: 5, text: 5, reasoning: undefined },
};

// Step 1: the model asks to rewrite a section. Step 2: it answers in text.
// (A function with our own counter: the mock's array form is off by one.)
let streamCall = 0;
type StreamResult = Awaited<ReturnType<MockLanguageModelV3["doStream"]>>;
const steps = (): StreamResult[] => [
  {
    stream: simulateReadableStream({
      chunks: [
        { type: "stream-start", warnings: [] },
        {
          type: "tool-call",
          toolCallId: "call-1",
          toolName: "writeSection",
          input: JSON.stringify({
            heading: "Úvod",
            instructions: "Doplň výročí obce.",
            facts: ["Obec v roce 2025 slavila 700 let."],
          }),
        },
        {
          type: "finish",
          finishReason: { unified: "tool-calls", raw: undefined },
          usage,
        },
      ],
    }),
  },
  {
    stream: simulateReadableStream({
      chunks: [
        { type: "stream-start", warnings: [] },
        { type: "text-start", id: "t1" },
        { type: "text-delta", id: "t1", delta: "Úvod jsem upravil." },
        { type: "text-end", id: "t1" },
        {
          type: "finish",
          finishReason: { unified: "stop", raw: undefined },
          usage,
        },
      ],
    }),
  },
];
const model = new MockLanguageModelV3({
  doStream: async () => steps()[streamCall++],
});

const languageModel = vi.fn(() => model);
vi.mock("@/infrastructure/ai/provider-registry", () => ({
  registry: { languageModel },
}));

const { runChronicleChat } = await import("../run-chronicle-chat");

function fakeContainer() {
  const entry = {
    id: "e1",
    municipalityId: "m1",
    title: "Kronika 2025",
    content: "# Úvod\n\nStarý text.\n\n# Různé\n\nNic.",
    year: 2025,
    period: null,
    status: "draft",
    preparationId: null as string | null,
    generatingStatus: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  let stored: { id: string; role: string; message: unknown }[] = [];

  const container = {
    chronicleEntryRepository: {
      findById: vi.fn(async () => ({ ...entry })),
      update: vi.fn(async (_id: string, data: Partial<typeof entry>) => {
        Object.assign(entry, data);
        return { ...entry };
      }),
    },
    municipalityRepository: {
      findById: vi.fn(async () => ({
        id: "m1",
        name: "Testov",
        aiModelId: "mock:model",
        chronicleStyleText: null,
        context: null,
      })),
    },
    aiService: {
      streamSectionDraft: vi.fn(() => ({
        textStream: (async function* () {})(),
        finalResult: Promise.resolve({
          content: "# Úvod\n\nObec v roce 2025 slavila 700 let.",
          tokensUsed: 0,
          model: "mock",
          durationMs: 0,
        }),
      })),
    },
    chroniclePreparationRepository: {
      create: vi.fn(async () => ({ id: "prep-1" })),
    },
    chronicleMessageRepository: {
      findByEntry: vi.fn(async () =>
        stored.map((s, position) => ({
          ...s,
          entryId: "e1",
          position,
          createdAt: new Date(),
        })),
      ),
      saveConversation: vi.fn(
        async (_entryId: string, messages: typeof stored) => {
          stored = messages;
        },
      ),
    },
  };

  return {
    entry,
    container: container as unknown as Container,
    getStored: () => stored,
  };
}

describe("runChronicleChat", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    streamCall = 0;
  });

  it("runs a tool, updates the chronicle, streams events and saves the conversation", async () => {
    const { entry, container, getStored } = fakeContainer();
    const userMessage: ChronicleUIMessage = {
      id: "u1",
      role: "user",
      parts: [{ type: "text", text: "Doplň do úvodu výročí 700 let." }],
    };

    const stream = await runChronicleChat(container, {
      entryId: "e1",
      municipalityId: "m1",
      userId: "user-1",
      message: userMessage,
      abortSignal: new AbortController().signal,
    });

    // Collect raw chunks (data parts are transient and only visible here).
    const [forParts, forMessages] = stream.tee();
    const chunks: { type: string; data?: unknown }[] = [];
    const reader = forParts.getReader();
    const messagesDone = (async () => {
      let last: ChronicleUIMessage | undefined;
      for await (const m of readUIMessageStream<ChronicleUIMessage>({
        stream: forMessages,
      })) {
        last = m;
      }
      return last;
    })();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }
    const assistant = await messagesDone;

    // The chronicle text changed, but only the requested section.
    expect(entry.content).toContain("Obec v roce 2025 slavila 700 let.");
    expect(entry.content).not.toContain("Starý text.");
    expect(entry.content).toContain("# Různé\n\nNic.");

    // The UI got a content-updated event for the right column.
    expect(chunks).toContainEqual(
      expect.objectContaining({
        type: "data-chronicle",
        data: { kind: "content-updated", content: entry.content },
      }),
    );

    // The assistant message has the tool call and the final text.
    const partTypes = assistant!.parts.map((p) => p.type);
    expect(partTypes).toContain("tool-writeSection");
    expect(
      assistant!.parts.some(
        (p) => p.type === "text" && p.text === "Úvod jsem upravil.",
      ),
    ).toBe(true);

    // The conversation runs on Haiku; the text is written by the
    // municipality's writing model.
    expect(languageModel).toHaveBeenCalledWith("anthropic:claude-haiku-5-5");
    expect(
      (
        container as unknown as {
          aiService: { streamSectionDraft: ReturnType<typeof vi.fn> };
        }
      ).aiService.streamSectionDraft,
    ).toHaveBeenCalledWith("mock:model", expect.anything());

    // A preparation was created for the chronicle.
    expect(entry.preparationId).toBe("prep-1");

    // The whole conversation was persisted: user message + assistant answer.
    await vi.waitFor(() => expect(getStored()).toHaveLength(2));
    expect(getStored()[0]).toMatchObject({ id: "u1", role: "user" });
    expect(getStored()[1]).toMatchObject({ role: "assistant" });
  });
});
