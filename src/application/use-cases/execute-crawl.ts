import type { CrawlJobRepository } from "@/domain/repositories/crawl-job-repository";
import type { CrawledPageRepository } from "@/domain/repositories/crawled-page-repository";
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type { UserRepository } from "@/domain/repositories/user-repository";
import type { CrawlerService } from "@/domain/services/crawler-service";
import type { ContentExtractorService } from "@/domain/services/content-extractor-service";
import type { CategorizerService } from "@/domain/services/categorizer-service";
import type { ExtractedItem } from "@/domain/services/content-extractor-service";
import type { KnowledgeItem } from "@/domain/entities";
import { DEFAULT_AI_MODEL_ID } from "@/lib/constants";

interface ExecuteCrawlDeps {
  crawlJobRepository: CrawlJobRepository;
  crawledPageRepository: CrawledPageRepository;
  municipalityRepository: MunicipalityRepository;
  knowledgeItemRepository: KnowledgeItemRepository;
  userRepository: UserRepository;
  crawlerService: CrawlerService;
  contentExtractorService: ContentExtractorService;
  categorizerService: CategorizerService;
}

const RATE_LIMIT_MS = 500;
const CATEGORIZE_BATCH_SIZE = 20;

export async function executeCrawl(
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
    const visited = new Set<string>();
    const queue: { url: string; depth: number }[] = [
      { url: baseUrl, depth: 0 },
    ];
    const allExtracted: ExtractedItem[] = [];

    while (queue.length > 0 && visited.size < job.maxPages) {
      const { url, depth } = queue.shift()!;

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
        });
        await deps.crawlJobRepository.update(crawlJobId, {
          pagesCrawled: visited.size,
        });
        continue;
      }

      // Check if content changed since last crawl
      const previousPage = await deps.crawledPageRepository.findLatestByUrl(
        job.municipalityId,
        url,
      );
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
      });

      // Extract items only from changed pages
      if (contentChanged) {
        const items = deps.contentExtractorService.extractItems(
          result.html,
          url,
        );
        allExtracted.push(...items);
      }

      // Enqueue child links
      if (depth < job.maxDepth) {
        const newLinks = result.links.filter((link) => !visited.has(link));
        for (const link of newLinks) {
          queue.push({ url: link, depth: depth + 1 });
        }
      }

      await deps.crawlJobRepository.update(crawlJobId, {
        pagesCrawled: visited.size,
        pagesDiscovered: visited.size + queue.length,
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

    // AI categorize in batches
    const modelId = municipality.aiModelId ?? DEFAULT_AI_MODEL_ID;
    const categories: string[] = [];

    for (let i = 0; i < newItems.length; i += CATEGORIZE_BATCH_SIZE) {
      const batch = newItems.slice(i, i + CATEGORIZE_BATCH_SIZE);
      try {
        const batchCategories = await deps.categorizerService.categorize(
          modelId,
          batch,
        );
        categories.push(...batchCategories);
      } catch {
        // If categorization fails, fall back to "ostatni"
        categories.push(...batch.map(() => "ostatni"));
      }
    }

    // Determine createdBy: use initiatedBy or find a mayor user
    let createdBy = job.initiatedBy;
    if (!createdBy) {
      const users = await deps.userRepository.findByMunicipality(
        job.municipalityId,
      );
      const mayor = users.find((u) => u.role === "mayor");
      createdBy = mayor?.id ?? users[0]?.id;
    }

    if (!createdBy) {
      await deps.crawlJobRepository.update(crawlJobId, {
        status: "failed",
        errorMessage: "No user found to attribute events to",
        completedAt: new Date(),
      });
      return;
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

    await deps.crawlJobRepository.update(crawlJobId, {
      status: "completed",
      itemsExtracted: itemsToCreate.length,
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
