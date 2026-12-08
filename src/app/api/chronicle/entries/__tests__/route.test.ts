// @vitest-environment node
import { describe, it, expect, vi } from "vitest";

const createChronicle = vi.hoisted(() =>
  vi.fn(async (_deps: unknown, input: { municipalityId: string }) => ({
    id: "e1",
    ...input,
  })),
);
vi.mock("@/infrastructure/auth/auth", () => ({
  auth: async () => ({ user: { id: "u1" } }),
}));
vi.mock("@/application/use-cases/create-chronicle", () => ({
  createChronicle,
}));
vi.mock("@/container", () => ({
  getContainer: () => ({
    municipalityMemberRepository: {
      isMember: async (_u: string, m: string) => m === "m1",
    },
  }),
}));

const { POST } = await import("../route");
const create = (body: object) =>
  POST(
    new Request("http://localhost/api/chronicle/entries", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  );

describe("POST /api/chronicle/entries", () => {
  it("refuses a chronicle that names no municipality", async () => {
    expect((await create({ year: 2024 })).status).toBe(400);
    expect(createChronicle).not.toHaveBeenCalled();
  });

  it("creates a chronicle of a municipality the user belongs to", async () => {
    expect((await create({ year: 2024, municipalityId: "m2" })).status).toBe(
      404,
    );
    const res = await create({ year: 2024, municipalityId: "m1" });
    expect(res.status).toBe(201);
    expect(createChronicle).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        municipalityId: "m1",
        userId: "u1",
        year: 2024,
      }),
    );
  });
});
