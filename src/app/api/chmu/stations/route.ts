import { firstMunicipalityId } from "@/application/access/first-municipality";
import { NextResponse } from "next/server";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import type { MunicipalityContext } from "@/domain/value-objects/municipality-context";

export async function GET(request: Request) {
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

  const { searchParams } = new URL(request.url);
  const type = searchParams.get("type");
  const query = searchParams.get("query") ?? "";

  if (type !== "meteo" && type !== "hydro") {
    return NextResponse.json(
      { error: "Query parameter 'type' must be 'meteo' or 'hydro'" },
      { status: 400 },
    );
  }

  const container = getContainer();

  try {
    if (type === "meteo") {
      const stations = await container.chmuService.findMeteoStations(query);
      return NextResponse.json({ stations });
    }

    // For hydro, use municipality's waterBodies for automatic matching
    const municipality =
      await container.municipalityRepository.findById(municipalityId);
    const context = municipality?.context as MunicipalityContext | null;
    const waterBodies = context?.waterBodies?.map((w) => w.name) ?? [];

    const stations = await container.chmuService.findHydroStations(
      query,
      waterBodies,
    );
    return NextResponse.json({ stations });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : "Failed to search stations",
      },
      { status: 500 },
    );
  }
}
