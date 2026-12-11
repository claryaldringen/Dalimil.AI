import { describe, it, expect, vi, beforeEach } from "vitest";

let signedIn = true;
const stopSetupTurn = vi.hoisted(() => vi.fn((_userId: string) => true));
vi.mock("@/infrastructure/auth/auth", () => ({
  auth: async () => (signedIn ? { user: { id: "u1" } } : null),
}));
vi.mock("@/container", () => ({ getContainer: () => ({}) }));
vi.mock("@/application/use-cases/run-setup-chat", () => ({
  stopSetupTurn,
}));

const { POST } = await import("../route");

describe("POST /api/setup/chat/stop", () => {
  beforeEach(() => {
    signedIn = true;
    stopSetupTurn.mockClear();
  });

  it("stops Dalimil's answer in the user's new-chronicle conversation", async () => {
    const res = await POST();
    expect(res.status).toBe(204);
    expect(stopSetupTurn).toHaveBeenCalledWith("u1");
  });

  it("answers 204 also when Dalimil is not answering", async () => {
    stopSetupTurn.mockReturnValueOnce(false);
    expect((await POST()).status).toBe(204);
  });

  it("refuses without a session", async () => {
    signedIn = false;
    expect((await POST()).status).toBe(401);
    expect(stopSetupTurn).not.toHaveBeenCalled();
  });
});
