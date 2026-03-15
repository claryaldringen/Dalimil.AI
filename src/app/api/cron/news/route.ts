import { NextResponse, after } from "next/server";
import { getContainer } from "@/container";
import { fetchNews } from "@/application/use-cases/fetch-news";
import { env } from "@/lib/env";

const MIN_FETCH_INTERVAL_MS = 60 * 60 * 1000; // 1 hour

export async function GET(request: Request) {
  const authHeader = request.headers.get("authorization");
  if (!env.CRON_SECRET || authHeader !== `Bearer ${env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const container = getContainer();
  const municipalities =
    await container.municipalityRepository.findAllWithWebsite();

  const results: { id: string; name: string; status: string }[] = [];

  for (const municipality of municipalities) {
    const source =
      await container.municipalitySourceRepository.findByMunicipalityAndAdapter(
        municipality.id,
        "rss_news",
      );
    if (
      source?.lastFetchAt &&
      Date.now() - source.lastFetchAt.getTime() < MIN_FETCH_INTERVAL_MS
    ) {
      results.push({
        id: municipality.id,
        name: municipality.name,
        status: "skipped-recent",
      });
      continue;
    }

    results.push({
      id: municipality.id,
      name: municipality.name,
      status: "started",
    });

    after(async () => {
      try {
        await fetchNews(
          {
            municipalityRepository: container.municipalityRepository,
            municipalitySourceRepository:
              container.municipalitySourceRepository,
            knowledgeItemRepository: container.knowledgeItemRepository,
            userRepository: container.userRepository,
            newsProvider: container.newsProvider,
            newsFilterService: container.newsFilterService,
          },
          municipality.id,
        );
      } catch (e) {
        console.error(`[cron/news] Failed for ${municipality.name}:`, e);
      }
    });
  }

  return NextResponse.json({
    started: results.filter((r) => r.status === "started").length,
    municipalities: results,
  });
}
