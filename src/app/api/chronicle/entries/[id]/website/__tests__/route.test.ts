import { describe, it, expect, vi } from "vitest";

let memberOf = ["m1"];
let latest: { id: string; status: string; pagesCrawled: number } | null = {
  id: "j1",
  status: "running",
  pagesCrawled: 12,
};
vi.mock("@/infrastructure/auth/auth", () => ({
  auth: async () => ({ user: { id: "u1" } }),
}));
vi.mock("@/container", () => ({
  getContainer: () => ({
    chronicleEntryRepository: {
      findById: async () => ({ id: "e1", municipalityId: "m1" }),
    },
    municipalityMemberRepository: {
      isMember: async (_u: string, m: string) => memberOf.includes(m),
    },
    crawlJobRepository: { findLatestByMunicipality: async () => latest },
  }),
}));

const { GET } = await import("../route");

const get = () =>
  GET(new Request("http://localhost/api/chronicle/entries/e1/website"), {
    params: Promise.resolve({ id: "e1" }),
  });

describe("GET /api/chronicle/entries/[id]/website", () => {
  it("tells how far the website reading is", async () => {
    memberOf = ["m1"];
    latest = { id: "j1", status: "completed", pagesCrawled: 40 };
    const res = await get();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "completed", pages: 40 });
  });

  it("says none when the website was never read", async () => {
    memberOf = ["m1"];
    latest = null;
    expect(await (await get()).json()).toEqual({ status: "none", pages: 0 });
  });

  it("is not found for a chronicle of another municipality", async () => {
    memberOf = [];
    expect((await get()).status).toBe(404);
  });
});
