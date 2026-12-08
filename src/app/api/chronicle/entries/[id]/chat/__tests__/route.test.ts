import { describe, it, expect, vi } from "vitest";

const entries: Record<string, { id: string; municipalityId: string }> = {
  e1: { id: "e1", municipalityId: "m1" },
  e2: { id: "e2", municipalityId: "m2" },
};
vi.mock("@/infrastructure/auth/auth", () => ({
  auth: async () => ({ user: { id: "u1", municipalityId: "m1" } }),
}));
vi.mock("@/container", () => ({
  getContainer: () => ({
    chronicleEntryRepository: {
      findById: async (id: string) => entries[id] ?? null,
    },
    chronicleMessageRepository: {
      findByEntry: async () => [
        {
          id: "m1",
          message: {
            id: "m1",
            role: "user",
            parts: [{ type: "text", text: "Ahoj" }],
          },
        },
      ],
    },
  }),
}));

const { GET } = await import("../route");

const get = (id: string) =>
  GET(new Request(`http://localhost/api/chronicle/entries/${id}/chat`), {
    params: Promise.resolve({ id }),
  });

describe("GET /api/chronicle/entries/[id]/chat", () => {
  it("returns the stored conversation", async () => {
    const res = await get("e1");
    expect(res.status).toBe(200);
    expect((await res.json()).messages).toEqual([
      { id: "m1", role: "user", parts: [{ type: "text", text: "Ahoj" }] },
    ]);
  });

  it("does not show a chronicle of another municipality", async () => {
    expect((await get("e2")).status).toBe(404);
    expect((await get("missing")).status).toBe(404);
  });
});
