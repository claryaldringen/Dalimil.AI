import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import { resolveSections } from "@/infrastructure/ai/prompts/chronicle-draft";

interface ResolveSectionsDeps {
  municipalityRepository: MunicipalityRepository;
}

export async function resolveChronicleSections(
  deps: ResolveSectionsDeps,
  municipalityId: string,
) {
  const municipality =
    await deps.municipalityRepository.findById(municipalityId);
  return resolveSections(municipality?.chronicleStyleText ?? undefined);
}
