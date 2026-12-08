import { firstMunicipalityId } from "@/application/access/first-municipality";
import { NextResponse, after } from "next/server";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { fetchNews } from "@/application/use-cases/fetch-news";

export async function POST() {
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

  const container = getContainer();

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
