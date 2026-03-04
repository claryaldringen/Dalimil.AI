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
  municipalityId: string,
  input: CompleteOnboardingInput,
) {
  // Update municipality with ARES data and website
  await deps.municipalityRepository.update(municipalityId, {
    name: input.municipality.name,
    ico: input.municipality.ico,
    region: input.municipality.region,
    district: input.municipality.district,
    websiteUrl: input.websiteUrl,
  });

  // Create knowledge items from selected news
  for (const newsItem of input.selectedNews) {
    await deps.knowledgeItemRepository.create({
      municipalityId,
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
}
