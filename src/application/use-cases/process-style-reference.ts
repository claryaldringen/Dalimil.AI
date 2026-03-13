import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import type { StyleProfileService } from "@/domain/services/style-profile-service";

interface ProcessStyleReferenceDeps {
  municipalityRepository: MunicipalityRepository;
  styleProfileService: StyleProfileService;
}

export async function processStyleReference(
  deps: ProcessStyleReferenceDeps,
  municipalityId: string,
  rawText: string,
  modelId: string,
  html?: string | null,
  pdfBuffer?: Buffer | null,
): Promise<void> {
  try {
    const styleProfile = await deps.styleProfileService.extractStyleProfile(
      modelId,
      rawText,
      async (progress) => {
        await deps.municipalityRepository.update(municipalityId, {
          styleProcessingStep: progress.step,
          styleProcessingDetail: progress.detail,
        });
      },
      html,
      pdfBuffer,
    );

    await deps.municipalityRepository.update(municipalityId, {
      chronicleStyleText: styleProfile,
      styleProcessingStep: null,
      styleProcessingDetail: null,
    });
  } catch (error) {
    await deps.municipalityRepository.update(municipalityId, {
      styleProcessingStep: "error",
      styleProcessingDetail:
        error instanceof Error ? error.message : "Neočekávaná chyba",
    });
  }
}
