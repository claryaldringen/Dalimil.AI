import { NextResponse, after } from "next/server";
import { env } from "@/lib/env";
import { getContainer } from "@/container";
import { fetchMunipolis } from "@/application/use-cases/fetch-munipolis";

export async function GET(request: Request) {
  const authHeader = request.headers.get("authorization");
  if (!env.CRON_SECRET || authHeader !== `Bearer ${env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const container = getContainer();
  const municipalities = await container.municipalityRepository.findAll();
  const withMunipolis = municipalities.filter((m) => m.munipolisSlug);

  const results: { id: string; name: string }[] = [];

  for (const municipality of withMunipolis) {
    results.push({ id: municipality.id, name: municipality.name });

    after(async () => {
      try {
        await fetchMunipolis(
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
      } catch (e) {
        console.error(`[cron/munipolis] Failed for ${municipality.name}:`, e);
      }
    });
  }

  return NextResponse.json({
    started: results.length,
    municipalities: results,
  });
}
