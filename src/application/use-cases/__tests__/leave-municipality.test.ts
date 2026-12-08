import { describe, it, expect, vi } from "vitest";
import { NotFoundError } from "@/domain/errors";
import type { ChronicleEntry, Upload } from "@/domain/entities";
import { leaveMunicipality } from "../leave-municipality";
import { deletionSummary } from "../delete-municipality";

function deps(opts: { memberOf?: string[]; members?: number } = {}) {
  const memberOf = opts.memberOf ?? ["m1"];
  return {
    municipalityMemberRepository: {
      isMember: vi.fn(async (_u: string, id: string) => memberOf.includes(id)),
      remove: vi.fn(async () => {}),
      countMembers: vi.fn(async () => opts.members ?? 1),
    },
    municipalityRepository: { delete: vi.fn(async () => {}) },
    uploadRepository: {
      findByMunicipality: vi.fn(
        async () =>
          [
            { id: "up1", storagePath: "m1/a.pdf" },
            { id: "up2", storagePath: "m1/b.jpg" },
          ] as Upload[],
      ),
    },
    fileStorageService: { delete: vi.fn(async () => {}) },
    chronicleEntryRepository: {
      findByMunicipality: vi.fn(
        async () => [{ id: "e1" }, { id: "e2" }] as ChronicleEntry[],
      ),
    },
    knowledgeItemRepository: { countByMunicipality: vi.fn(async () => 340) },
  };
}

describe("leaveMunicipality", () => {
  it("leaving keeps the municipality while others are members", async () => {
    const d = deps({ members: 3 });
    expect(await leaveMunicipality(d, "u1", "m1")).toEqual({ deleted: false });
    expect(d.municipalityMemberRepository.remove).toHaveBeenCalledWith(
      "u1",
      "m1",
    );
    expect(d.municipalityRepository.delete).not.toHaveBeenCalled();
  });

  it("leaving as the last member deletes the municipality with its chronicles and materials", async () => {
    const d = deps({ members: 1 });
    expect(await leaveMunicipality(d, "u1", "m1")).toEqual({ deleted: true });
    // The membership goes with the municipality, in the same transaction:
    // a failed deletion leaves the user a member of an intact municipality.
    expect(d.municipalityRepository.delete).toHaveBeenCalledWith("m1");
    expect(d.municipalityMemberRepository.remove).not.toHaveBeenCalled();
    // The stored files go too, once the rows are gone.
    expect(d.fileStorageService.delete).toHaveBeenCalledWith("m1/a.pdf");
    expect(d.fileStorageService.delete).toHaveBeenCalledWith("m1/b.jpg");
    expect(
      d.municipalityRepository.delete.mock.invocationCallOrder[0],
    ).toBeLessThan(d.fileStorageService.delete.mock.invocationCallOrder[0]);
  });

  it("refuses a municipality the user is not a member of", async () => {
    const d = deps({ memberOf: [] });
    await expect(leaveMunicipality(d, "u1", "m1")).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(d.municipalityMemberRepository.remove).not.toHaveBeenCalled();
  });
});

describe("deletionSummary", () => {
  it("counts the chronicles and materials that would go", async () => {
    expect(await deletionSummary(deps(), "m1")).toEqual({
      chronicles: 2,
      materials: 340,
    });
  });
});
