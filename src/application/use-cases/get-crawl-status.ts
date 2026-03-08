import type { CrawlJob } from "@/domain/entities";
import type { CrawlJobRepository } from "@/domain/repositories/crawl-job-repository";

interface GetCrawlStatusDeps {
  crawlJobRepository: CrawlJobRepository;
}

export async function getCrawlStatus(
  deps: GetCrawlStatusDeps,
  municipalityId: string,
): Promise<CrawlJob | null> {
  return deps.crawlJobRepository.findLatestByMunicipality(municipalityId);
}
