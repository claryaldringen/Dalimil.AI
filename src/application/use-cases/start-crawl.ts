import { isStaleCrawl } from "./stale-crawl";
import type { CrawlJob } from "@/domain/entities";
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import type { CrawlJobRepository } from "@/domain/repositories/crawl-job-repository";
import type { StartCrawlInput } from "../validators/crawl";

interface StartCrawlDeps {
  municipalityRepository: MunicipalityRepository;
  crawlJobRepository: CrawlJobRepository;
}

export async function startCrawl(
  deps: StartCrawlDeps,
  municipalityId: string,
  userId: string | null,
  trigger: CrawlJob["trigger"],
  input: StartCrawlInput,
): Promise<CrawlJob> {
  const municipality =
    await deps.municipalityRepository.findById(municipalityId);
  if (!municipality?.websiteUrl) {
    throw new Error("Municipality has no website URL configured");
  }

  const running =
    await deps.crawlJobRepository.findRunningByMunicipality(municipalityId);
  if (running && !isStaleCrawl(running)) {
    throw new Error("A crawl is already running for this municipality");
  }
  if (running) {
    // It stopped without finishing; it must not block reading the website.
    await deps.crawlJobRepository.update(running.id, {
      status: "failed",
      errorMessage: "Čtení webu se přerušilo.",
      completedAt: new Date(),
    });
  }

  return deps.crawlJobRepository.create({
    municipalityId,
    status: "pending",
    trigger,
    maxDepth: input.maxDepth,
    maxPages: input.maxPages,
    pagesDiscovered: 0,
    pagesCrawled: 0,
    itemsExtracted: 0,
    initiatedBy: userId,
    errorMessage: null,
    startedAt: null,
    completedAt: null,
  });
}
