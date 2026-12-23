import { describe, it, expect, vi, beforeEach } from "vitest";

const turnDone = Promise.resolve();
const runSetupChat = vi.hoisted(() =>
  vi.fn(async (_container: unknown, _input: Record<string, unknown>) => ({
    stream: new ReadableStream(),
    done: Promise.resolve() as Promise<void>,
  })),
);
const after = vi.hoisted(() => vi.fn());
const usageRecorded = vi.hoisted(() => vi.fn(async () => {}));
// What the GET asked, in order.
const asked = vi.hoisted(() => [] as string[]);
const setup = vi.hoisted(() => ({
  running: false,
  movedTo: null as { entryId: string; messageId: string } | null,
}));
vi.mock("next/server", async (original) => ({
  ...(await original<object>()),
  after,
}));
let signedIn = true;
vi.mock("@/infrastructure/auth/auth", () => ({
  auth: async () => (signedIn ? { user: { id: "u1" } } : null),
}));
vi.mock("@/lib/env", () => ({ env: {} }));
vi.mock("@/container", () => ({ getContainer: () => ({ usageRecorded }) }));
vi.mock("@/application/use-cases/run-setup-chat", async (original) => ({
  ...(await original<object>()),
  runSetupChat,
  isSetupTurnRunning: (userId: string) => {
    asked.push(`running:${userId}`);
    return setup.running;
  },
  loadSetupConversation: async (_c: unknown, userId: string) => {
    asked.push(`messages:${userId}`);
    return [
      { id: "k1", role: "user", parts: [{ type: "text", text: "Ahoj" }] },
    ];
  },
  setupConversationMovedTo: (userId: string) => {
    asked.push(`moved:${userId}`);
    return setup.movedTo;
  },
}));

const { GET, POST } = await import("../route");

describe("GET /api/setup/chat", () => {
  beforeEach(() => {
    signedIn = true;
    asked.length = 0;
    setup.running = false;
    setup.movedTo = null;
  });

  it("returns the stored conversation and whether Dalimil is still answering", async () => {
    setup.running = true;
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      messages: [
        { id: "k1", role: "user", parts: [{ type: "text", text: "Ahoj" }] },
      ],
      turnRunning: true,
      movedTo: null,
    });
    // Asked first: a turn ending meanwhile then shows in the messages.
    expect(asked[0]).toBe("running:u1");
  });

  it("says where the conversation went when the turn founded the chronicle", async () => {
    setup.movedTo = { entryId: "e1", messageId: "x" };
    expect((await (await GET()).json()).movedTo).toEqual({
      entryId: "e1",
      messageId: "x",
    });
  });

  it("refuses without a session", async () => {
    signedIn = false;
    expect((await GET()).status).toBe(401);
    expect(asked).toEqual([]);
  });
});

const post = () =>
  POST(
    new Request("http://localhost/api/setup/chat", {
      method: "POST",
      body: JSON.stringify({
        message: {
          id: "x",
          role: "user",
          parts: [{ type: "text", text: "Kaliště" }],
        },
      }),
    }),
  );

describe("POST /api/setup/chat", () => {
  beforeEach(() => {
    signedIn = true;
    runSetupChat.mockClear();
    after.mockClear();
    usageRecorded.mockClear();
  });

  it("does not let a closed page end the turn, and keeps the server on until it ends", async () => {
    runSetupChat.mockResolvedValueOnce({
      stream: new ReadableStream(),
      done: turnDone,
    });
    expect((await post()).status).toBe(200);
    expect(runSetupChat).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ userId: "u1" }),
    );
    // Only the user's Stop ends a turn, not the request going away.
    expect(runSetupChat.mock.calls[0][1]).not.toHaveProperty("abortSignal");
    // Until the turn has ended and the usage of its model calls is written.
    expect(after).toHaveBeenCalledTimes(1);
    await after.mock.calls[0][0];
    expect(usageRecorded).toHaveBeenCalled();
  });

  it("starts background work at once and keeps the server on until it is done", async () => {
    await post();
    const { scheduleBackground } = runSetupChat.mock.calls[0][1] as {
      scheduleBackground: (task: () => Promise<void>) => void;
    };
    const task = vi.fn(async () => {});

    scheduleBackground(task);

    // Not a callback for after the response: that may never run once the
    // response has closed while the turn goes on.
    expect(task).toHaveBeenCalledTimes(1);
    expect(after).toHaveBeenLastCalledWith(expect.any(Promise));
  });

  it("answers 409 while Dalimil is still answering the previous message", async () => {
    const { TurnInProgressError } =
      await import("@/application/chat/running-turns");
    runSetupChat.mockRejectedValueOnce(new TurnInProgressError());
    const res = await post();
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toMatch(/ještě odpovídá/);
    // The page tells it from other errors and waits for the turn.
    expect(body.code).toBe("turn-running");
  });
});
