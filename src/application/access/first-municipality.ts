import type { MunicipalityMemberRepository } from "@/domain/repositories";

/**
 * Transitional: the municipality the old single-municipality pages
 * (/municipality, /events, /admin) work on – the user's oldest membership.
 * Goes away with those pages.
 */
export async function firstMunicipalityId(
  deps: {
    municipalityMemberRepository: Pick<
      MunicipalityMemberRepository,
      "findMunicipalityIds"
    >;
  },
  userId: string,
): Promise<string | null> {
  const [first] =
    await deps.municipalityMemberRepository.findMunicipalityIds(userId);
  return first ?? null;
}
