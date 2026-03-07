import type { SourceAdapter } from "@/domain/services/source-adapter";
import type { KnowledgeItem } from "@/domain/entities";

export class ChmuHydroAdapter implements SourceAdapter {
  readonly id = "chmu_hydro";
  readonly name = "ČHMÚ vodní stavy";
  readonly description =
    "Měsíční shrnutí vodních stavů z dat Českého hydrometeorologického ústavu";
  readonly supportsScheduled = true;
  readonly supportsOnDemand = true;
  readonly requiresConfig = true;

  async fetch(
    _municipalityId: string,
    _config: Record<string, unknown>,
    _since?: Date,
  ): Promise<Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">[]> {
    // Hydro fetching is orchestrated by fetch-hydro use case.
    return [];
  }

  async validate(config: Record<string, unknown>): Promise<boolean> {
    const stations = config.stations;
    return Array.isArray(stations) && stations.length > 0;
  }
}
