import { NextResponse, after } from "next/server";
import { getContainer } from "@/container";
import { fetchNews } from "@/application/use-cases/fetch-news";
import { env } from "@/lib/env";

export async function GET(request: Request) {
  const authHeader = request.headers.get("authorization");
  if (!env.CRON_SECRET || authHeader !== `Bearer ${env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const container = getContainer();
  const municipalities =
    await container.municipalityRepository.findAllWithWebsite();

  let started = 0;

  for (const municipality of municipalities) {
    started++;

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
      } catch {
        // Log but don't fail other municipalities
      }
    });
  }

  return NextResponse.json({
    started,
    total: municipalities.length,
  });
}
