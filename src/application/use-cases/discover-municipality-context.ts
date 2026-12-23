import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import type { MunicipalitySourceRepository } from "@/domain/repositories/municipality-source-repository";
import type { ContextDiscoveryService } from "@/domain/services/context-discovery-service";
import type { ChmuService } from "@/domain/services/chmu-service";
import { lookupMunicipalityCode } from "@/infrastructure/csu-elections/lookup-municipality-code";
import { HELPER_MODEL_ID } from "@/lib/constants";
import { forgetPublicData } from "../public-data/load-public-data";
import { withUsageScope } from "@/lib/usage-scope";

interface Dependencies {
  municipalityRepository: MunicipalityRepository;
  municipalitySourceRepository: MunicipalitySourceRepository;
  contextDiscoveryService: ContextDiscoveryService;
  chmuService: ChmuService;
}

/**
 * Looks up what describes the municipality: its context (the "O OBCI"
 * summary), its ČSÚ codes and its ČHMÚ stations. Saves no knowledge items.
 */
export async function discoverMunicipalityContext(
  deps: Dependencies,
  municipalityId: string,
): Promise<void> {
  const municipality =
    await deps.municipalityRepository.findById(municipalityId);
  if (!municipality) return;

  const modelId = HELPER_MODEL_ID;

  try {
    await deps.municipalityRepository.update(municipalityId, {
      contextDiscoveryStep: "fetching",
      contextDiscoveryDetail: null,
    });

    // Getting to know the municipality, like reading its website.
    const context = await withUsageScope({ purpose: "website" }, () =>
      deps.contextDiscoveryService.discoverContext(
        modelId,
        municipality.name,
        municipality.region,
        municipality.district,
        async (progress) => {
          await deps.municipalityRepository.update(municipalityId, {
            contextDiscoveryStep: progress.step,
            contextDiscoveryDetail: progress.detail,
          });
        },
      ),
    );

    // Save discovered context
    await deps.municipalityRepository.update(municipalityId, {
      context,
      contextDiscoveryStep: "saving",
      contextDiscoveryDetail: "Ukládám kontext obce",
    });

    // Auto-lookup cisObce if not set
    if (!municipality.cisObce) {
      await deps.municipalityRepository.update(municipalityId, {
        contextDiscoveryStep: "saving",
        contextDiscoveryDetail: "Hledám identifikátor ČSÚ",
      });
      try {
        const codes = await lookupMunicipalityCode(
          municipality.ico,
          municipality.name,
          municipality.district,
        );
        if (codes) {
          await deps.municipalityRepository.update(municipalityId, {
            cisObce: codes.cisObce,
            nutsOkres: codes.nutsOkres,
          });
          console.log(
            `[discoverMunicipalityContext] Auto-set cisObce=${codes.cisObce}, nutsOkres=${codes.nutsOkres}`,
          );
        }
      } catch (e) {
        console.error(
          "[discoverMunicipalityContext] cisObce lookup failed:",
          e,
        );
      }
    }

    // Auto-assign CHMU stations if coordinates available
    if (context.lat && context.lon) {
      await deps.municipalityRepository.update(municipalityId, {
        contextDiscoveryStep: "saving",
        contextDiscoveryDetail: "Hledám nejbližší meteorologickou stanici",
      });
      try {
        const nearestMeteo = await deps.chmuService.findNearestMeteoStation(
          context.lat,
          context.lon,
        );
        if (nearestMeteo) {
          const existing =
            await deps.municipalitySourceRepository.findByMunicipalityAndAdapter(
              municipalityId,
              "chmu_weather",
            );
          if (!existing) {
            await deps.municipalitySourceRepository.create({
              municipalityId,
              adapterId: "chmu_weather",
              enabled: true,
              config: {
                stationId: nearestMeteo.id,
                stationName: nearestMeteo.name,
              },
              schedule: null,
              lastFetchAt: null,
              lastError: null,
            });
            console.log(
              `[discoverMunicipalityContext] Auto-set meteo station: ${nearestMeteo.name} (${nearestMeteo.id})`,
            );
          }
        }
      } catch (e) {
        console.error(
          "[discoverMunicipalityContext] meteo station lookup failed:",
          e,
        );
      }

      // Hydro: match by water bodies from context, pick nearest per stream
      const waterBodies = context.waterBodies.map((w) => w.name);
      if (waterBodies.length > 0) {
        await deps.municipalityRepository.update(municipalityId, {
          contextDiscoveryStep: "saving",
          contextDiscoveryDetail: "Hledám nejbližší hydrologické stanice",
        });
        try {
          const nearestHydro = await deps.chmuService.findNearestHydroStations(
            context.lat,
            context.lon,
            waterBodies,
          );
          if (nearestHydro.length > 0) {
            const existing =
              await deps.municipalitySourceRepository.findByMunicipalityAndAdapter(
                municipalityId,
                "chmu_hydro",
              );
            if (!existing) {
              await deps.municipalitySourceRepository.create({
                municipalityId,
                adapterId: "chmu_hydro",
                enabled: true,
                config: {
                  stations: nearestHydro.map((s) => ({
                    stationId: s.id,
                    stationName: s.name,
                    streamName: s.streamName,
                  })),
                },
                schedule: null,
                lastFetchAt: null,
                lastError: null,
              });
              console.log(
                `[discoverMunicipalityContext] Auto-set hydro stations: ${nearestHydro.map((s) => `${s.name} (${s.streamName})`).join(", ")}`,
              );
            }
          }
        } catch (e) {
          console.error(
            "[discoverMunicipalityContext] hydro station lookup failed:",
            e,
          );
        }
      }
    }

    // Done: public data read before the codes, the location and the
    // station were found is not served again.
    forgetPublicData(municipalityId);
    await deps.municipalityRepository.update(municipalityId, {
      contextDiscoveryStep: null,
      contextDiscoveryDetail: null,
    });
  } catch (error) {
    await deps.municipalityRepository.update(municipalityId, {
      contextDiscoveryStep: "error",
      contextDiscoveryDetail:
        error instanceof Error ? error.message : "Neznámá chyba",
    });
  }
}
