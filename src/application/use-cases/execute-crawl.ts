import type { CrawlJobRepository } from "@/domain/repositories/crawl-job-repository";
import type { CrawledPageRepository } from "@/domain/repositories/crawled-page-repository";
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type { UserRepository } from "@/domain/repositories/user-repository";
import type { CrawlerService } from "@/domain/services/crawler-service";
import type { ContentExtractorService } from "@/domain/services/content-extractor-service";
import type { CategorizerService } from "@/domain/services/categorizer-service";
import type { CouncilExtractorService } from "@/domain/services/council-extractor-service";
import type { ExtractedItem } from "@/domain/services/content-extractor-service";
import type { KnowledgeItem } from "@/domain/entities";
import { HELPER_MODEL_ID } from "@/lib/constants";
import { isCouncilPage } from "@/infrastructure/scraping/council-page-detector";
import { pageText } from "@/lib/page-text";
import { yearMentions } from "@/lib/year-mentions";
import { createFrontier } from "./crawl-frontier";
import { withUsageScope } from "@/lib/usage-scope";

interface ExecuteCrawlDeps {
  crawlJobRepository: CrawlJobRepository;
  crawledPageRepository: CrawledPageRepository;
  municipalityRepository: MunicipalityRepository;
  knowledgeItemRepository: KnowledgeItemRepository;
  userRepository: UserRepository;
  crawlerService: CrawlerService;
  contentExtractorService: ContentExtractorService;
  categorizerService: CategorizerService;
  councilExtractorService: CouncilExtractorService;
}

const RATE_LIMIT_MS = 500;
const CATEGORIZE_BATCH_SIZE = 20;

/** Reads the website of the crawl job's municipality; its model calls are the website's reading. */
export function executeCrawl(
  deps: ExecuteCrawlDeps,
  crawlJobId: string,
): Promise<void> {
  return withUsageScope({ purpose: "website" }, () => crawl(deps, crawlJobId));
}

async function crawl(
  deps: ExecuteCrawlDeps,
  crawlJobId: string,
): Promise<void> {
  const job = await deps.crawlJobRepository.findById(crawlJobId);
  if (!job) throw new Error("Crawl job not found");

  const municipality = await deps.municipalityRepository.findById(
    job.municipalityId,
  );
  if (!municipality?.websiteUrl) {
    await deps.crawlJobRepository.update(crawlJobId, {
      status: "failed",
      errorMessage: "Municipality has no website URL",
      completedAt: new Date(),
    });
    return;
  }

  await deps.crawlJobRepository.update(crawlJobId, {
    status: "running",
    startedAt: new Date(),
  });

  try {
    const baseUrl = municipality.websiteUrl;
    const modelId = HELPER_MODEL_ID;

    // Determine createdBy: use initiatedBy or first municipality user
    let createdBy = job.initiatedBy;
    if (!createdBy) {
      const users = await deps.userRepository.findByMunicipality(
        job.municipalityId,
      );
      createdBy = users[0]?.id;
    }

    if (!createdBy) {
      await deps.crawlJobRepository.update(crawlJobId, {
        status: "failed",
        errorMessage: "No user found to attribute events to",
        completedAt: new Date(),
      });
      return;
    }

    const visited = new Set<string>();
    const frontier = createFrontier(baseUrl);
    const allExtracted: ExtractedItem[] = [];
    const councilItems: Omit<
      KnowledgeItem,
      "id" | "createdAt" | "updatedAt"
    >[] = [];

    while (frontier.size > 0 && visited.size < job.maxPages) {
      const { url, depth } = frontier.next()!;

      if (visited.has(url)) continue;
      visited.add(url);

      const result = await deps.crawlerService.fetchPage(url, baseUrl);

      if (!result) {
        await deps.crawledPageRepository.create({
          municipalityId: job.municipalityId,
          crawlJobId: crawlJobId,
          url,
          contentHash: null,
          title: null,
          depth,
          httpStatus: null,
          contentChanged: false,
          errorMessage: "Failed to fetch",
          yearMentions: null,
        });
        await deps.crawlJobRepository.update(crawlJobId, {
          pagesCrawled: visited.size,
        });
        continue;
      }

      // Check if content changed since last crawl
      // Manual/onboarding crawls always re-extract; scheduled crawls are incremental
      const incremental = job.trigger === "scheduled";
      const previousPage = incremental
        ? await deps.crawledPageRepository.findLatestByUrl(
            job.municipalityId,
            url,
          )
        : null;
      const contentChanged =
        !previousPage || previousPage.contentHash !== result.contentHash;

      await deps.crawledPageRepository.create({
        municipalityId: job.municipalityId,
        crawlJobId: crawlJobId,
        url,
        contentHash: result.contentHash,
        title: result.title,
        depth,
        httpStatus: result.httpStatus,
        contentChanged,
        errorMessage: null,
        yearMentions: yearMentions(
          `${url} ${result.title ?? ""} ${pageText(result.html).text}`,
        ),
      });

      // Extract items only from changed pages
      if (contentChanged) {
        // Council page extraction (additional, runs before generic)
        if (isCouncilPage(url, result.title)) {
          try {
            const councilResult =
              await deps.councilExtractorService.extractCouncil(
                modelId,
                result.html,
                url,
              );
            if (councilResult.members.length > 0) {
              const councilHash = deps.crawlerService.computeHash(
                "council:" + new URL(url).pathname.toLowerCase(),
              );
              const existing =
                await deps.knowledgeItemRepository.findByContentHash(
                  job.municipalityId,
                  councilHash,
                );
              if (existing) {
                await deps.knowledgeItemRepository.update(existing.id, {
                  content: councilResult.rawText,
                  metadata: {
                    members: councilResult.members,
                    sourceUrl: url,
                  },
                });
              } else {
                councilItems.push({
                  municipalityId: job.municipalityId,
                  title: "Složení zastupitelstva obce",
                  content: councilResult.rawText,
                  type: "fact",
                  category: "zastupitelstvo",
                  sourceType: "crawl",
                  sourceId: crawlJobId,
                  sourceUrl: url,
                  contentHash: councilHash,
                  date: null,
                  dateEnd: null,
                  confidence: 0.9,
                  verified: false,
                  relevance: 0.8,
                  tags: ["zastupitelstvo"],
                  metadata: { members: councilResult.members },
                  createdBy,
                });
              }
            }
          } catch (err) {
            console.error(
              `[crawl] Council extraction failed for ${url}:`,
              err instanceof Error ? err.message : err,
            );
          }
        }

        // Generic extraction
        const items = deps.contentExtractorService.extractItems(
          result.html,
          url,
        );
        allExtracted.push(...items);
      }

      // Enqueue child links
      if (depth < job.maxDepth) {
        const newLinks = result.links.filter((link) => !visited.has(link));
        for (const link of newLinks) frontier.add(link, depth + 1);
      }

      await deps.crawlJobRepository.update(crawlJobId, {
        pagesCrawled: visited.size,
        pagesDiscovered: visited.size + frontier.size,
        itemsExtracted: allExtracted.length,
      });

      // Rate limiting
      await new Promise((resolve) => setTimeout(resolve, RATE_LIMIT_MS));
    }

    // Deduplicate within this crawl + against existing DB items
    const seenHashes = new Set<string>();
    const newItems: ExtractedItem[] = [];
    for (const item of allExtracted) {
      const hash = deps.crawlerService.computeHash(
        item.title.toLowerCase().trim(),
      );
      if (seenHashes.has(hash)) continue;
      seenHashes.add(hash);

      const existing = await deps.knowledgeItemRepository.findByContentHash(
        job.municipalityId,
        hash,
      );
      if (!existing) {
        newItems.push(item);
      }
    }

    // AI categorize in batches, with regex-based fallback
    const categories: string[] = [];

    for (let i = 0; i < newItems.length; i += CATEGORIZE_BATCH_SIZE) {
      const batch = newItems.slice(i, i + CATEGORIZE_BATCH_SIZE);
      try {
        const batchCategories = await deps.categorizerService.categorize(
          modelId,
          batch,
        );
        categories.push(...batchCategories);
      } catch (err) {
        console.error(
          `[crawl] AI categorization failed for batch ${Math.floor(i / CATEGORIZE_BATCH_SIZE) + 1}, using regex fallback:`,
          err instanceof Error ? err.message : err,
        );
        // Fall back to regex-based type from content extractor
        categories.push(...batch.map((item) => item.type || "ostatni"));
      }
    }

    // Create knowledge items
    const itemsToCreate: Omit<
      KnowledgeItem,
      "id" | "createdAt" | "updatedAt"
    >[] = newItems.map((item, i) => ({
      municipalityId: job.municipalityId,
      title: item.title.slice(0, 200),
      content: item.description,
      type: "event" as const,
      category: categories[i] ?? "ostatni",
      sourceType: "crawl" as const,
      sourceId: crawlJobId,
      sourceUrl: item.sourceUrl,
      contentHash: deps.crawlerService.computeHash(
        item.title.toLowerCase().trim(),
      ),
      date: item.date ?? null,
      dateEnd: null,
      confidence: 0.7,
      verified: false,
      relevance: 0.5,
      tags: [],
      metadata: {},
      createdBy,
    }));

    if (itemsToCreate.length > 0) {
      await deps.knowledgeItemRepository.createMany(itemsToCreate);
    }

    // Batch insert council items
    if (councilItems.length > 0) {
      await deps.knowledgeItemRepository.createMany(councilItems);
    }

    await deps.crawlJobRepository.update(crawlJobId, {
      status: "completed",
      completedAt: new Date(),
    });
  } catch (error) {
    await deps.crawlJobRepository.update(crawlJobId, {
      status: "failed",
      errorMessage: error instanceof Error ? error.message : "Unknown error",
      completedAt: new Date(),
    });
  }
}
