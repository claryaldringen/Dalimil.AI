import type { CrawlJob } from "../entities";

export interface CrawlJobRepository {
  findById(id: string): Promise<CrawlJob | null>;
  findLatestByMunicipality(municipalityId: string): Promise<CrawlJob | null>;
  findRunningByMunicipality(municipalityId: string): Promise<CrawlJob | null>;
  create(
    data: Omit<CrawlJob, "id" | "createdAt" | "updatedAt">,
  ): Promise<CrawlJob>;
  update(id: string, data: Partial<CrawlJob>): Promise<CrawlJob>;
}
