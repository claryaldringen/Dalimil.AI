import type { Upload } from "@/domain/entities";
import type {
  ChronicleEntryRepository,
  KnowledgeItemRepository,
} from "@/domain/repositories";
import type { FileStorageService } from "@/domain/services";
import { MATERIAL_ORIGINS } from "../chronicle/materials";

/**
 * Removes the stored files of a deleted municipality's uploads. The rows are
 * gone already; a file that cannot be removed only takes space.
 */
export async function removeStoredFiles(
  deps: { fileStorageService: Pick<FileStorageService, "delete"> },
  files: Pick<Upload, "storagePath">[],
): Promise<void> {
  for (const file of files) {
    try {
      await deps.fileStorageService.delete(file.storagePath);
    } catch (e) {
      console.error("[removeStoredFiles] could not delete a file", e);
    }
  }
}

/**
 * What deleting the municipality takes with it, said before confirming: the
 * chronicles and what the user gave (the website's extracts go too, unsaid).
 */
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
    deps.knowledgeItemRepository.countByMunicipality(
      municipalityId,
      MATERIAL_ORIGINS,
    ),
  ]);
  return { chronicles: entries.length, materials };
}
