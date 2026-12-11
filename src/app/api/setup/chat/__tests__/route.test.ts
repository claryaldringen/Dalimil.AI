import { describe, it, expect, vi, beforeEach } from "vitest";

const turnDone = Promise.resolve();
const runSetupChat = vi.hoisted(() =>
  vi.fn(async (_container: unknown, _input: Record<string, unknown>) => ({
    stream: new ReadableStream(),
    done: Promise.resolve() as Promise<void>,
  })),
);
const after = vi.hoisted(() => vi.fn());
vi.mock("next/server", async (original) => ({
  ...(await original<object>()),
  after,
}));
vi.mock("@/infrastructure/auth/auth", () => ({
  auth: async () => ({ user: { id: "u1" } }),
}));
vi.mock("@/lib/env", () => ({ env: {} }));
vi.mock("@/container", () => ({ getContainer: () => ({}) }));
vi.mock("@/application/use-cases/run-setup-chat", async (original) => ({
  ...(await original<object>()),
  runSetupChat,
}));

const { POST } = await import("../route");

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
    runSetupChat.mockClear();
    after.mockClear();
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
    expect(after).toHaveBeenCalledWith(turnDone);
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
    expect((await res.json()).error).toMatch(/ještě odpovídá/);
  });
});
