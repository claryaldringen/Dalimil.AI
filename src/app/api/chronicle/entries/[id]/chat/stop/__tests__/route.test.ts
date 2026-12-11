import { describe, it, expect, vi, beforeEach } from "vitest";

const entries: Record<string, { id: string; municipalityId: string }> = {
  e1: { id: "e1", municipalityId: "m1" },
  e2: { id: "e2", municipalityId: "m2" },
};
let memberOf = ["m1"];
let signedIn = true;
const stopChronicleTurn = vi.hoisted(() =>
  vi.fn((_id: string, _messageId?: string): string => "turn"),
);
vi.mock("@/infrastructure/auth/auth", () => ({
  auth: async () => (signedIn ? { user: { id: "u1" } } : null),
}));
vi.mock("@/application/use-cases/run-chronicle-chat", async (original) => ({
  ...(await original<object>()),
  stopChronicleTurn,
}));
vi.mock("@/container", () => ({
  getContainer: () => ({
    chronicleEntryRepository: {
      findById: async (id: string) => entries[id] ?? null,
    },
    municipalityMemberRepository: {
      isMember: async (_u: string, m: string) => memberOf.includes(m),
    },
  }),
}));

const { POST } = await import("../route");

const stop = (id: string, body?: string) =>
  POST(
    new Request(`http://localhost/api/chronicle/entries/${id}/chat/stop`, {
      method: "POST",
      body,
    }),
    { params: Promise.resolve({ id }) },
  );

describe("POST /api/chronicle/entries/[id]/chat/stop", () => {
  beforeEach(() => {
    memberOf = ["m1"];
    signedIn = true;
    stopChronicleTurn.mockClear();
  });

  it("stops Dalimil's answer in the chronicle's conversation", async () => {
    const res = await stop("e1");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ stopped: "turn" });
    expect(stopChronicleTurn).toHaveBeenCalledWith("e1", undefined);
  });

  it("names the message whose turn may not have begun yet", async () => {
    await stop("e1", JSON.stringify({ messageId: "u7" }));
    expect(stopChronicleTurn).toHaveBeenCalledWith("e1", "u7");

    // A body it cannot read still stops the running turn.
    await stop("e1", "{nope");
    expect(stopChronicleTurn).toHaveBeenLastCalledWith("e1", undefined);
  });

  it("says when it only noted the stop for the message's turn", async () => {
    // Another message's turn runs: the message named gets refused.
    stopChronicleTurn.mockReturnValueOnce("other-turn");
    const res = await stop("e1", JSON.stringify({ messageId: "u7" }));
    expect(await res.json()).toEqual({ stopped: "other-turn" });

    // Nothing runs yet: the message's turn begins stopped.
    stopChronicleTurn.mockReturnValueOnce("early");
    const early = await stop("e1", JSON.stringify({ messageId: "u7" }));
    expect(await early.json()).toEqual({ stopped: "early" });
  });

  it("says when Dalimil is not answering", async () => {
    stopChronicleTurn.mockReturnValueOnce("none");
    const res = await stop("e1");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ stopped: "none" });
  });

  it("does not stop a chronicle of another municipality", async () => {
    expect((await stop("e2")).status).toBe(404);
    expect((await stop("missing")).status).toBe(404);
    expect(stopChronicleTurn).not.toHaveBeenCalled();
  });

  it("refuses without a session", async () => {
    signedIn = false;
    expect((await stop("e1")).status).toBe(401);
    expect(stopChronicleTurn).not.toHaveBeenCalled();
  });
});
