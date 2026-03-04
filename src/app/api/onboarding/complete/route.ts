import { NextResponse, after } from "next/server";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { completeOnboardingSchema } from "@/application/validators/onboarding";
import { completeOnboarding } from "@/application/use-cases/complete-onboarding";
import { startCrawl } from "@/application/use-cases/start-crawl";
import { executeCrawl } from "@/application/use-cases/execute-crawl";

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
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
  const parsed = completeOnboardingSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0].message },
      { status: 400 },
    );
  }

  const container = getContainer();
  await completeOnboarding(
    {
      municipalityRepository: container.municipalityRepository,
      userRepository: container.userRepository,
      knowledgeItemRepository: container.knowledgeItemRepository,
    },
    session.user.id,
    session.user.municipalityId,
    parsed.data,
  );

  // Start a full crawl in the background after onboarding
  try {
    const job = await startCrawl(
      {
        municipalityRepository: container.municipalityRepository,
        crawlJobRepository: container.crawlJobRepository,
      },
      session.user.municipalityId,
      session.user.id,
      "onboarding",
      { maxDepth: 3, maxPages: 200 },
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
        },
        job.id,
      );
    });
  } catch {
    // Crawl failure shouldn't block onboarding completion
  }

  return NextResponse.json({ success: true });
}
