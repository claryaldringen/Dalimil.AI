import { notFound } from "next/navigation";
import { getContainer } from "@/container";
import { requireUser } from "@/app/(dashboard)/current-user";
import { requireMember } from "@/application/access/require-member";
import {
  describeTemplate,
  summarizeStyle,
} from "@/application/chronicle/template";
import { deletionSummary } from "@/application/use-cases/delete-municipality";
import { publicSourcesFor } from "@/application/public-data/load-public-data";
import { parseHydroStations } from "@/application/use-cases/fetch-hydro";
import { NotFoundError } from "@/domain/errors";
import { DEFAULT_WRITING_MODEL_ID } from "@/lib/constants";
import { MunicipalityHeader } from "@/components/municipality/municipality-header";
import { MunicipalityChronicles } from "@/components/municipality/municipality-chronicles";
import { TemplateView } from "@/components/municipality/template-view";
import { MunicipalityPeople } from "@/components/municipality/municipality-people";
import { MunicipalityData } from "@/components/municipality/municipality-data";
import { Materials } from "@/components/municipality/materials";
import type {
  HydroStation,
  WeatherStation,
} from "@/components/municipality/chmu-stations";

export default async function MunicipalityPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await requireUser();
  const container = getContainer();
  try {
    await requireMember(container, user.id, id);
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }

  const sources = container.municipalitySourceRepository;
  const [municipality, chronicles, users, invites, summary, weather, hydro] =
    await Promise.all([
      container.municipalityRepository.findById(id),
      container.chronicleEntryRepository.findByMunicipality(id),
      container.userRepository.findByMunicipality(id),
      container.inviteRepository.findByMunicipality(id),
      deletionSummary(container, id),
      sources.findByMunicipalityAndAdapter(id, "chmu_weather"),
      sources.findByMunicipalityAndAdapter(id, "chmu_hydro"),
    ]);
  if (!municipality) notFound();

  // The filter offers the chronicles' years and the last five.
  const thisYear = new Date().getFullYear();
  const years = [
    ...new Set([
      ...chronicles.map((c) => c.year),
      ...Array.from({ length: 5 }, (_, i) => thisYear - i),
    ]),
  ].sort((a, b) => b - a);
  const newestChronicleYear = Math.max(...chronicles.map((c) => c.year));
  const defaultYear = Number.isFinite(newestChronicleYear)
    ? newestChronicleYear
    : thisYear - 1;

  const weatherConfig = weather?.config as Partial<WeatherStation> | undefined;
  const hydroStations: HydroStation[] = parseHydroStations(hydro?.config);

  return (
    <div className="pb-12">
      <MunicipalityHeader municipality={municipality} />
      <div className="mx-auto max-w-3xl space-y-8 px-4 pt-8 sm:px-6">
        <MunicipalityChronicles chronicles={chronicles} />
        <TemplateView
          template={describeTemplate(
            municipality.chronicleStyleText,
            municipality.name,
          )}
          style={summarizeStyle(municipality.chronicleStyleText)}
        />
        <Materials municipalityId={id} years={years} />
        <MunicipalityPeople
          municipalityId={id}
          municipalityName={municipality.name}
          members={users.map((u) => ({
            id: u.id,
            name: u.name,
            email: u.email,
            you: u.id === user.id,
          }))}
          invites={invites
            .filter((i) => !i.usedAt && i.expiresAt > new Date())
            .map((i) => ({
              id: i.id,
              token: i.token,
              expiresAt: i.expiresAt.toISOString(),
            }))}
          summary={summary}
        />
        <MunicipalityData
          municipality={municipality}
          defaultAiModelId={DEFAULT_WRITING_MODEL_ID}
          publicSources={{
            year: defaultYear,
            sources: publicSourcesFor(
              { ...municipality, hydroStations },
              defaultYear,
            ),
          }}
          chmu={{
            weather:
              weatherConfig?.stationId && weatherConfig.stationName
                ? {
                    stationId: weatherConfig.stationId,
                    stationName: weatherConfig.stationName,
                  }
                : null,
            hydro: hydroStations,
          }}
        />
      </div>
    </div>
  );
}
