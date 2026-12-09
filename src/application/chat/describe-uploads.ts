import type { UploadRepository } from "@/domain/repositories";
import { OLDER_CHRONICLE_DOCUMENT_TYPE } from "@/domain/entities";

/**
 * Builds the short notes the model gets instead of attached files:
 * `Attachment "<fileName>" (upload <id>): <state>`. Uploads of another
 * municipality (or any upload when the user has none yet) are not available.
 */
export function createUploadDescriber(
  deps: { uploadRepository: Pick<UploadRepository, "findById"> },
  municipalityId: string | null,
): (uploadIds: string[]) => Promise<Map<string, string>> {
  return async (uploadIds) => {
    const notes = new Map<string, string>();
    for (const id of new Set(uploadIds)) {
      const upload = await deps.uploadRepository.findById(id);
      if (!upload) {
        notes.set(id, `Attachment (upload ${id}): not available`);
        continue;
      }
      const prefix = `Attachment "${upload.fileName}" (upload ${id})`;
      if (municipalityId === null || upload.municipalityId !== municipalityId) {
        notes.set(id, `${prefix}: not available`);
      } else if (upload.status === "processing") {
        notes.set(id, `${prefix}: still being processed`);
      } else if (upload.status === "failed") {
        notes.set(
          id,
          `${prefix}: could not be read (${upload.errorMessage ?? "unknown error"})`,
        );
      } else if (upload.documentType === OLDER_CHRONICLE_DOCUMENT_TYPE) {
        notes.set(
          id,
          upload.itemsCreated > 0
            ? `${prefix}: the chronicle the template was taken from; its content is among the materials (${upload.itemsCreated} items)`
            : `${prefix}: the chronicle the template was taken from; its content is not among the materials`,
        );
      } else {
        const type = upload.documentType
          ? `, document type: ${upload.documentType}`
          : "";
        notes.set(
          id,
          `${prefix}: processed, ${upload.itemsCreated} knowledge items created${type}`,
        );
      }
    }
    return notes;
  };
}
