import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MockLanguageModelV3 } from "ai/test";
import { readUIMessageStream, simulateReadableStream } from "ai";
import type { Container } from "@/container";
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

const {
  runSetupChat,
  isSetupOpen,
  SetupClosedError,
  SetupLimitError,
  AiNotConfiguredError,
} = await import("../run-setup-chat");

const KALISTE = {
  ico: "00248363",
  name: "Obec Kaliště",
  region: "Kraj Vysočina",
  district: "Pelhřimov",
  address: "č.p. 92",
};

function fakeContainer(opts: {
  municipalityId?: string | null;
  chronicles?: number;
  stored?: SetupUIMessage[];
}) {
  const user = {
    id: "user-1",
    municipalityId: opts.municipalityId ?? null,
  };
  const memberOf = () => (user.municipalityId ? [user.municipalityId] : []);
  let setupStore: SetupUIMessage[] = opts.stored ?? [];
  const container = {
    userRepository: {
      findById: vi.fn(async () => user),
      update: vi.fn(async (_id: string, data: Record<string, unknown>) => {
        Object.assign(user, data);
        return user;
      }),
    },
    municipalityRepository: {
      findById: vi.fn(async () =>
        user.municipalityId
          ? {
              id: user.municipalityId,
              name: "Obec Kaliště",
              district: "Pelhřimov",
              websiteUrl: null,
            }
          : null,
      ),
      findByIds: vi.fn(async (ids: string[]) =>
        ids.map((id) => ({ id, ico: "other" })),
      ),
      create: vi.fn(async () => {
        user.municipalityId = "m1";
        return { id: "m1" };
      }),
      update: vi.fn(async () => ({})),
    },
    municipalityMemberRepository: {
      findMunicipalityIds: vi.fn(async () => memberOf()),
      add: vi.fn(async () => {}),
      remove: vi.fn(async () => {}),
    },
    knowledgeItemRepository: { create: vi.fn() },
    aresService: {
      findMunicipalityByIco: vi.fn(async () => KALISTE),
      searchMunicipalities: vi.fn(async () => [KALISTE]),
    },
    chronicleEntryRepository: {
      findByMunicipality: vi.fn(async () =>
        Array.from({ length: opts.chronicles ?? 0 }, (_, i) => ({
          id: `old-${i}`,
        })),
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
  };
}

async function drain(stream: ReadableStream) {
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
    abortSignal: new AbortController().signal,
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

  it("moves the conversation into the first chronicle", async () => {
    script = [
      () => toolStep("createFirstChronicle", { year: 2025 }),
      () => textStep("Kronika je založená."),
    ];
    const earlier: SetupUIMessage = {
      id: "u0",
      role: "user",
      parts: [{ type: "text", text: "Ano" }],
    };
    const { container, fake } = fakeContainer({
      municipalityId: "m1",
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

    await vi.waitFor(() =>
      expect(fake.setupMessageRepository.deleteByUser).toHaveBeenCalledWith(
        "user-1",
      ),
    );
    expect(fake.chronicleMessageRepository.saveMessages).toHaveBeenCalledWith(
      "e1",
      expect.arrayContaining([expect.objectContaining({ id: "u0" })]),
    );
  });

  it("refuses when setup is closed", async () => {
    const { container } = fakeContainer({
      municipalityId: "m1",
      chronicles: 1,
    });
    await expect(
      runSetupChat(container, input(kickoff)),
    ).rejects.toBeInstanceOf(SetupClosedError);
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

describe("isSetupOpen", () => {
  it("is open for a user without a municipality", async () => {
    const { container } = fakeContainer({});
    expect(await isSetupOpen(container, "user-1")).toBe(true);
  });

  it("is closed once the municipality has a chronicle", async () => {
    const { container } = fakeContainer({
      municipalityId: "m1",
      chronicles: 1,
    });
    expect(await isSetupOpen(container, "user-1")).toBe(false);
  });

  it("is closed for an invited user who never talked about setup", async () => {
    const { container } = fakeContainer({ municipalityId: "m1" });
    expect(await isSetupOpen(container, "user-1")).toBe(false);
  });

  it("stays open between confirming the municipality and the first chronicle", async () => {
    const { container } = fakeContainer({
      municipalityId: "m1",
      stored: [
        { id: "u0", role: "user", parts: [{ type: "text", text: "Ano" }] },
      ],
    });
    expect(await isSetupOpen(container, "user-1")).toBe(true);
  });
});
