import type { SourceAdapter } from "@/domain/services/source-adapter";
import type { KnowledgeItem } from "@/domain/entities";

export class RssNewsAdapter implements SourceAdapter {
  readonly id = "rss_news";
  readonly name = "RSS zpravodajství";
  readonly description =
    "Automatický sběr zpráv z RSS feedů pro sekce svět, republika, kraj";
  readonly supportsScheduled = true;
  readonly supportsOnDemand = true;
  readonly requiresConfig = false;

  async fetch(
    _municipalityId: string,
    _config: Record<string, unknown>,
    _since?: Date,
  ): Promise<Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">[]> {
    // RSS news fetching is orchestrated by fetch-news use case
    // which manages feed resolution, AI filtering, and dedup.
    // This adapter is used for metadata/registration only.
    return [];
  }

  async validate(_config: Record<string, unknown>): Promise<boolean> {
    return true;
  }
}
