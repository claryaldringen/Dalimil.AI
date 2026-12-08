import type {
  MunicipalityMemberRepository,
  MunicipalityRepository,
} from "@/domain/repositories";

/** A municipality in the sidebar. */
export interface MunicipalityListItem {
  id: string;
  name: string;
  district: string | null;
}

/** The user's municipalities, by name in Czech order. */
export async function listMunicipalities(
  deps: {
    municipalityMemberRepository: Pick<
      MunicipalityMemberRepository,
      "findMunicipalityIds"
    >;
    municipalityRepository: Pick<MunicipalityRepository, "findByIds">;
  },
  userId: string,
): Promise<MunicipalityListItem[]> {
  const ids =
    await deps.municipalityMemberRepository.findMunicipalityIds(userId);
  const municipalities = await deps.municipalityRepository.findByIds(ids);
  return municipalities
    .map((m) => ({ id: m.id, name: m.name, district: m.district }))
    .sort((a, b) => a.name.localeCompare(b.name, "cs"));
}
