import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import type { UserRepository } from "@/domain/repositories/user-repository";
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type { CompleteOnboardingInput } from "../validators/onboarding";

interface CompleteOnboardingDeps {
  municipalityRepository: MunicipalityRepository;
  userRepository: UserRepository;
  knowledgeItemRepository: KnowledgeItemRepository;
}

export async function completeOnboarding(
  deps: CompleteOnboardingDeps,
  userId: string,
  municipalityId: string | null,
  input: CompleteOnboardingInput,
): Promise<string> {
  let resolvedMunicipalityId = municipalityId;

  if (!resolvedMunicipalityId) {
    // OAuth user without a municipality — create one from onboarding data
    const municipality = await deps.municipalityRepository.create({
      name: input.municipality.name,
      ico: input.municipality.ico,
      cisObce: null,
      nutsOkres: null,
      region: input.municipality.region ?? null,
      district: input.municipality.district ?? null,
      websiteUrl: input.websiteUrl,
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

    resolvedMunicipalityId = municipality.id;

    // Assign the municipality to the user
    await deps.userRepository.update(userId, {
      municipalityId: resolvedMunicipalityId,
    });
  } else {
    // Existing municipality — update with ARES data and website
    await deps.municipalityRepository.update(resolvedMunicipalityId, {
      name: input.municipality.name,
      ico: input.municipality.ico,
      region: input.municipality.region,
      district: input.municipality.district,
      websiteUrl: input.websiteUrl,
    });
  }

  // Create knowledge items from selected news
  for (const newsItem of input.selectedNews) {
    await deps.knowledgeItemRepository.create({
      municipalityId: resolvedMunicipalityId,
      title: newsItem.title,
      content: newsItem.description,
      type: "event",
      category: "import",
      sourceType: "manual",
      sourceId: null,
      sourceUrl: null,
      contentHash: null,
      date: newsItem.date ?? new Date(),
      dateEnd: null,
      confidence: 1.0,
      verified: false,
      relevance: 0.5,
      tags: [],
      metadata: {},
      createdBy: userId,
    });
  }

  // Mark onboarding as completed
  await deps.userRepository.update(userId, {
    onboardingCompleted: true,
  });

  return resolvedMunicipalityId;
}
