import { createHash } from "crypto";
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import type { MunicipalitySourceRepository } from "@/domain/repositories/municipality-source-repository";
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type { UserRepository } from "@/domain/repositories/user-repository";
import type { NewsProvider } from "@/domain/services/news-provider";
import type {
  NewsFilterService,
  NewsLevel,
} from "@/domain/services/news-filter-service";
import type { KnowledgeItem } from "@/domain/entities";
import { getDefaultAiModelId } from "@/lib/default-ai-model";
import {
  getDefaultFeeds,
  type NewsFeed,
  type NewsLevel as FeedLevel,
} from "@/lib/default-news-feeds";
import type { RssNewsConfig } from "@/application/validators/news-feeds";

interface FetchNewsDeps {
  municipalityRepository: MunicipalityRepository;
  municipalitySourceRepository: MunicipalitySourceRepository;
  knowledgeItemRepository: KnowledgeItemRepository;
  userRepository: UserRepository;
  newsProvider: NewsProvider;
  newsFilterService: NewsFilterService;
}

const DEFAULT_LOOKBACK_DAYS = 7;
const DEFAULT_MAX_ARTICLES = 50;
const NEWS_LEVELS: NewsLevel[] = ["svet", "republika", "kraj"];

function computeNewsHash(articleUrl: string): string {
  return createHash("sha256")
    .update("news:" + articleUrl)
    .digest("hex");
}

function applyFeedOverrides(
  feeds: NewsFeed[],
  level: FeedLevel,
  config: RssNewsConfig | null,
): NewsFeed[] {
  if (!config?.feedOverrides) return feeds;

  const overrides = config.feedOverrides[level];
  if (!overrides) return feeds;

  let result = [...feeds];

  if (overrides.remove) {
    const removeSet = new Set(overrides.remove);
    result = result.filter((f) => !removeSet.has(f.url));
  }

  if (overrides.add) {
    for (const url of overrides.add) {
      if (!result.some((f) => f.url === url)) {
        result.push({ url, name: url, level });
      }
    }
  }

  return result;
}

export interface FetchNewsResult {
  totalFetched: number;
  totalFiltered: number;
  totalCreated: number;
  totalSkippedDuplicate: number;
}

export async function fetchNews(
  deps: FetchNewsDeps,
  municipalityId: string,
): Promise<FetchNewsResult> {
  const municipality =
    await deps.municipalityRepository.findById(municipalityId);
  if (!municipality) throw new Error("Municipality not found");

  const modelId = municipality.aiModelId ?? getDefaultAiModelId();

  // Find createdBy user
  const users = await deps.userRepository.findByMunicipality(municipalityId);
  const createdBy = users[0]?.id;
  if (!createdBy) throw new Error("No user found to attribute items to");

  // Get or create MunicipalitySource for rss_news
  let source =
    await deps.municipalitySourceRepository.findByMunicipalityAndAdapter(
      municipalityId,
      "rss_news",
    );

  if (!source) {
    source = await deps.municipalitySourceRepository.create({
      municipalityId,
      adapterId: "rss_news",
      enabled: true,
      config: {},
      schedule: null,
      lastFetchAt: null,
      lastError: null,
    });
  }

  const config = (source.config as RssNewsConfig) || null;
  const disabledLevels = new Set(config?.disabledLevels ?? []);
  const maxArticles = config?.maxArticlesPerFetch ?? DEFAULT_MAX_ARTICLES;

  const since =
    source.lastFetchAt ??
    new Date(Date.now() - DEFAULT_LOOKBACK_DAYS * 24 * 60 * 60 * 1000);

  const allDefaultFeeds = getDefaultFeeds(municipality.region);

  console.log(
    `[fetchNews] Starting for ${municipality.name}, model=${modelId}, since=${since.toISOString()}`,
  );
  console.log(
    `[fetchNews] Feeds: ${allDefaultFeeds.map((f) => `${f.level}:${f.url}`).join(", ")}`,
  );

  let totalFetched = 0;
  let totalFiltered = 0;
  let totalCreated = 0;
  let totalSkippedDuplicate = 0;

  for (const level of NEWS_LEVELS) {
    if (disabledLevels.has(level)) continue;

    // Get feeds for this level with overrides
    const levelFeeds = applyFeedOverrides(
      allDefaultFeeds.filter((f) => f.level === level),
      level,
      config,
    );

    if (levelFeeds.length === 0) continue;

    // Fetch articles from all feeds for this level
    const allArticles: {
      title: string;
      content: string | null;
      link: string;
      pubDate: Date | null;
    }[] = [];

    for (const feed of levelFeeds) {
      try {
        console.log(`[fetchNews] Fetching ${level}: ${feed.url}`);
        const articles = await deps.newsProvider.fetchArticles(feed.url, since);
        console.log(
          `[fetchNews]   → ${articles.length} articles from ${feed.name}`,
        );
        for (const a of articles) {
          allArticles.push({
            title: a.title,
            content: a.content,
            link: a.link,
            pubDate: a.pubDate,
          });
        }
      } catch (e) {
        console.error(`[fetchNews] Feed failed: ${feed.url}`, e);
      }
    }

    if (allArticles.length === 0) {
      console.log(`[fetchNews] No articles for level ${level}, skipping`);
      continue;
    }

    // Limit articles before AI processing
    const articlesToProcess = allArticles.slice(0, maxArticles);
    totalFetched += articlesToProcess.length;
    console.log(
      `[fetchNews] Filtering ${articlesToProcess.length} articles for level ${level} with AI...`,
    );

    // AI filter and summarize
    let filtered;
    try {
      filtered = await deps.newsFilterService.filterAndSummarize(
        modelId,
        articlesToProcess,
        municipality.name,
        municipality.region,
        level,
      );
      console.log(`[fetchNews]   → AI selected ${filtered.length} articles`);
    } catch (e) {
      console.error(`[fetchNews] AI filter failed for level ${level}:`, e);
      continue;
    }

    totalFiltered += filtered.length;

    // Deduplicate and create knowledge items
    const itemsToCreate: Omit<
      KnowledgeItem,
      "id" | "createdAt" | "updatedAt"
    >[] = [];

    for (const item of filtered) {
      const hash = computeNewsHash(item.sourceUrl);

      const existing = await deps.knowledgeItemRepository.findByContentHash(
        municipalityId,
        hash,
      );

      if (existing) {
        totalSkippedDuplicate++;
        continue;
      }

      itemsToCreate.push({
        municipalityId,
        title: item.title.slice(0, 200),
        content: item.summary,
        type: "event" as const,
        category: item.category,
        sourceType: "api" as const,
        sourceId: source.id,
        sourceUrl: item.sourceUrl,
        contentHash: hash,
        date: item.date ?? null,
        dateEnd: null,
        confidence: item.relevance,
        verified: false,
        relevance: item.relevance,
        tags: ["zpravy", level],
        metadata: { newsLevel: level },
        createdBy,
      });
    }

    if (itemsToCreate.length > 0) {
      await deps.knowledgeItemRepository.createMany(itemsToCreate);
      totalCreated += itemsToCreate.length;
    }
  }

  // Update lastFetchAt
  await deps.municipalitySourceRepository.update(source.id, {
    lastFetchAt: new Date(),
    lastError: null,
  });

  console.log(
    `[fetchNews] Done: fetched=${totalFetched}, filtered=${totalFiltered}, created=${totalCreated}, duplicates=${totalSkippedDuplicate}`,
  );
  return { totalFetched, totalFiltered, totalCreated, totalSkippedDuplicate };
}
