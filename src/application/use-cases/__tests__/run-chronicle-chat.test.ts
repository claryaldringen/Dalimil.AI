import { describe, it, expect, vi, beforeEach } from "vitest";
import { MockLanguageModelV3 } from "ai/test";
import { readUIMessageStream, simulateReadableStream } from "ai";
import type { Container } from "@/container";
import type { ChronicleUIMessage } from "@/lib/chronicle-chat";
import { PAYMENTS_OFF } from "@/application/billing/__tests__/fake-billing";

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
// Runs while the model streams: lets a test write to the conversation
// in the middle of a turn, as a Claude Code push would.
let duringStream: (() => void) | null = null;
// Steps a test sets instead of the two above.
let otherSteps: (() => StreamResult[]) | null = null;
const model = new MockLanguageModelV3({
  doStream: async () => {
    duringStream?.();
    duringStream = null;
    return (otherSteps ?? steps)()[streamCall++];
  },
});

const languageModel = vi.fn(() => model);
vi.mock("@/infrastructure/ai/provider-registry", () => ({
  registry: { languageModel },
}));
vi.mock("@/infrastructure/wikipedia/wikipedia-client", () => ({
  fetchByTitle: vi.fn(async () => null),
}));

const { runChronicleChat, isChronicleTurnRunning, stopChronicleTurn } =
  await import("../run-chronicle-chat");
const { TurnInProgressError } =
  await import("@/application/chat/running-turns");
const { planMessageSave } =
  await import("@/application/chat/plan-message-save");
const { clearPublicDataCache } =
  await import("@/application/public-data/load-public-data");
const { fakePublicDataDeps } =
  await import("@/application/public-data/__tests__/fake-public-data");

type Row = { id: string; role: string; message: unknown; position: number };

function fakeContainer() {
  const entry = {
    id: "e1",
    municipalityId: "m1",
    title: "Kronika 2025",
    content: "# Úvod\n\nStarý text.\n\n# Různé\n\nNic.",
    year: 2025,
    period: null,
    status: "draft",
    generatingStatus: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  let stored: Row[] = [];

  const container = {
    ...fakePublicDataDeps(),
    ...PAYMENTS_OFF,
    knowledgeItemRepository: {
      findByMunicipality: vi.fn(async () => []),
      delete: vi.fn(async () => {}),
    },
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
      streamChapter: vi.fn(() => ({
        textStream: (async function* () {})(),
        finalResult: Promise.resolve({
          content: "# Úvod\n\nObec v roce 2025 slavila 700 let.",
          tokensUsed: 0,
          model: "mock",
          durationMs: 0,
        }),
      })),
      reviewChapter: vi.fn(async () => ({ fixes: [], questions: [] })),
      readChronicle: vi.fn(async () => ({ fixes: [] })),
      assignTopics: vi.fn(async () => ({ topics: [] })),
    },
    chronicleMessageRepository: {
      findByEntry: vi.fn(async () =>
        [...stored]
          .sort((a, b) => a.position - b.position)
          .map((s) => ({ ...s, entryId: "e1", createdAt: new Date() })),
      ),
      saveMessages: vi.fn(
        async (
          _entryId: string,
          messages: Omit<Row, "position">[],
          options?: { removeIds?: string[] },
        ) => {
          const plan = planMessageSave(
            stored,
            messages,
            options?.removeIds ?? [],
          );
          const byId = new Map(messages.map((m) => [m.id, m]));
          stored = stored
            .filter((r) => !plan.deletes.includes(r.id))
            .map((r) =>
              plan.updates.includes(r.id) ? { ...r, ...byId.get(r.id)! } : r,
            );
          for (const ins of plan.inserts) {
            stored.push({ ...byId.get(ins.id)!, position: ins.position });
          }
        },
      ),
    },
  };

  return {
    entry,
    container: container as unknown as Container,
    getStored: () => [...stored].sort((a, b) => a.position - b.position),
    append: (row: Omit<Row, "position">) => {
      const position = Math.max(-1, ...stored.map((r) => r.position)) + 1;
      stored.push({ ...row, position });
    },
  };
}

describe("runChronicleChat", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearPublicDataCache();
    streamCall = 0;
    duringStream = null;
    otherSteps = null;
  });

  it("runs a tool, updates the chronicle, streams events and saves the conversation", async () => {
    const { entry, container, getStored } = fakeContainer();
    const userMessage: ChronicleUIMessage = {
      id: "u1",
      role: "user",
      parts: [{ type: "text", text: "Doplň do úvodu výročí 700 let." }],
    };

    const { stream } = await runChronicleChat(container, {
      entryId: "e1",
      userId: "user-1",
      message: userMessage,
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
    // Dalimil knows which public data the writer cannot get until the
    // municipality has its codes (this one has no IČO and no ČSÚ code).
    const firstPrompt = JSON.stringify(model.doStreamCalls[0].prompt);
    expect(firstPrompt).toContain("Public data the writer cannot get:");
    expect(firstPrompt).toContain(
      "Rozpočet obce (Monitor státní pokladny): chybí IČO obce",
    );
    expect(firstPrompt).toContain("Počet obyvatel (ČSÚ): chybí kód obce ČSÚ");
    // Munipolis is not a code the municipality lacks.
    expect(firstPrompt).not.toContain("obec nemá profil na Munipolis");
    expect(firstPrompt).not.toContain("not downloaded yet");
    // Dalimil can search the internet: Anthropic runs the search itself.
    expect(model.doStreamCalls.at(-1)?.tools).toContainEqual(
      expect.objectContaining({
        type: "provider",
        name: "webSearch",
        id: "anthropic.web_search_20250305",
      }),
    );
    // …and read the pages it finds.
    expect(model.doStreamCalls.at(-1)?.tools).toContainEqual(
      expect.objectContaining({
        type: "provider",
        name: "webFetch",
        id: "anthropic.web_fetch_20250910",
      }),
    );
    expect(
      (
        container as unknown as {
          aiService: { streamChapter: ReturnType<typeof vi.fn> };
        }
      ).aiService.streamChapter.mock.calls[0][0],
    ).toBe("mock:model");

    // The whole conversation was persisted: user message + assistant answer.
    await vi.waitFor(() => expect(getStored()).toHaveLength(2));
    expect(getStored()[0]).toMatchObject({ id: "u1", role: "user" });
    expect(getStored()[1]).toMatchObject({ role: "assistant" });
  });
  it("does not call the ČSÚ code missing while the municipality's data is still found out", async () => {
    const { container } = fakeContainer();
    const municipalities = (
      container as unknown as {
        municipalityRepository: { findById: ReturnType<typeof vi.fn> };
      }
    ).municipalityRepository.findById;
    // The turn reads the municipality first; the tools later see it done.
    municipalities.mockResolvedValueOnce({
      id: "m1",
      name: "Testov",
      aiModelId: "mock:model",
      chronicleStyleText: null,
      context: null,
      contextDiscoveryStep: "fetching",
      updatedAt: new Date(),
    });
    const calls = model.doStreamCalls.length;
    const { stream } = await runChronicleChat(container, {
      entryId: "e1",
      userId: "user-1",
      message: {
        id: "u1",
        role: "user",
        parts: [{ type: "text", text: "Doplň do úvodu výročí 700 let." }],
      },
    });
    const reader = stream.getReader();
    while (!(await reader.read()).done) {
      // drain
    }

    const firstPrompt = JSON.stringify(model.doStreamCalls[calls].prompt);
    expect(firstPrompt).toContain(
      "Public data the writer cannot get: Rozpočet obce (Monitor státní pokladny): chybí IČO obce.",
    );
    expect(firstPrompt).not.toContain("chybí kód obce ČSÚ");
  });

  it("refuses a second turn while Dalimil is still answering", async () => {
    const { container } = fakeContainer();
    const input = {
      entryId: "e1",
      userId: "user-1",
      message: {
        id: "u1",
        role: "user" as const,
        parts: [{ type: "text" as const, text: "Doplň do úvodu výročí." }],
      },
    };
    const { stream } = await runChronicleChat(container, input);

    await expect(runChronicleChat(container, input)).rejects.toBeInstanceOf(
      TurnInProgressError,
    );
    expect(isChronicleTurnRunning("e1")).toBe(true);

    const reader = stream.getReader();
    while (!(await reader.read()).done) {
      // drain
    }
    await vi.waitFor(() => expect(isChronicleTurnRunning("e1")).toBe(false));
  });

  it("tells the caller the message was taken, before Dalimil answers", async () => {
    const { container, getStored } = fakeContainer();
    const message: ChronicleUIMessage = {
      id: "u1",
      role: "user",
      parts: [{ type: "text", text: "Doplň do úvodu výročí." }],
    };
    const seen: { stored: string[]; modelCalls: number }[] = [];
    const onAccepted = vi.fn(async () => {
      seen.push({
        stored: getStored().map((r) => r.id),
        modelCalls: streamCall,
      });
    });

    const { stream } = await runChronicleChat(container, {
      entryId: "e1",
      userId: "user-1",
      message,
      onAccepted,
    });
    // The turn always ends here, so that a failure does not hold the next tests.
    let drained = false;
    const drain = async () => {
      drained = true;
      const reader = stream.getReader();
      while (!(await reader.read()).done) {
        // drain
      }
      await vi.waitFor(() => expect(isChronicleTurnRunning("e1")).toBe(false));
    };
    try {
      expect(onAccepted).toHaveBeenCalledWith(message);
      expect(seen).toEqual([{ stored: ["u1"], modelCalls: 0 }]);

      // A message the chat does not take (a second turn meanwhile, a
      // greeting in a conversation already going on) is not reported.
      await expect(
        runChronicleChat(container, {
          entryId: "e1",
          userId: "user-1",
          message: { ...message, id: "u2" },
          onAccepted,
        }),
      ).rejects.toBeInstanceOf(TurnInProgressError);
    } finally {
      if (!drained) await drain();
    }
    await expect(
      runChronicleChat(container, {
        entryId: "e1",
        userId: "user-1",
        message: {
          id: "k1",
          role: "user",
          parts: [{ type: "data-trigger", data: { kind: "kickoff" } }],
        },
        onAccepted,
      }),
    ).rejects.toThrow();
    expect(onAccepted).toHaveBeenCalledTimes(1);
  });

  it("keeps messages appended by others during a turn", async () => {
    const { container, getStored, append } = fakeContainer();
    duringStream = () =>
      append({
        id: "ext-1",
        role: "user",
        message: { id: "ext-1", role: "user", parts: [] },
      });

    const { stream } = await runChronicleChat(container, {
      entryId: "e1",
      userId: "user-1",
      message: {
        id: "u1",
        role: "user",
        parts: [{ type: "text", text: "Doplň do úvodu výročí 700 let." }],
      },
    });
    const reader = stream.getReader();
    while (!(await reader.read()).done) {
      // drain
    }

    await vi.waitFor(() => expect(getStored()).toHaveLength(3));
    const ids = getStored().map((r) => r.id);
    expect(ids).toContain("ext-1");
    expect(ids[0]).toBe("u1");
    expect(getStored().some((r) => r.role === "assistant")).toBe(true);
  });

  it("takes the user's choice from a choice card", async () => {
    const { container, getStored, append } = fakeContainer();
    const choice = {
      type: "tool-offerChoices",
      toolCallId: "c1",
      input: {
        options: [
          { id: "ask", label: "Nejdřív se zeptejte" },
          { id: "write", label: "Napište to s tím, co je" },
        ],
      },
    };
    append({
      id: "u0",
      role: "user",
      message: {
        id: "u0",
        role: "user",
        parts: [{ type: "text", text: "Napiš kroniku" }],
      },
    });
    append({
      id: "a0",
      role: "assistant",
      message: {
        id: "a0",
        role: "assistant",
        parts: [{ ...choice, state: "input-available" }],
      },
    });

    const { stream } = await runChronicleChat(container, {
      entryId: "e1",
      userId: "user-1",
      message: {
        id: "a0",
        role: "assistant",
        parts: [
          {
            ...choice,
            state: "output-available",
            output: { chosen: "ask" },
          } as unknown as ChronicleUIMessage["parts"][number],
        ],
      },
    });
    const reader = stream.getReader();
    while (!(await reader.read()).done) {
      // drain
    }

    await vi.waitFor(() =>
      expect(
        JSON.stringify(getStored().find((r) => r.id === "a0")?.message),
      ).toContain('"chosen":"ask"'),
    );
  });

  it("finishes the turn and saves Dalimil's answer when the page stops reading", async () => {
    const { entry, container, getStored } = fakeContainer();
    const turn = await runChronicleChat(container, {
      entryId: "e1",
      userId: "user-1",
      message: {
        id: "u1",
        role: "user",
        parts: [{ type: "text", text: "Doplň do úvodu výročí 700 let." }],
      },
    });

    // The page is closed before Dalimil has said anything.
    await turn.stream.cancel();
    await turn.done;

    expect(entry.content).toContain("Obec v roce 2025 slavila 700 let.");
    const reply = getStored().find((r) => r.role === "assistant");
    expect(JSON.stringify(reply?.message)).toContain("Úvod jsem upravil.");
    expect(isChronicleTurnRunning("e1")).toBe(false);
  });

  it("stops the turn on the user's Stop and keeps what Dalimil did so far", async () => {
    const { entry, container, getStored } = fakeContainer();
    const ai = (
      container as unknown as {
        aiService: { streamChapter: ReturnType<typeof vi.fn> };
      }
    ).aiService;
    const write = ai.streamChapter.getMockImplementation() as (
      ...args: unknown[]
    ) => unknown;
    // The user presses Stop while Dalimil rewrites the chapter.
    ai.streamChapter.mockImplementationOnce((...args: unknown[]) => {
      expect(stopChronicleTurn("e1")).toBe("turn");
      return write(...args);
    });
    const calls = model.doStreamCalls.length;

    const turn = await runChronicleChat(container, {
      entryId: "e1",
      userId: "user-1",
      message: {
        id: "u1",
        role: "user",
        parts: [{ type: "text", text: "Doplň do úvodu výročí 700 let." }],
      },
    });
    await turn.done;

    // Dalimil is not asked for his next step…
    expect(model.doStreamCalls.length).toBe(calls + 1);
    // …but what he did is kept: the rewritten chapter and his tool call.
    expect(entry.content).toContain("Obec v roce 2025 slavila 700 let.");
    const reply = getStored().find((r) => r.role === "assistant");
    expect(JSON.stringify(reply?.message)).toContain("tool-writeSection");
    expect(isChronicleTurnRunning("e1")).toBe(false);
    expect(stopChronicleTurn("e1")).toBe("none");
  });

  const message = (id: string): ChronicleUIMessage => ({
    id,
    role: "user",
    parts: [{ type: "text", text: "Doplň do úvodu výročí 700 let." }],
  });

  it("stops a turn whose Stop came before it began", async () => {
    const { entry, container, getStored } = fakeContainer();
    // Stop pressed while the message was still on its way.
    expect(stopChronicleTurn("e1", "u1")).toBe("early");

    const turn = await runChronicleChat(container, {
      entryId: "e1",
      userId: "user-1",
      message: message("u1"),
    });
    await turn.done;

    expect(entry.content).toContain("Starý text.");
    expect(getStored().map((r) => r.id)).toEqual(["u1"]);
    // The user stopped it: a page loaded later does not ask it again.
    expect(getStored()[0].message).toMatchObject({
      metadata: { stopped: true },
    });
    expect(isChronicleTurnRunning("e1")).toBe(false);
  });

  it("does not stop a turn with a Stop meant for another message", async () => {
    const { container, getStored } = fakeContainer();
    stopChronicleTurn("e1", "u0");

    const turn = await runChronicleChat(container, {
      entryId: "e1",
      userId: "user-1",
      message: message("u1"),
    });
    await turn.done;

    const reply = getStored().find((r) => r.role === "assistant");
    expect(JSON.stringify(reply?.message)).toContain("Úvod jsem upravil.");
  });

  it("frees the conversation also when the answer's stream breaks inside the SDK", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    // A text delta without its start: the SDK fails reading its own stream.
    otherSteps = () => [
      {
        stream: simulateReadableStream({
          chunks: [
            { type: "stream-start", warnings: [] },
            { type: "text-delta", id: "nowhere", delta: "Úvod" },
            {
              type: "finish",
              finishReason: { unified: "stop", raw: undefined },
              usage,
            },
          ],
        }),
      },
    ];
    const { container } = fakeContainer();

    const turn = await runChronicleChat(container, {
      entryId: "e1",
      userId: "user-1",
      message: message("u1"),
    });
    await turn.done;

    expect(errors).toHaveBeenCalledWith(
      "[chat turn] stream failed",
      expect.objectContaining({ name: "AI_UIMessageStreamError" }),
    );
    expect(isChronicleTurnRunning("e1")).toBe(false);
  });
});
