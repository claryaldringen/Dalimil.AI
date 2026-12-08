import type {
  ChronicleDraftRepository,
  MunicipalityMemberRepository,
  SetupMessageRepository,
} from "@/domain/repositories";
import { requireMember } from "@/application/access/require-member";

/**
 * Starts the new-chronicle conversation over: the earlier draft conversation
 * is dropped and the municipality is settled when given (opening /new from a
 * municipality's page).
 */
export async function startNewChronicleDraft(
  deps: {
    setupMessageRepository: Pick<SetupMessageRepository, "deleteByUser">;
    chronicleDraftRepository: Pick<ChronicleDraftRepository, "setMunicipality">;
    municipalityMemberRepository: Pick<
      MunicipalityMemberRepository,
      "isMember"
    >;
  },
  userId: string,
  municipalityId: string | null,
): Promise<void> {
  if (municipalityId) await requireMember(deps, userId, municipalityId);
  await deps.setupMessageRepository.deleteByUser(userId);
  await deps.chronicleDraftRepository.setMunicipality(userId, municipalityId);
}
