import { NextResponse, after } from "next/server";
import { getContainer } from "@/container";
import { fetchHydro } from "@/application/use-cases/fetch-hydro";
import { env } from "@/lib/env";

export async function GET(request: Request) {
  const authHeader = request.headers.get("authorization");
  if (!env.CRON_SECRET || authHeader !== `Bearer ${env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const container = getContainer();

  // Find all enabled chmu_hydro sources
  const allSources =
    await container.municipalitySourceRepository.findAllEnabled();
  const hydroSources = allSources.filter((s) => s.adapterId === "chmu_hydro");

  // Compute previous month
  const now = new Date();
  const prevMonth = now.getMonth() === 0 ? 12 : now.getMonth(); // getMonth() is 0-indexed
  const prevYear =
    now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();

  let started = 0;

  for (const source of hydroSources) {
    started++;

    after(async () => {
      try {
        await fetchHydro(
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
      } catch {
        // Log but don't fail other municipalities
      }
    });
  }

  return NextResponse.json({
    started,
    total: hydroSources.length,
    month: prevMonth,
    year: prevYear,
  });
}
