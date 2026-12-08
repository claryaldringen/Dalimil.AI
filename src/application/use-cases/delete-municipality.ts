import type {
  ChronicleEntryRepository,
  KnowledgeItemRepository,
  MunicipalityRepository,
  UploadRepository,
} from "@/domain/repositories";
import type { FileStorageService } from "@/domain/services";

/**
 * Deletes a municipality with all its chronicles, materials, uploads,
 * crawls and invitations (one transaction), then its stored files.
 */
export async function deleteMunicipality(
  deps: {
    municipalityRepository: Pick<MunicipalityRepository, "delete">;
    uploadRepository: Pick<UploadRepository, "findByMunicipality">;
    fileStorageService: Pick<FileStorageService, "delete">;
  },
  municipalityId: string,
): Promise<void> {
  const files = await deps.uploadRepository.findByMunicipality(municipalityId);
  await deps.municipalityRepository.delete(municipalityId);
  // The rows are gone; a file that cannot be removed only takes space.
  for (const file of files) {
    try {
      await deps.fileStorageService.delete(file.storagePath);
    } catch (e) {
      console.error("[deleteMunicipality] could not delete a file", e);
    }
  }
}

/** What deleting the municipality takes with it, said before confirming. */
export async function deletionSummary(
  deps: {
    chronicleEntryRepository: Pick<
      ChronicleEntryRepository,
      "findByMunicipality"
    >;
    knowledgeItemRepository: Pick<
      KnowledgeItemRepository,
      "countByMunicipality"
    >;
  },
  municipalityId: string,
): Promise<{ chronicles: number; materials: number }> {
  const [entries, materials] = await Promise.all([
    deps.chronicleEntryRepository.findByMunicipality(municipalityId),
    deps.knowledgeItemRepository.countByMunicipality(municipalityId),
  ]);
  return { chronicles: entries.length, materials };
}
