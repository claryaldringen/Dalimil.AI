import type {
  MunicipalityMemberRepository,
  MunicipalityRepository,
  UserRepository,
} from "@/domain/repositories";

export interface MunicipalityData {
  ico: string;
  name: string;
  region: string | null;
  district: string | null;
  address: string | null;
}

/**
 * Gives the user a municipality confirmed in the conversation. One of their
 * own with the same IČO is reused; otherwise a new one is created and they
 * become its member. Another user's municipality is never joined (that takes
 * an invitation) and an existing row is never changed.
 */
export async function addMunicipalityForUser(
  deps: {
    municipalityRepository: Pick<
      MunicipalityRepository,
      "findByIds" | "create"
    >;
    municipalityMemberRepository: Pick<
      MunicipalityMemberRepository,
      "findMunicipalityIds" | "add"
    >;
    userRepository: Pick<UserRepository, "update">;
  },
  userId: string,
  data: MunicipalityData,
): Promise<{ municipalityId: string; created: boolean }> {
  const ids =
    await deps.municipalityMemberRepository.findMunicipalityIds(userId);
  const mine = await deps.municipalityRepository.findByIds(ids);
  const existing = mine.find((m) => m.ico === data.ico);

  let municipalityId: string;
  if (existing) {
    municipalityId = existing.id;
  } else {
    const municipality = await deps.municipalityRepository.create({
      name: data.name,
      ico: data.ico,
      cisObce: null,
      nutsOkres: null,
      region: data.region,
      district: data.district,
      websiteUrl: null,
      aiModelId: null,
      aiConfig: null,
      chronicleStyleText: null,
      styleProcessingStep: null,
      styleProcessingDetail: null,
      context: null,
      contextDiscoveryStep: null,
      contextDiscoveryDetail: null,
      munipolisSlug: null,
    });
    municipalityId = municipality.id;
    await deps.municipalityMemberRepository.add(userId, municipalityId);
  }

  await deps.userRepository.update(userId, { onboardingCompleted: true });
  return { municipalityId, created: !existing };
}
