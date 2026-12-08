import type { MunicipalityMemberRepository } from "@/domain/repositories";
import { requireMember } from "@/application/access/require-member";
import { deleteMunicipality } from "./delete-municipality";

/**
 * The user leaves a municipality. When nobody is left, the municipality is
 * deleted with everything under it: one tried by mistake must not stay
 * behind with its crawls running.
 */
export async function leaveMunicipality(
  deps: Parameters<typeof deleteMunicipality>[0] & {
    municipalityMemberRepository: Pick<
      MunicipalityMemberRepository,
      "isMember" | "remove" | "countMembers"
    >;
  },
  userId: string,
  municipalityId: string,
): Promise<{ deleted: boolean }> {
  await requireMember(deps, userId, municipalityId);
  const members =
    await deps.municipalityMemberRepository.countMembers(municipalityId);
  if (members > 1) {
    await deps.municipalityMemberRepository.remove(userId, municipalityId);
    return { deleted: false };
  }
  // The last member: the membership goes with the municipality in one
  // transaction, so a failed deletion leaves everything as it was.
  await deleteMunicipality(deps, municipalityId);
  return { deleted: true };
}
