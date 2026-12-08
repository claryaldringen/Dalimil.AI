import { describe, it, expect } from "vitest";
import { NotFoundError } from "@/domain/errors";
import type { ChronicleEntry } from "@/domain/entities";
import { requireChronicleAccess, requireMember } from "../require-member";

const members = (pairs: [string, string][]) => ({
  isMember: async (userId: string, municipalityId: string) =>
    pairs.some(([u, m]) => u === userId && m === municipalityId),
});

const entries: Record<string, Partial<ChronicleEntry>> = {
  e1: { id: "e1", municipalityId: "m1" },
  e2: { id: "e2", municipalityId: "m2" },
};
const chronicleEntryRepository = {
  findById: async (id: string) =>
    (entries[id] as ChronicleEntry | undefined) ?? null,
};

describe("requireMember", () => {
  it("lets a member through", async () => {
    await expect(
      requireMember(
        { municipalityMemberRepository: members([["u1", "m1"]]) },
        "u1",
        "m1",
      ),
    ).resolves.toBeUndefined();
  });

  it("refuses a non-member with not found", async () => {
    await expect(
      requireMember(
        { municipalityMemberRepository: members([["u1", "m1"]]) },
        "u1",
        "m2",
      ),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("requireChronicleAccess", () => {
  const deps = {
    chronicleEntryRepository,
    municipalityMemberRepository: members([["u1", "m1"]]),
  };

  it("returns the chronicle of a member's municipality", async () => {
    const entry = await requireChronicleAccess(deps, "u1", "e1");
    expect(entry.id).toBe("e1");
  });

  it("refuses a chronicle of another municipality", async () => {
    await expect(
      requireChronicleAccess(deps, "u1", "e2"),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("refuses a chronicle that does not exist", async () => {
    await expect(
      requireChronicleAccess(deps, "u1", "missing"),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});
