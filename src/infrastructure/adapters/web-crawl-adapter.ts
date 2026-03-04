import type { SourceAdapter } from "@/domain/services/source-adapter";
import type { KnowledgeItem } from "@/domain/entities";

export class WebCrawlAdapter implements SourceAdapter {
  readonly id = "web_crawl";
  readonly name = "Webový crawler";
  readonly description = "Automatický sběr dat z webu obce";
  readonly supportsScheduled = true;
  readonly supportsOnDemand = true;
  readonly requiresConfig = false;

  async fetch(
    _municipalityId: string,
    _config: Record<string, unknown>,
    _since?: Date,
  ): Promise<Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">[]> {
    // Web crawl is orchestrated by execute-crawl use case
    // which manages CrawlJob lifecycle, BFS, rate limiting.
    // This adapter is used for metadata/registration only.
    // Actual crawl execution happens via startCrawl + executeCrawl.
    return [];
  }

  async validate(_config: Record<string, unknown>): Promise<boolean> {
    return true;
  }
}
