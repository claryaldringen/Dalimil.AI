import { NextResponse, after } from "next/server";
import { env } from "@/lib/env";
import { getContainer } from "@/container";
import { fetchMunipolis } from "@/application/use-cases/fetch-munipolis";

// Skip municipality if last fetch was less than 1 hour ago (prevents concurrent runs)
const MIN_FETCH_INTERVAL_MS = 60 * 60 * 1000;

export async function GET(request: Request) {
  const authHeader = request.headers.get("authorization");
  if (!env.CRON_SECRET || authHeader !== `Bearer ${env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const container = getContainer();
  const municipalities = await container.municipalityRepository.findAll();
  const withMunipolis = municipalities.filter((m) => m.munipolisSlug);

  const results: { id: string; name: string; status: string }[] = [];

  for (const municipality of withMunipolis) {
    // Check for recent fetch to prevent concurrent execution
    const source =
      await container.municipalitySourceRepository.findByMunicipalityAndAdapter(
        municipality.id,
        "munipolis",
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
        const result = await fetchMunipolis(
          {
            municipalityRepository: container.municipalityRepository,
            municipalitySourceRepository:
              container.municipalitySourceRepository,
            knowledgeItemRepository: container.knowledgeItemRepository,
            userRepository: container.userRepository,
            munipolisService: container.munipolisService,
          },
          municipality.id,
        );
        console.log(
          `[cron/munipolis] ${municipality.name}: fetched=${result.totalFetched}, created=${result.totalCreated}, skipped=${result.totalSkippedDuplicate}`,
        );
      } catch (e) {
        console.error(`[cron/munipolis] Failed for ${municipality.name}:`, e);
      }
    });
  }

  return NextResponse.json({
    started: results.filter((r) => r.status === "started").length,
    municipalities: results,
  });
}
