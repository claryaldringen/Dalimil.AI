import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MockLanguageModelV3 } from "ai/test";
import { readUIMessageStream, simulateReadableStream } from "ai";
import type { Container } from "@/container";
import { NotFoundError } from "@/domain/errors";
import type { SetupUIMessage } from "@/lib/setup-chat";

const usage = {
  inputTokens: {
    total: 10,
    noCache: 10,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: { total: 5, text: 5, reasoning: undefined },
};

type StreamResult = Awaited<ReturnType<MockLanguageModelV3["doStream"]>>;

function textStep(text: string): StreamResult {
  return {
    stream: simulateReadableStream({
      chunks: [
        { type: "stream-start", warnings: [] },
        { type: "text-start", id: "t" },
        { type: "text-delta", id: "t", delta: text },
        { type: "text-end", id: "t" },
        {
          type: "finish",
          finishReason: { unified: "stop", raw: undefined },
          usage,
        },
      ],
    }),
  };
}

function toolStep(toolName: string, input: unknown): StreamResult {
  return {
    stream: simulateReadableStream({
      chunks: [
        { type: "stream-start", warnings: [] },
        {
          type: "tool-call",
          toolCallId: `call-${toolName}`,
          toolName,
          input: JSON.stringify(input),
        },
        {
          type: "finish",
          finishReason: { unified: "tool-calls", raw: undefined },
          usage,
        },
      ],
    }),
  };
}

// Each test sets the model's steps; a function with our own counter
// (the mock's array form is off by one).
let script: (() => StreamResult)[] = [];
let streamCall = 0;
const model = new MockLanguageModelV3({
  doStream: async () => script[streamCall++](),
});
const languageModel = vi.fn(() => model);
vi.mock("@/infrastructure/ai/provider-registry", () => ({
  registry: { languageModel },
}));
vi.mock("@/application/use-cases/start-municipality-background-work", () => ({
  startMunicipalityBackgroundWork: vi.fn(async () => {}),
}));

const { startNewChronicleDraft } = await import("../start-new-chronicle-draft");
const {
  runSetupChat,
  loadSetupConversation,
  stopSetupTurn,
  isSetupTurnRunning,
  setupConversationMovedTo,
  SetupLimitError,
  AiNotConfiguredError,
} = await import("../run-setup-chat");
const { TurnInProgressError } =
  await import("@/application/chat/running-turns");

const KALISTE = {
  ico: "00248363",
  name: "Obec Kaliště",
  region: "Kraj Vysočina",
  district: "Pelhřimov",
  address: "č.p. 92",
};

const NAMES: Record<string, string> = {
  m1: "Obec Kaliště",
  m2: "Testovací obec",
};

function fakeContainer(opts: {
  memberOf?: string[];
  draft?: string | null;
  chronicles?: { id: string; year: number; municipalityId: string }[];
  stored?: SetupUIMessage[];
}) {
  const user = { id: "user-1" };
  const memberOf = [...(opts.memberOf ?? [])];
  let draft: { municipalityId: string | null } | null =
    opts.draft === undefined ? null : { municipalityId: opts.draft };
  const chronicles = [...(opts.chronicles ?? [])];
  let setupStore: SetupUIMessage[] = opts.stored ?? [];
  const municipality = (id: string) => ({
    id,
    name: NAMES[id] ?? id,
    ico: id === "m1" ? KALISTE.ico : "other",
    district: "Pelhřimov",
    websiteUrl: null,
  });
  const container = {
    userRepository: {
      findById: vi.fn(async () => user),
      update: vi.fn(async () => user),
    },
    municipalityRepository: {
      findById: vi.fn(async (id: string) => municipality(id)),
      findByIds: vi.fn(async (ids: string[]) => ids.map(municipality)),
      create: vi.fn(async () => {
        memberOf.push("m1");
        return { id: "m1" };
      }),
      update: vi.fn(async () => ({})),
    },
    municipalityMemberRepository: {
      findMunicipalityIds: vi.fn(async () => [...memberOf]),
      isMember: vi.fn(async (_u: string, id: string) => memberOf.includes(id)),
      add: vi.fn(async () => {}),
      remove: vi.fn(async () => {}),
    },
    chronicleDraftRepository: {
      get: vi.fn(async () => draft),
      setMunicipality: vi.fn(async (_u: string, id: string | null) => {
        draft = { municipalityId: id };
      }),
      clear: vi.fn(async () => {
        draft = null;
      }),
    },
    knowledgeItemRepository: { create: vi.fn() },
    aresService: {
      findMunicipalityByIco: vi.fn(async () => KALISTE),
      searchMunicipalities: vi.fn(async () => [KALISTE]),
    },
    chronicleEntryRepository: {
      findByMunicipality: vi.fn(async (id: string) =>
        chronicles
          .filter((c) => c.municipalityId === id)
          .map((c) => ({ ...c, period: null })),
      ),
      findById: vi.fn(
        async (id: string) => chronicles.find((c) => c.id === id) ?? null,
      ),
      create: vi.fn(async (data: { year: number }) => ({ id: "e1", ...data })),
    },
    chronicleMessageRepository: { saveMessages: vi.fn(async () => {}) },
    setupMessageRepository: {
      findByUser: vi.fn(async () =>
        setupStore.map((message, position) => ({
          id: message.id,
          userId: "user-1",
          role: message.role,
          position,
          message,
          createdAt: new Date(),
        })),
      ),
      saveConversation: vi.fn(
        async (_userId: string, rows: { message: unknown }[]) => {
          setupStore = rows.map((r) => r.message as SetupUIMessage);
        },
      ),
      deleteByUser: vi.fn(async () => {
        setupStore = [];
      }),
    },
    uploadRepository: { findById: vi.fn(async () => null) },
  };
  return {
    container: container as unknown as Container,
    fake: container,
    stored: () => setupStore,
    draft: () => draft,
  };
}

/** Reads the turn as the page does, to its end. */
async function drain({ stream }: { stream: ReadableStream }) {
  const [forChunks, forMessages] = stream.tee();
  const chunks: { type: string; data?: unknown }[] = [];
  const done = (async () => {
    let last: SetupUIMessage | undefined;
    for await (const m of readUIMessageStream<SetupUIMessage>({
      stream: forMessages,
    })) {
      last = m;
    }
    return last;
  })();
  const reader = forChunks.getReader();
  for (;;) {
    const { done: end, value } = await reader.read();
    if (end) break;
    chunks.push(value);
  }
  return { chunks, assistant: await done };
}

const kickoff: SetupUIMessage = {
  id: "k1",
  role: "user",
  parts: [{ type: "data-trigger", data: { kind: "kickoff" } }],
};

function input(message: SetupUIMessage) {
  return {
    userId: "user-1",
    message,
    scheduleBackground: vi.fn(),
  };
}

describe("runSetupChat", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    streamCall = 0;
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("starts with a hidden kickoff and saves the turn", async () => {
    script = [() => textStep("Dobrý den, jsem Dalimil.")];
    const { container, stored } = fakeContainer({});

    await drain(await runSetupChat(container, input(kickoff)));

    expect(languageModel).toHaveBeenCalledWith("anthropic:claude-haiku-5-5");
    expect(JSON.stringify(model.doStreamCalls[0].prompt)).toContain(
      "opened Dalimil",
    );
    await vi.waitFor(() => expect(stored()).toHaveLength(2));
    expect(stored()[1].role).toBe("assistant");
  });

  it("keeps no empty reply when the turn breaks off", async () => {
    script = [
      () => {
        throw new Error("The simulated model call was aborted.");
      },
    ];
    const { container, stored } = fakeContainer({});
    vi.spyOn(console, "error").mockImplementation(() => {});

    await drain(await runSetupChat(container, input(kickoff)));

    await new Promise((r) => setTimeout(r, 20));
    expect(stored()).toEqual([kickoff]);
  });

  it("finishes the turn and saves Dalimil's answer when the page stops reading", async () => {
    script = [() => textStep("Dobrý den, jsem Dalimil.")];
    const { container, stored } = fakeContainer({});

    const turn = await runSetupChat(container, input(kickoff));
    await turn.stream.cancel();
    await turn.done;

    expect(stored()).toHaveLength(2);
    expect(JSON.stringify(stored()[1])).toContain("Dobrý den, jsem Dalimil.");
  });

  it("refuses a second turn while Dalimil is still answering", async () => {
    script = [
      () => textStep("Dobrý den, jsem Dalimil."),
      () => textStep("Ano?"),
    ];
    const { container } = fakeContainer({});

    const turn = await runSetupChat(container, input(kickoff));
    await expect(
      runSetupChat(container, input(kickoff)),
    ).rejects.toBeInstanceOf(TurnInProgressError);
    await turn.done;

    // Its end frees the conversation.
    await drain(await runSetupChat(container, input(kickoff)));
  });

  it("stops the turn on the user's Stop and keeps what Dalimil did so far", async () => {
    script = [
      () => toolStep("searchMunicipality", { name: "Kaliště" }),
      () => textStep("Našel jsem Kaliště."),
    ];
    const { container, fake, stored } = fakeContainer({});
    // The user presses Stop while the register is searched.
    fake.aresService.searchMunicipalities.mockImplementationOnce(async () => {
      await new Promise((r) => setTimeout(r, 10));
      expect(stopSetupTurn("user-1")).toBe("turn");
      return [KALISTE];
    });

    const turn = await runSetupChat(
      container,
      input({
        id: "u1",
        role: "user",
        parts: [{ type: "text", text: "Kaliště" }],
      }),
    );
    await turn.done;

    // Dalimil is not asked for his next step, but his search is kept.
    expect(streamCall).toBe(1);
    expect(JSON.stringify(stored()[1])).toContain("tool-searchMunicipality");
    expect(stopSetupTurn("user-1")).toBe("none");
  });

  it("stops a turn whose Stop came before it began", async () => {
    script = [() => textStep("Dobrý den, jsem Dalimil.")];
    const { container, stored } = fakeContainer({});
    expect(stopSetupTurn("user-1", "k1")).toBe("early");

    await (
      await runSetupChat(container, input(kickoff))
    ).done;

    // The user stopped it: a page loaded later does not ask it again.
    expect(stored()).toEqual([{ ...kickoff, metadata: { stopped: true } }]);
  });

  it("leaves out empty replies saved before", async () => {
    const { container } = fakeContainer({
      stored: [kickoff, { id: "a0", role: "assistant", parts: [] }],
    });

    expect(await loadSetupConversation(container, "user-1")).toEqual([kickoff]);
  });

  it("stops at the confirmation button and continues after approval", async () => {
    script = [
      () =>
        toolStep("confirmMunicipality", {
          ico: "00248363",
          name: "Kaliště",
          district: "Pelhřimov",
        }),
      () => textStep("Obec je uložená."),
    ];
    const { container, fake, stored } = fakeContainer({});

    // Turn 1: the model asks for confirmation; nothing is created yet.
    await drain(
      await runSetupChat(
        container,
        input({
          id: "u1",
          role: "user",
          parts: [{ type: "text", text: "Kaliště" }],
        }),
      ),
    );
    await vi.waitFor(() => expect(stored()).toHaveLength(2));
    const asked = stored()[1];
    const card = asked.parts.find(
      (p) => p.type === "tool-confirmMunicipality",
    ) as { state: string; approval: { id: string } };
    expect(card.state).toBe("approval-requested");
    expect(fake.municipalityRepository.create).not.toHaveBeenCalled();

    // Turn 2: the user pressed "Ano, je to naše obec".
    const answered = {
      ...asked,
      parts: asked.parts.map((p) =>
        p.type === "tool-confirmMunicipality"
          ? {
              ...p,
              state: "approval-responded",
              approval: { id: card.approval.id, approved: true },
            }
          : p,
      ),
    } as SetupUIMessage;
    const { chunks } = await drain(
      await runSetupChat(container, input(answered)),
    );

    expect(fake.aresService.findMunicipalityByIco).toHaveBeenCalledWith(
      "00248363",
    );
    expect(fake.municipalityRepository.create).toHaveBeenCalledTimes(1);
    expect(chunks).toContainEqual(
      expect.objectContaining({
        type: "data-setup",
        data: expect.objectContaining({ kind: "municipality-confirmed" }),
      }),
    );
  });

  it("continues when the user types instead of pressing the button", async () => {
    script = [
      () =>
        toolStep("confirmMunicipality", {
          ico: "00248363",
          name: "Kaliště",
          district: "Pelhřimov",
        }),
      () => textStep("Potvrďte prosím obec tlačítkem."),
    ];
    const { container, fake, stored } = fakeContainer({});
    const callsBefore = model.doStreamCalls.length;

    await drain(
      await runSetupChat(
        container,
        input({
          id: "u1",
          role: "user",
          parts: [{ type: "text", text: "Kaliště" }],
        }),
      ),
    );
    await vi.waitFor(() => expect(stored()).toHaveLength(2));

    await drain(
      await runSetupChat(
        container,
        input({
          id: "u2",
          role: "user",
          parts: [{ type: "text", text: "ano, to je ona" }],
        }),
      ),
    );

    // The model got a consistent history: the request was declined.
    expect(model.doStreamCalls).toHaveLength(callsBefore + 2);
    expect(JSON.stringify(model.doStreamCalls.at(-1)!.prompt)).toContain(
      "instead of pressing the button",
    );
    await vi.waitFor(() => expect(stored()).toHaveLength(4));
    const card = stored()[1].parts.find(
      (p) => p.type === "tool-confirmMunicipality",
    ) as { state: string };
    expect(card.state).toBe("output-denied");
    expect(fake.municipalityRepository.create).not.toHaveBeenCalled();
  });

  it("creates the chronicle in the settled municipality and clears the draft", async () => {
    script = [
      () => toolStep("createChronicle", { year: 2025 }),
      () => textStep("Kronika je založená."),
    ];
    const earlier: SetupUIMessage = {
      id: "u0",
      role: "user",
      parts: [{ type: "text", text: "Ano" }],
    };
    const { container, fake, draft } = fakeContainer({
      memberOf: ["m1"],
      draft: "m1",
      stored: [earlier],
    });

    await drain(
      await runSetupChat(
        container,
        input({
          id: "u1",
          role: "user",
          parts: [{ type: "text", text: "Začněme rokem 2025" }],
        }),
      ),
    );

    expect(fake.chronicleEntryRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ municipalityId: "m1", year: 2025 }),
    );
    await vi.waitFor(() =>
      expect(fake.setupMessageRepository.deleteByUser).toHaveBeenCalledWith(
        "user-1",
      ),
    );
    expect(fake.chronicleMessageRepository.saveMessages).toHaveBeenCalledWith(
      "e1",
      expect.arrayContaining([expect.objectContaining({ id: "u0" })]),
    );
    expect(draft()).toBeNull();
  });

  it("tells a page that waited for the turn where the conversation went", async () => {
    script = [
      () => toolStep("createChronicle", { year: 2025 }),
      () => textStep("Kronika je založená."),
      () => textStep("Dobrý den, jsem Dalimil."),
    ];
    const { container } = fakeContainer({ memberOf: ["m1"], draft: "m1" });

    const turn = await runSetupChat(
      container,
      input({
        id: "u1",
        role: "user",
        parts: [{ type: "text", text: "Začněme rokem 2025" }],
      }),
    );
    expect(isSetupTurnRunning("user-1")).toBe(true);
    await turn.done;

    expect(isSetupTurnRunning("user-1")).toBe(false);
    // With the message whose turn moved it: only a page that sent it follows.
    expect(setupConversationMovedTo("user-1")).toEqual({
      entryId: "e1",
      messageId: "u1",
    });

    // The next new-chronicle conversation starts afresh.
    await (
      await runSetupChat(container, input(kickoff))
    ).done;
    expect(setupConversationMovedTo("user-1")).toBeNull();
  });

  it("offers the user's municipalities with a choice card", async () => {
    script = [() => textStep("Pro kterou obec?")];
    const { container } = fakeContainer({ memberOf: ["m1", "m2"] });

    await drain(await runSetupChat(container, input(kickoff)));

    const call = model.doStreamCalls.at(-1)!;
    const system = JSON.stringify(call.prompt[0]);
    expect(system).toContain("Obec Kaliště");
    expect(system).toContain("m1");
    expect(system).toContain("Testovací obec");
    expect(system).toContain("m2");
    const names = (call.tools ?? []).map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining(["offerChoices", "useMunicipality"]),
    );
  });

  it("drops a draft municipality the user left and asks again", async () => {
    script = [() => textStep("Pro kterou obec?")];
    const { container, fake, draft } = fakeContainer({
      memberOf: ["m1"],
      draft: "m2",
    });

    await drain(await runSetupChat(container, input(kickoff)));

    expect(fake.chronicleDraftRepository.setMunicipality).toHaveBeenCalledWith(
      "user-1",
      null,
    );
    expect(draft()).toEqual({ municipalityId: null });
    const system = JSON.stringify(model.doStreamCalls.at(-1)!.prompt[0]);
    expect(system).not.toContain("Testovací obec");
  });

  it("refuses past the message cap", async () => {
    const stored = Array.from(
      { length: 40 },
      (_, i): SetupUIMessage => ({
        id: `u${i}`,
        role: "user",
        parts: [{ type: "text", text: "?" }],
      }),
    );
    const { container } = fakeContainer({ stored });
    await expect(
      runSetupChat(
        container,
        input({ id: "x", role: "user", parts: [{ type: "text", text: "?" }] }),
      ),
    ).rejects.toBeInstanceOf(SetupLimitError);
  });

  it("refuses without an Anthropic key", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    const { container } = fakeContainer({});
    await expect(
      runSetupChat(container, input(kickoff)),
    ).rejects.toBeInstanceOf(AiNotConfiguredError);
  });
});

describe("startNewChronicleDraft", () => {
  it("starts a fresh draft for a municipality from its page", async () => {
    const { container, fake, stored, draft } = fakeContainer({
      memberOf: ["m1"],
      stored: [
        { id: "u0", role: "user", parts: [{ type: "text", text: "?" }] },
      ],
    });
    await startNewChronicleDraft(container, "user-1", "m1");
    expect(fake.setupMessageRepository.deleteByUser).toHaveBeenCalledWith(
      "user-1",
    );
    expect(stored()).toEqual([]);
    expect(draft()).toEqual({ municipalityId: "m1" });
  });

  it("refuses a municipality the user is not a member of", async () => {
    const { container, fake } = fakeContainer({ memberOf: ["m1"] });
    await expect(
      startNewChronicleDraft(container, "user-1", "m2"),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(fake.setupMessageRepository.deleteByUser).not.toHaveBeenCalled();
  });
});
