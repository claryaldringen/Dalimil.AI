import { isStaleCrawl } from "./stale-crawl";
import type { Container } from "@/container";
import { startCrawl } from "./start-crawl";
import { executeCrawl } from "./execute-crawl";
import { discoverMunicipalityContext } from "./discover-municipality-context";
import { withUsageScope } from "@/lib/usage-scope";

/**
 * Crawls the municipality's website in the background, unless it has none or
 * a crawl is already running. Failures are logged and never reach the user.
 */
export async function startWebsiteCrawl(
  container: Container,
  municipalityId: string,
  userId: string,
  schedule: (task: () => Promise<void>) => void,
): Promise<void> {
  try {
    const municipality =
      await container.municipalityRepository.findById(municipalityId);
    if (!municipality?.websiteUrl) return;
    const running =
      await container.crawlJobRepository.findRunningByMunicipality(
        municipalityId,
      );
    if (running && !isStaleCrawl(running)) return;
    const job = await startCrawl(
      {
        municipalityRepository: container.municipalityRepository,
        crawlJobRepository: container.crawlJobRepository,
      },
      municipalityId,
      userId,
      "onboarding",
      { maxDepth: 3, maxPages: 200 },
    );
    // For this municipality, also when the scope it was started in has
    // another (a setup chat whose draft just settled on it).
    schedule(() =>
      withUsageScope({ municipalityId }, async () => {
        try {
          await executeCrawl(
            {
              crawlJobRepository: container.crawlJobRepository,
              crawledPageRepository: container.crawledPageRepository,
              municipalityRepository: container.municipalityRepository,
              knowledgeItemRepository: container.knowledgeItemRepository,
              userRepository: container.userRepository,
              crawlerService: container.crawlerService,
              contentExtractorService: container.contentExtractorService,
              categorizerService: container.categorizerService,
              councilExtractorService: container.councilExtractorService,
            },
            job.id,
          );
        } catch (e) {
          console.error("[setup] website crawl failed", e);
        }
      }),
    );
  } catch (e) {
    console.error("[setup] could not start the website crawl", e);
  }
}

/**
 * Starts what a new municipality needs in the background: a crawl of its
 * website (when it has one) and context discovery (Wikipedia, weather
 * station). Failures are logged and never reach the user.
 */
export async function startMunicipalityBackgroundWork(
  container: Container,
  municipalityId: string,
  userId: string,
  schedule: (task: () => Promise<void>) => void,
): Promise<void> {
  const municipality =
    await container.municipalityRepository.findById(municipalityId);

  if (municipality?.websiteUrl) {
    await startWebsiteCrawl(container, municipalityId, userId, schedule);
  }

  schedule(() =>
    withUsageScope({ municipalityId }, async () => {
      try {
        await discoverMunicipalityContext(
          {
            municipalityRepository: container.municipalityRepository,
            municipalitySourceRepository:
              container.municipalitySourceRepository,
            contextDiscoveryService: container.contextDiscoveryService,
            chmuService: container.chmuService,
          },
          municipalityId,
        );
      } catch (e) {
        console.error("[setup] context discovery failed", e);
      }
    }),
  );
}
