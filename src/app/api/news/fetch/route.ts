import { NextResponse, after } from "next/server";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { fetchNews } from "@/application/use-cases/fetch-news";

export async function POST() {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!session.user.municipalityId) {
    return NextResponse.json(
      { error: "No municipality assigned" },
      { status: 403 },
    );
  }

  const container = getContainer();
  const municipalityId = session.user.municipalityId;

  after(async () => {
    try {
      await fetchNews(
        {
          municipalityRepository: container.municipalityRepository,
          municipalitySourceRepository: container.municipalitySourceRepository,
          knowledgeItemRepository: container.knowledgeItemRepository,
          userRepository: container.userRepository,
          newsProvider: container.newsProvider,
          newsFilterService: container.newsFilterService,
        },
        municipalityId,
      );
    } catch {
      // Background task — error logged by use case
    }
  });

  return NextResponse.json({ status: "started", municipalityId });
}
