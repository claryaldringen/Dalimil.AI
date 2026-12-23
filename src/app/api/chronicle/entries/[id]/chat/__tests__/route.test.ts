import { describe, it, expect, vi, beforeEach } from "vitest";

const entries: Record<string, { id: string; municipalityId: string }> = {
  e1: { id: "e1", municipalityId: "m1" },
  e2: { id: "e2", municipalityId: "m2" },
};
let memberOf = ["m1"];
const turnDone = Promise.resolve();
const runChronicleChat = vi.fn(
  async (_container: unknown, _input: Record<string, unknown>) => ({
    stream: new ReadableStream(),
    done: turnDone,
  }),
);
const after = vi.hoisted(() => vi.fn());
const usageRecorded = vi.hoisted(() => vi.fn(async () => {}));
// What the GET asked, in order.
const asked = vi.hoisted(() => [] as string[]);
vi.mock("next/server", async (original) => ({
  ...(await original<object>()),
  after,
}));
vi.mock("@/infrastructure/auth/auth", () => ({
  auth: async () => ({ user: { id: "u1" } }),
}));
vi.mock("@/application/use-cases/run-chronicle-chat", async (original) => {
  const real = await original<{
    isChronicleTurnRunning: (id: string) => boolean;
  }>();
  return {
    ...real,
    runChronicleChat,
    isChronicleTurnRunning: (id: string) => {
      asked.push("running");
      return real.isChronicleTurnRunning(id);
    },
  };
});
vi.mock("@/container", () => ({
  getContainer: () => ({
    usageRecorded,
    chronicleEntryRepository: {
      findById: async (id: string) => entries[id] ?? null,
    },
    municipalityMemberRepository: {
      isMember: async (_u: string, m: string) => memberOf.includes(m),
    },
    chronicleMessageRepository: {
      findByEntry: async () => (
        asked.push("messages"),
        [
          {
            id: "m1",
            message: {
              id: "m1",
              role: "user",
              parts: [{ type: "text", text: "Ahoj" }],
            },
          },
        ]
      ),
    },
  }),
}));

const { GET, POST } = await import("../route");

const get = (id: string) =>
  GET(new Request(`http://localhost/api/chronicle/entries/${id}/chat`), {
    params: Promise.resolve({ id }),
  });

describe("GET /api/chronicle/entries/[id]/chat", () => {
  beforeEach(() => {
    memberOf = ["m1"];
  });

  it("returns the stored conversation", async () => {
    const res = await get("e1");
    expect(res.status).toBe(200);
    expect((await res.json()).messages).toEqual([
      { id: "m1", role: "user", parts: [{ type: "text", text: "Ahoj" }] },
    ]);
  });

  it("says whether Dalimil is still answering", async () => {
    asked.length = 0;
    expect((await (await get("e1")).json()).turnRunning).toBe(false);
    // Asked first: a turn ending meanwhile then shows in the messages, so
    // its stored reply never looks broken off.
    expect(asked).toEqual(["running", "messages"]);
  });

  it("does not show a chronicle of another municipality", async () => {
    expect((await get("e2")).status).toBe(404);
    expect((await get("missing")).status).toBe(404);
  });
});

describe("POST /api/chronicle/entries/[id]/chat", () => {
  const post = (id: string) =>
    POST(
      new Request(`http://localhost/api/chronicle/entries/${id}/chat`, {
        method: "POST",
        body: JSON.stringify({
          message: {
            id: "x",
            role: "user",
            parts: [{ type: "text", text: "Ahoj" }],
          },
        }),
      }),
      { params: Promise.resolve({ id }) },
    );

  beforeEach(() => {
    memberOf = ["m1"];
    runChronicleChat.mockClear();
    after.mockClear();
    usageRecorded.mockClear();
  });

  it("does not let a closed page end the turn, and keeps the server on until it ends", async () => {
    expect((await post("e1")).status).toBe(200);
    // Only the user's Stop ends a turn, not the request going away.
    expect(runChronicleChat.mock.calls[0][1]).not.toHaveProperty("abortSignal");
    // Until the turn has ended and the usage of its model calls is written.
    expect(after).toHaveBeenCalledTimes(1);
    await after.mock.calls[0][0];
    expect(usageRecorded).toHaveBeenCalled();
  });

  it("answers 409 while Dalimil is still answering the previous message", async () => {
    const { TurnInProgressError } =
      await import("@/application/chat/running-turns");
    runChronicleChat.mockRejectedValueOnce(new TurnInProgressError());
    const res = await post("e1");
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toMatch(/ještě odpovídá/);
    // The page tells it from other errors and waits for the turn.
    expect(body.code).toBe("turn-running");
  });

  it("answers 404 when the user is no longer a member", async () => {
    memberOf = [];
    expect((await post("e1")).status).toBe(404);
    expect(runChronicleChat).not.toHaveBeenCalled();
  });

  it("runs the chat for a member without a municipality from the session", async () => {
    expect((await post("e1")).status).toBe(200);
    expect(runChronicleChat).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ entryId: "e1", userId: "u1" }),
    );
    expect(runChronicleChat.mock.calls[0][1]).not.toHaveProperty(
      "municipalityId",
    );
  });
});
