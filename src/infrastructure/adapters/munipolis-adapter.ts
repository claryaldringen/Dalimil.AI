import type { SourceAdapter } from "@/domain/services/source-adapter";
import type { KnowledgeItem } from "@/domain/entities";

export class MunipolisAdapter implements SourceAdapter {
  readonly id = "munipolis";
  readonly name = "Munipolis";
  readonly description =
    "Oznámení obce z platformy Munipolis (uzavírky, akce, úřední sdělení)";
  readonly supportsScheduled = true;
  readonly supportsOnDemand = true;
  readonly requiresConfig = true;

  async fetch(
    _municipalityId: string,
    _config: Record<string, unknown>,
    _since?: Date,
  ): Promise<Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">[]> {
    // Munipolis fetching is orchestrated by fetch-munipolis use case
    // which manages feed resolution and dedup.
    // This adapter is used for metadata/registration only.
    return [];
  }

  async validate(config: Record<string, unknown>): Promise<boolean> {
    return typeof config.slug === "string" && config.slug.length > 0;
  }
}
