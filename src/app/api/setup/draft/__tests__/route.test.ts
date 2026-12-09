import { describe, it, expect, vi } from "vitest";

const findNewChronicleDraft = vi.hoisted(() =>
  vi.fn(async () => ({ municipalityName: "Obec Račice" })),
);
const discardNewChronicleDraft = vi.hoisted(() => vi.fn(async () => {}));
let userId: string | null = "u1";
vi.mock("@/infrastructure/auth/auth", () => ({
  auth: async () => (userId ? { user: { id: userId } } : null),
}));
vi.mock("@/application/use-cases/new-chronicle-draft", () => ({
  findNewChronicleDraft,
  discardNewChronicleDraft,
}));
vi.mock("@/container", () => ({ getContainer: () => ({}) }));

const { GET, DELETE } = await import("../route");

describe("/api/setup/draft", () => {
  it("answers the user's new chronicle being set up", async () => {
    userId = "u1";
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      draft: { municipalityName: "Obec Račice" },
    });
    expect(findNewChronicleDraft).toHaveBeenCalledWith(expect.anything(), "u1");
  });

  it("throws the new chronicle being set up away", async () => {
    userId = "u1";
    const res = await DELETE();
    expect(res.status).toBe(200);
    expect(discardNewChronicleDraft).toHaveBeenCalledWith(
      expect.anything(),
      "u1",
    );
  });

  it("refuses without a signed-in user", async () => {
    userId = null;
    expect((await GET()).status).toBe(401);
    expect((await DELETE()).status).toBe(401);
  });
});
