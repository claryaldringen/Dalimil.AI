import { firstMunicipalityId } from "@/application/access/first-municipality";
import { NextResponse, after } from "next/server";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { fetchWeather } from "@/application/use-cases/fetch-weather";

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

  const { year, months } = body as { year: number; months?: number[] };

  if (!year || typeof year !== "number") {
    return NextResponse.json(
      { error: "Missing or invalid 'year' parameter" },
      { status: 400 },
    );
  }

  const container = getContainer();

  after(async () => {
    try {
      await fetchWeather(
        {
          municipalityRepository: container.municipalityRepository,
          municipalitySourceRepository: container.municipalitySourceRepository,
          knowledgeItemRepository: container.knowledgeItemRepository,
          userRepository: container.userRepository,
          chmuService: container.chmuService,
        },
        municipalityId,
        year,
        months,
      );
    } catch {
      // Background task — error logged by use case
    }
  });

  return NextResponse.json({ status: "started" });
}
