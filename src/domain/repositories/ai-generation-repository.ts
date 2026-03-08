import type { AiGeneration } from "../entities";

export interface AiGenerationRepository {
  create(
    generation: Omit<AiGeneration, "id" | "createdAt">,
  ): Promise<AiGeneration>;
  findByEntry(chronicleEntryId: string): Promise<AiGeneration[]>;
  findByMunicipality(municipalityId: string): Promise<AiGeneration[]>;
}
