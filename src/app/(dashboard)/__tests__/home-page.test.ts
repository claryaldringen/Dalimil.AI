import { describe, it, expect, vi, beforeEach } from "vitest";

const redirect = vi.fn((url: string) => {
  throw new Error(`REDIRECT ${url}`);
});
vi.mock("next/navigation", () => ({ redirect }));

let memberOf: string[] = [];
const entries = [
  { id: "old", municipalityId: "m1", updatedAt: new Date("2026-11-01") },
  { id: "newest", municipalityId: "m2", updatedAt: new Date("2026-12-07") },
  { id: "middle", municipalityId: "m1", updatedAt: new Date("2026-12-01") },
].map((e) => ({
  ...e,
  title: e.id,
  year: 2025,
  period: null,
  status: "draft",
  generatingStatus: null,
}));
vi.mock("@/container", () => ({
  getContainer: () => ({
    municipalityMemberRepository: {
      findMunicipalityIds: async () => memberOf,
    },
    municipalityRepository: {
      findById: async () => null,
      findByIds: async (ids: string[]) => ids.map((id) => ({ id, name: id })),
    },
    chronicleEntryRepository: {
      findByMunicipality: async (id: string) =>
        entries.filter((e) => e.municipalityId === id),
    },
    setupMessageRepository: { findByUser: async () => [] },
  }),
}));
vi.mock("../current-user", () => ({
  EXPIRED_LOGIN: "/login?expired=1",
  getCurrentUser: async () => ({ id: "u1" }),
  getSetupOpen: async () => memberOf.length === 0,
}));
const SetupWorkspace = () => null;
vi.mock("@/components/workspace/setup-workspace", () => ({ SetupWorkspace }));
vi.mock("@/components/workspace/welcome-empty-state", () => ({
  WelcomeEmptyState: () => null,
}));

const { default: HomePage } = await import("../page");

describe("home page", () => {
  beforeEach(() => {
    redirect.mockClear();
  });

  it("sends a user without municipality to the setup", async () => {
    memberOf = [];
    const page = await HomePage();
    expect(redirect).not.toHaveBeenCalled();
    expect(page.type).toBe(SetupWorkspace);
  });

  it("opens the most recently changed chronicle of any municipality", async () => {
    memberOf = ["m1", "m2"];
    await expect(HomePage()).rejects.toThrow("REDIRECT /chronicle/newest");
    expect(redirect).toHaveBeenCalledWith("/chronicle/newest");
  });
});
