import { firstMunicipalityId } from "@/application/access/first-municipality";
import { NextResponse, after } from "next/server";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { startCrawlSchema } from "@/application/validators/crawl";
import { startCrawl } from "@/application/use-cases/start-crawl";
import { executeCrawl } from "@/application/use-cases/execute-crawl";

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const municipalityId = await firstMunicipalityId(
    getContainer(),
    session.user.id,
  );
  if (!municipalityId) {
    return NextResponse.json({ error: "Obec nenalezena" }, { status: 404 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Neplatný formát požadavku" },
      { status: 400 },
    );
  }
  const parsed = startCrawlSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0].message },
      { status: 400 },
    );
  }

  const container = getContainer();

  try {
    const job = await startCrawl(
      {
        municipalityRepository: container.municipalityRepository,
        crawlJobRepository: container.crawlJobRepository,
      },
      municipalityId,
      session.user.id,
      "manual",
      parsed.data,
    );

    after(async () => {
      await executeCrawl(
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
      );
    });

    return NextResponse.json({ crawlJob: job });
  } catch (error) {
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Failed to start crawl",
      },
      { status: 400 },
    );
  }
}
