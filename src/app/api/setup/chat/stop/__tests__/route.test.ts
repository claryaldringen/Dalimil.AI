import { describe, it, expect, vi, beforeEach } from "vitest";

let signedIn = true;
const stopSetupTurn = vi.hoisted(() =>
  vi.fn((_userId: string, _messageId?: string): string => "turn"),
);
vi.mock("@/infrastructure/auth/auth", () => ({
  auth: async () => (signedIn ? { user: { id: "u1" } } : null),
}));
vi.mock("@/container", () => ({ getContainer: () => ({}) }));
vi.mock("@/application/use-cases/run-setup-chat", () => ({
  stopSetupTurn,
}));

const { POST } = await import("../route");

const stop = (body?: string) =>
  POST(
    new Request("http://localhost/api/setup/chat/stop", {
      method: "POST",
      body,
    }),
  );

describe("POST /api/setup/chat/stop", () => {
  beforeEach(() => {
    signedIn = true;
    stopSetupTurn.mockClear();
  });

  it("stops Dalimil's answer in the user's new-chronicle conversation", async () => {
    const res = await stop();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ stopped: "turn" });
    expect(stopSetupTurn).toHaveBeenCalledWith("u1", undefined);
  });

  it("names the message whose turn may not have begun yet", async () => {
    await stop(JSON.stringify({ messageId: "k1" }));
    expect(stopSetupTurn).toHaveBeenCalledWith("u1", "k1");
  });

  it("says when it only noted the stop for the message's turn", async () => {
    stopSetupTurn.mockReturnValueOnce("other-turn");
    const res = await stop(JSON.stringify({ messageId: "k1" }));
    expect(await res.json()).toEqual({ stopped: "other-turn" });
  });

  it("says when Dalimil is not answering", async () => {
    stopSetupTurn.mockReturnValueOnce("none");
    const res = await stop();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ stopped: "none" });
  });

  it("refuses without a session", async () => {
    signedIn = false;
    expect((await stop()).status).toBe(401);
    expect(stopSetupTurn).not.toHaveBeenCalled();
  });
});
