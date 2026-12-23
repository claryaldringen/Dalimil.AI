import { NextResponse } from "next/server";
import { afterResponse } from "@/app/api/_lib/keep-alive";
import { getContainer } from "@/container";
import { startCrawl } from "@/application/use-cases/start-crawl";
import { executeCrawl } from "@/application/use-cases/execute-crawl";
import { env } from "@/lib/env";
import { withUsageScope } from "@/lib/usage-scope";

export async function GET(request: Request) {
  const authHeader = request.headers.get("authorization");
  if (!env.CRON_SECRET || authHeader !== `Bearer ${env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const container = getContainer();
  const municipalities =
    await container.municipalityRepository.findAllWithWebsite();

  const jobs: string[] = [];

  for (const municipality of municipalities) {
    try {
      const job = await startCrawl(
        {
          municipalityRepository: container.municipalityRepository,
          crawlJobRepository: container.crawlJobRepository,
        },
        municipality.id,
        null,
        "scheduled",
        { maxDepth: 3, maxPages: 200 },
      );

      jobs.push(job.id);

      afterResponse(() =>
        // The weekly reading is the system's: no user, no chronicle.
        withUsageScope(
          {
            userId: null,
            municipalityId: municipality.id,
            chronicleEntryId: null,
            purpose: "website",
          },
          () =>
            executeCrawl(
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
            ),
        ),
      );
    } catch {
      // Skip municipalities with running crawls
    }
  }

  return NextResponse.json({
    started: jobs.length,
    total: municipalities.length,
  });
}
