import { NextResponse, after } from "next/server";
import { getContainer } from "@/container";
import { fetchWeather } from "@/application/use-cases/fetch-weather";
import { env } from "@/lib/env";

const MIN_FETCH_INTERVAL_MS = 60 * 60 * 1000; // 1 hour

export async function GET(request: Request) {
  const authHeader = request.headers.get("authorization");
  if (!env.CRON_SECRET || authHeader !== `Bearer ${env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const container = getContainer();

  // Find all enabled chmu_weather sources
  const allSources =
    await container.municipalitySourceRepository.findAllEnabled();
  const weatherSources = allSources.filter(
    (s) => s.adapterId === "chmu_weather",
  );

  // Compute previous month
  const now = new Date();
  const prevMonth = now.getMonth() === 0 ? 12 : now.getMonth(); // getMonth() is 0-indexed
  const prevYear =
    now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();

  const results: { municipalityId: string; status: string }[] = [];

  for (const source of weatherSources) {
    if (
      source.lastFetchAt &&
      Date.now() - source.lastFetchAt.getTime() < MIN_FETCH_INTERVAL_MS
    ) {
      results.push({
        municipalityId: source.municipalityId,
        status: "skipped-recent",
      });
      continue;
    }

    results.push({ municipalityId: source.municipalityId, status: "started" });

    after(async () => {
      try {
        await fetchWeather(
          {
            municipalityRepository: container.municipalityRepository,
            municipalitySourceRepository:
              container.municipalitySourceRepository,
            knowledgeItemRepository: container.knowledgeItemRepository,
            userRepository: container.userRepository,
            chmuService: container.chmuService,
          },
          source.municipalityId,
          prevYear,
          [prevMonth],
        );
      } catch (e) {
        console.error(`[cron/weather] Failed for ${source.municipalityId}:`, e);
      }
    });
  }

  return NextResponse.json({
    started: results.filter((r) => r.status === "started").length,
    total: weatherSources.length,
    month: prevMonth,
    year: prevYear,
    sources: results,
  });
}
