import { describe, it, expect, vi, beforeEach } from "vitest";

let signedIn = true;
const stopSetupTurn = vi.hoisted(() =>
  vi.fn((_userId: string, _messageId?: string) => true),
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
    expect(res.status).toBe(204);
    expect(stopSetupTurn).toHaveBeenCalledWith("u1", undefined);
  });

  it("names the message whose turn may not have begun yet", async () => {
    await stop(JSON.stringify({ messageId: "k1" }));
    expect(stopSetupTurn).toHaveBeenCalledWith("u1", "k1");
  });

  it("answers 204 also when Dalimil is not answering", async () => {
    stopSetupTurn.mockReturnValueOnce(false);
    expect((await stop()).status).toBe(204);
  });

  it("refuses without a session", async () => {
    signedIn = false;
    expect((await stop()).status).toBe(401);
    expect(stopSetupTurn).not.toHaveBeenCalled();
  });
});
