import { describe, it, expect, vi } from "vitest";
import { LastMemberError, NotFoundError } from "@/domain/errors";

const leaveMunicipality = vi.hoisted(() =>
  vi.fn(async () => ({ deleted: true })),
);
vi.mock("@/infrastructure/auth/auth", () => ({
  auth: async () => ({ user: { id: "u1" } }),
}));
vi.mock("@/application/use-cases/leave-municipality", () => ({
  leaveMunicipality,
}));
vi.mock("@/container", () => ({ getContainer: () => ({}) }));

const { DELETE } = await import("../route");

describe("DELETE /api/municipalities/[id]/membership", () => {
  it("leaves the municipality and says whether it was deleted", async () => {
    const res = await DELETE(new Request("http://localhost/x"), {
      params: Promise.resolve({ id: "m1" }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: true });
    expect(leaveMunicipality).toHaveBeenCalledWith(
      expect.anything(),
      "u1",
      "m1",
      { deleteIfLast: false },
    );
  });

  it("passes on that the user agreed to delete the municipality", async () => {
    await DELETE(
      new Request("http://localhost/x", {
        method: "DELETE",
        body: JSON.stringify({ deleteIfLast: true }),
      }),
      { params: Promise.resolve({ id: "m1" }) },
    );
    expect(leaveMunicipality).toHaveBeenLastCalledWith(
      expect.anything(),
      "u1",
      "m1",
      { deleteIfLast: true },
    );
  });

  it("answers 409 with what would be deleted when the user is the last member", async () => {
    leaveMunicipality.mockRejectedValueOnce(
      new LastMemberError({ chronicles: 2, materials: 340 }),
    );
    const res = await DELETE(new Request("http://localhost/x"), {
      params: Promise.resolve({ id: "m1" }),
    });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      lastMember: true,
      summary: { chronicles: 2, materials: 340 },
    });
  });

  it("answers 404 when the user is not a member", async () => {
    leaveMunicipality.mockRejectedValueOnce(
      new NotFoundError("Municipality", "m9"),
    );
    const res = await DELETE(new Request("http://localhost/x"), {
      params: Promise.resolve({ id: "m9" }),
    });
    expect(res.status).toBe(404);
  });
});
