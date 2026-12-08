import type {
  KnowledgeItemRepository,
  UploadRepository,
} from "@/domain/repositories";
import type { FileStorageService } from "@/domain/services";
import { NotFoundError, ValidationError } from "@/domain/errors";

/** After this long, a file still "processing" is taken as stuck. */
const STUCK_AFTER_MS = 30 * 60 * 1000;

/**
 * Deletes an uploaded file with the materials read from it. A file being
 * read waits: its materials would arrive after the deletion.
 */
export async function deleteUpload(
  deps: {
    uploadRepository: Pick<UploadRepository, "findById" | "delete">;
    knowledgeItemRepository: Pick<KnowledgeItemRepository, "deleteBySource">;
    fileStorageService: Pick<FileStorageService, "delete">;
  },
  municipalityId: string,
  uploadId: string,
): Promise<void> {
  const upload = await deps.uploadRepository.findById(uploadId);
  if (!upload || upload.municipalityId !== municipalityId) {
    throw new NotFoundError("Upload", uploadId);
  }
  if (
    upload.status === "processing" &&
    Date.now() - upload.createdAt.getTime() < STUCK_AFTER_MS
  ) {
    throw new ValidationError(
      "Soubor se ještě čte. Smazat ho půjde, až bude hotový.",
    );
  }
  await deps.knowledgeItemRepository.deleteBySource(
    municipalityId,
    "upload",
    uploadId,
  );
  await deps.uploadRepository.delete(uploadId);
  try {
    await deps.fileStorageService.delete(upload.storagePath);
  } catch (e) {
    console.error("[deleteUpload] could not delete the stored file", e);
  }
}
