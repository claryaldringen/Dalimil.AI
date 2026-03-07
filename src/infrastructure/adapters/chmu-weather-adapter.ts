import type { SourceAdapter } from "@/domain/services/source-adapter";
import type { KnowledgeItem } from "@/domain/entities";

export class ChmuWeatherAdapter implements SourceAdapter {
  readonly id = "chmu_weather";
  readonly name = "ČHMÚ počasí";
  readonly description =
    "Měsíční shrnutí počasí z dat Českého hydrometeorologického ústavu";
  readonly supportsScheduled = true;
  readonly supportsOnDemand = true;
  readonly requiresConfig = true;

  async fetch(
    _municipalityId: string,
    _config: Record<string, unknown>,
    _since?: Date,
  ): Promise<Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">[]> {
    // Weather fetching is orchestrated by fetch-weather use case.
    return [];
  }

  async validate(config: Record<string, unknown>): Promise<boolean> {
    return typeof config.stationId === "string" && config.stationId.length > 0;
  }
}
