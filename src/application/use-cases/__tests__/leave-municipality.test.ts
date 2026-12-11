import { describe, it, expect, vi } from "vitest";
import { LastMemberError, NotFoundError } from "@/domain/errors";
import type { LeaveOutcome } from "@/domain/repositories";
import type { ChronicleEntry, Upload } from "@/domain/entities";
import { leaveMunicipality } from "../leave-municipality";
import { deletionSummary } from "../delete-municipality";
import { MATERIAL_ORIGINS } from "@/application/chronicle/materials";

function deps(opts: { memberOf?: string[]; outcome?: LeaveOutcome } = {}) {
  const memberOf = opts.memberOf ?? ["m1"];
  return {
    municipalityMemberRepository: {
      isMember: vi.fn(async (_u: string, id: string) => memberOf.includes(id)),
    },
    municipalityRepository: {
      leave: vi.fn(async (): Promise<LeaveOutcome> => opts.outcome ?? "left"),
    },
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
    const d = deps({ outcome: "left" });
    expect(
      await leaveMunicipality(d, "u1", "m1", { deleteIfLast: false }),
    ).toEqual({ deleted: false });
    expect(d.municipalityRepository.leave).toHaveBeenCalledWith("u1", "m1", {
      deleteIfLast: false,
    });
    expect(d.fileStorageService.delete).not.toHaveBeenCalled();
  });

  it("leaving as the last member deletes the municipality with its chronicles and materials", async () => {
    const d = deps({ outcome: "deleted" });
    expect(
      await leaveMunicipality(d, "u1", "m1", { deleteIfLast: true }),
    ).toEqual({ deleted: true });
    expect(d.municipalityRepository.leave).toHaveBeenCalledWith("u1", "m1", {
      deleteIfLast: true,
    });
    // The stored files go too, once the rows are gone.
    expect(d.fileStorageService.delete).toHaveBeenCalledWith("m1/a.pdf");
    expect(d.fileStorageService.delete).toHaveBeenCalledWith("m1/b.jpg");
    expect(
      d.municipalityRepository.leave.mock.invocationCallOrder[0],
    ).toBeLessThan(d.fileStorageService.delete.mock.invocationCallOrder[0]);
  });

  it("deletes nothing when the user turns out to be the last member without having agreed to the deletion", async () => {
    const d = deps({ outcome: "last-member" });
    const leaving = leaveMunicipality(d, "u1", "m1", { deleteIfLast: false });
    await expect(leaving).rejects.toBeInstanceOf(LastMemberError);
    await expect(leaving).rejects.toMatchObject({
      summary: { chronicles: 2, materials: 340 },
    });
    expect(d.fileStorageService.delete).not.toHaveBeenCalled();
  });

  it("refuses a municipality the user is not a member of", async () => {
    const d = deps({ memberOf: [] });
    await expect(
      leaveMunicipality(d, "u1", "m1", { deleteIfLast: true }),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(d.municipalityRepository.leave).not.toHaveBeenCalled();
  });
});

describe("deletionSummary", () => {
  it("counts the chronicles and materials that would go", async () => {
    expect(await deletionSummary(deps(), "m1")).toEqual({
      chronicles: 2,
      materials: 340,
    });
  });

  it("counts as materials only what the user gave, not the website's extracts", async () => {
    const d = deps();
    await deletionSummary(d, "m1");
    expect(d.knowledgeItemRepository.countByMunicipality).toHaveBeenCalledWith(
      "m1",
      MATERIAL_ORIGINS,
    );
  });
});
