import type {
  MunicipalityMemberRepository,
  MunicipalityRepository,
  UploadRepository,
} from "@/domain/repositories";
import type { FileStorageService } from "@/domain/services";
import { LastMemberError } from "@/domain/errors";
import { requireMember } from "@/application/access/require-member";
import { deletionSummary, removeStoredFiles } from "./delete-municipality";

/**
 * The user leaves a municipality. When nobody would be left, the
 * municipality is deleted with everything under it – but only when the user
 * agreed to that (deleteIfLast): the others may have left since the page
 * told them they would stay. Without it, LastMemberError says what the
 * deletion would take.
 */
export async function leaveMunicipality(
  deps: Parameters<typeof deletionSummary>[0] & {
    municipalityMemberRepository: Pick<
      MunicipalityMemberRepository,
      "isMember"
    >;
    municipalityRepository: Pick<MunicipalityRepository, "leave">;
    uploadRepository: Pick<UploadRepository, "findByMunicipality">;
    fileStorageService: Pick<FileStorageService, "delete">;
  },
  userId: string,
  municipalityId: string,
  { deleteIfLast }: { deleteIfLast: boolean },
): Promise<{ deleted: boolean }> {
  await requireMember(deps, userId, municipalityId);
  const files = deleteIfLast
    ? await deps.uploadRepository.findByMunicipality(municipalityId)
    : [];
  const outcome = await deps.municipalityRepository.leave(
    userId,
    municipalityId,
    { deleteIfLast },
  );
  if (outcome === "last-member") {
    throw new LastMemberError(await deletionSummary(deps, municipalityId));
  }
  if (outcome === "deleted") await removeStoredFiles(deps, files);
  return { deleted: outcome === "deleted" };
}
