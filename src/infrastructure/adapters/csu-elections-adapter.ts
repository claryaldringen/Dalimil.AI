import type { SourceAdapter } from "@/domain/services/source-adapter";
import type { KnowledgeItem } from "@/domain/entities";

export class CsuElectionsAdapter implements SourceAdapter {
  readonly id = "csu_elections";
  readonly name = "ČSÚ volby";
  readonly description =
    "Volební výsledky z otevřených dat Českého statistického úřadu (volby.cz)";
  readonly supportsScheduled = false;
  readonly supportsOnDemand = true;
  readonly requiresConfig = true;

  async fetch(
    _municipalityId: string,
    _config: Record<string, unknown>,
    _since?: Date,
  ): Promise<Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">[]> {
    // Election fetching is orchestrated by fetch-election-results use case.
    return [];
  }

  async validate(config: Record<string, unknown>): Promise<boolean> {
    return (
      typeof config.cisObce === "string" &&
      /^\d{6}$/.test(config.cisObce) &&
      typeof config.nutsOkres === "string" &&
      /^CZ\d{4}$/.test(config.nutsOkres)
    );
  }
}
