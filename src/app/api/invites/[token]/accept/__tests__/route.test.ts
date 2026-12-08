import { describe, it, expect, vi } from "vitest";

const acceptInvite = vi.hoisted(() => vi.fn());
vi.mock("@/infrastructure/auth/auth", () => ({
  auth: async () => ({ user: { id: "u1" } }),
}));
vi.mock("@/application/use-cases/accept-invite", () => ({ acceptInvite }));
vi.mock("@/container", () => ({ getContainer: () => ({}) }));

const { POST } = await import("../route");
const accept = () =>
  POST(new Request("http://localhost/x", { method: "POST" }), {
    params: Promise.resolve({ token: "abc" }),
  });

describe("POST /api/invites/[token]/accept", () => {
  it("joins the municipality and says which", async () => {
    acceptInvite.mockResolvedValueOnce({ ok: true, municipalityId: "m1" });
    const res = await accept();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ municipalityId: "m1" });
    expect(acceptInvite).toHaveBeenCalledWith(expect.anything(), "u1", "abc");
  });

  it("an expired invitation is refused in Czech", async () => {
    acceptInvite.mockResolvedValueOnce({ ok: false, reason: "expired" });
    const res = await accept();
    expect(res.status).toBe(410);
    expect((await res.json()).error).toBe(
      "Pozvánka už neplatí. Požádejte o novou.",
    );
  });
});
