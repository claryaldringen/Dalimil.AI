import { describe, it, expect, vi } from "vitest";
import type { Upload } from "@/domain/entities";
import { NotFoundError, ValidationError } from "@/domain/errors";
import { deleteUpload } from "../delete-upload";

function deps(upload: Partial<Upload> | null) {
  return {
    uploadRepository: {
      findById: vi.fn(async () =>
        upload
          ? ({
              id: "up1",
              municipalityId: "m1",
              status: "completed",
              storagePath: "m1/zapis.pdf",
              createdAt: new Date(),
              ...upload,
            } as Upload)
          : null,
      ),
      delete: vi.fn(async () => {}),
    },
    knowledgeItemRepository: { deleteBySource: vi.fn(async () => {}) },
    fileStorageService: { delete: vi.fn(async () => {}) },
  };
}

describe("deleteUpload", () => {
  it("deletes the file's materials, the upload and the stored file", async () => {
    const d = deps({});
    await deleteUpload(d, "m1", "up1");
    expect(d.knowledgeItemRepository.deleteBySource).toHaveBeenCalledWith(
      "m1",
      "upload",
      "up1",
    );
    expect(d.uploadRepository.delete).toHaveBeenCalledWith("up1");
    expect(d.fileStorageService.delete).toHaveBeenCalledWith("m1/zapis.pdf");
  });

  it("does not see an upload of another municipality", async () => {
    const d = deps({ municipalityId: "m2" });
    await expect(deleteUpload(d, "m1", "up1")).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(d.uploadRepository.delete).not.toHaveBeenCalled();
  });

  it("waits with a file that is still being read", async () => {
    const d = deps({ status: "processing" });
    await expect(deleteUpload(d, "m1", "up1")).rejects.toBeInstanceOf(
      ValidationError,
    );
    expect(d.knowledgeItemRepository.deleteBySource).not.toHaveBeenCalled();
  });

  it("deletes a file stuck in processing for long", async () => {
    const d = deps({
      status: "processing",
      createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
    });
    await deleteUpload(d, "m1", "up1");
    expect(d.uploadRepository.delete).toHaveBeenCalledWith("up1");
  });
});
