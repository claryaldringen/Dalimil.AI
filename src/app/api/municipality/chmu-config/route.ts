import { NextResponse } from "next/server";
import { z } from "zod";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";

const chmuConfigSchema = z.object({
  type: z.enum(["chmu_weather", "chmu_hydro"]),
  config: z.record(z.string(), z.unknown()),
});

export async function POST(request: Request) {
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

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Neplatný formát požadavku" },
      { status: 400 },
    );
  }

  const parsed = chmuConfigSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0].message },
      { status: 400 },
    );
  }

  const container = getContainer();
  const municipalityId = session.user.municipalityId;

  // Upsert source
  let source =
    await container.municipalitySourceRepository.findByMunicipalityAndAdapter(
      municipalityId,
      parsed.data.type,
    );

  if (source) {
    source = await container.municipalitySourceRepository.update(source.id, {
      config: parsed.data.config,
      enabled: true,
    });
  } else {
    source = await container.municipalitySourceRepository.create({
      municipalityId,
      adapterId: parsed.data.type,
      enabled: true,
      config: parsed.data.config,
      schedule: null,
      lastFetchAt: null,
      lastError: null,
    });
  }

  return NextResponse.json({ source });
}

export async function GET() {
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
  const weatherSource =
    await container.municipalitySourceRepository.findByMunicipalityAndAdapter(
      session.user.municipalityId,
      "chmu_weather",
    );
  const hydroSource =
    await container.municipalitySourceRepository.findByMunicipalityAndAdapter(
      session.user.municipalityId,
      "chmu_hydro",
    );

  return NextResponse.json({
    weather: weatherSource
      ? { config: weatherSource.config, lastFetchAt: weatherSource.lastFetchAt }
      : null,
    hydro: hydroSource
      ? { config: hydroSource.config, lastFetchAt: hydroSource.lastFetchAt }
      : null,
  });
}
