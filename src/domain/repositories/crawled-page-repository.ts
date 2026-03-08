import type { CrawledPage } from "../entities";

export interface CrawledPageRepository {
  findById(id: string): Promise<CrawledPage | null>;
  findLatestByUrl(
    municipalityId: string,
    url: string,
  ): Promise<CrawledPage | null>;
  findByCrawlJob(crawlJobId: string): Promise<CrawledPage[]>;
  create(
    data: Omit<CrawledPage, "id" | "createdAt" | "crawledAt">,
  ): Promise<CrawledPage>;
}
