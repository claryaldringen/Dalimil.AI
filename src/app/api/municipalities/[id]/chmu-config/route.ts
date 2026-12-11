import { NextResponse } from "next/server";
import { z } from "zod";
import { sessionMember } from "@/app/api/_lib/session";
import { getContainer } from "@/container";
import { forgetPublicData } from "@/application/public-data/load-public-data";

type Params = { params: Promise<{ id: string }> };

const chmuConfigSchema = z.object({
  type: z.enum(["chmu_weather", "chmu_hydro"]),
  config: z.record(z.string(), z.unknown()),
});

/** Saves the weather station or the water stations of the municipality. */
export async function POST(request: Request, { params }: Params) {
  const { id: municipalityId } = await params;
  const access = await sessionMember(municipalityId);
  if (!access.ok) return access.response;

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

  // Upsert source
  let source =
    await container.municipalitySourceRepository.findByMunicipalityAndAdapter(
      municipalityId,
      parsed.data.type,
    );

  if (source) {
    // The config is replaced whole: another weather station drops the
    // temperature station remembered for the old one.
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
  // The weather or water levels read from the old stations (or none) are
  // not served again.
  forgetPublicData(
    municipalityId,
    parsed.data.type === "chmu_weather" ? "weather" : "hydro",
  );

  return NextResponse.json({ source });
}

/** The municipality's ČHMÚ stations and when their data were last fetched. */
export async function GET(_request: Request, { params }: Params) {
  const { id: municipalityId } = await params;
  const access = await sessionMember(municipalityId);
  if (!access.ok) return access.response;

  const container = getContainer();
  const weatherSource =
    await container.municipalitySourceRepository.findByMunicipalityAndAdapter(
      municipalityId,
      "chmu_weather",
    );
  const hydroSource =
    await container.municipalitySourceRepository.findByMunicipalityAndAdapter(
      municipalityId,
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
