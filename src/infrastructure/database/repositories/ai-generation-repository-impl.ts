import { eq } from "drizzle-orm";
import type { AiGeneration } from "@/domain/entities";
import type { AiGenerationRepository } from "@/domain/repositories";
import type { Database } from "../client";
import { aiGenerations } from "../schema";

export class AiGenerationRepositoryImpl implements AiGenerationRepository {
  constructor(private db: Database) {}

  async create(
    data: Omit<AiGeneration, "id" | "createdAt">,
  ): Promise<AiGeneration> {
    const [generation] = await this.db
      .insert(aiGenerations)
      .values(data)
      .returning();
    return generation;
  }

  async findByEntry(chronicleEntryId: string): Promise<AiGeneration[]> {
    return this.db
      .select()
      .from(aiGenerations)
      .where(eq(aiGenerations.chronicleEntryId, chronicleEntryId));
  }

  async findByMunicipality(municipalityId: string): Promise<AiGeneration[]> {
    return this.db
      .select()
      .from(aiGenerations)
      .where(eq(aiGenerations.municipalityId, municipalityId));
  }
}
