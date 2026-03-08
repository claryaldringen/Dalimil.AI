import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type { MunicipalitySourceRepository } from "@/domain/repositories/municipality-source-repository";
import type { ContextDiscoveryService } from "@/domain/services/context-discovery-service";
import type { ChmuService } from "@/domain/services/chmu-service";
import type { MunicipalityContext } from "@/domain/value-objects/municipality-context";
import type { KnowledgeItem } from "@/domain/entities/knowledge-item";
import { lookupMunicipalityCode } from "@/infrastructure/csu-elections/lookup-municipality-code";
import { DEFAULT_AI_MODEL_ID } from "@/lib/constants";

interface Dependencies {
  municipalityRepository: MunicipalityRepository;
  knowledgeItemRepository: KnowledgeItemRepository;
  municipalitySourceRepository: MunicipalitySourceRepository;
  contextDiscoveryService: ContextDiscoveryService;
  chmuService: ChmuService;
}

type NewKnowledgeItem = Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">;

function buildKnowledgeItems(
  context: MunicipalityContext,
  municipalityId: string,
  createdBy: string,
): NewKnowledgeItem[] {
  const items: NewKnowledgeItem[] = [];
  const base = {
    municipalityId,
    sourceType: "api" as const,
    sourceId: null,
    sourceUrl: context.sourceUrl,
    contentHash: null,
    date: null,
    dateEnd: null,
    confidence: 0.8,
    verified: false,
    relevance: 0.5,
    metadata: { source: "wikipedia" },
    createdBy,
  };

  // Summary as a general fact
  if (context.summary) {
    items.push({
      ...base,
      title: "Poloha a charakter obce",
      content: context.summary,
      type: "fact",
      category: "geography",
      tags: ["poloha", "wikipedie"],
    });
  }

  // Elevation
  if (context.elevation) {
    items.push({
      ...base,
      title: "Nadmořská výška",
      content: context.elevation,
      type: "fact",
      category: "geography",
      tags: ["nadmořská-výška", "wikipedie"],
    });
  }

  // Transport routes
  for (const route of context.transportRoutes) {
    items.push({
      ...base,
      title: `Dopravní trasa: ${route.name}`,
      content: route.description ?? `${route.type}: ${route.name}`,
      type: "transport",
      category: "transport",
      tags: ["doprava", route.type, "wikipedie"],
    });
  }

  // Water bodies
  for (const water of context.waterBodies) {
    items.push({
      ...base,
      title: `Vodní tok: ${water.name}`,
      content: water.description ?? `${water.type}: ${water.name}`,
      type: "fact",
      category: "geography",
      tags: ["vodní-tok", water.type, "wikipedie"],
    });
  }

  // Nature areas
  for (const area of context.natureAreas) {
    items.push({
      ...base,
      title: `Chráněné území: ${area.name}`,
      content: `${area.type} — vztah k obci: ${area.relation}`,
      type: "fact",
      category: "nature",
      tags: ["příroda", area.type, "wikipedie"],
    });
  }

  // Landmarks
  for (const landmark of context.landmarks) {
    items.push({
      ...base,
      title: `Pamětihodnost: ${landmark.name}`,
      content: landmark.description ?? `${landmark.type}: ${landmark.name}`,
      type: "fact",
      category: "culture",
      tags: ["pamětihodnost", landmark.type, "wikipedie"],
    });
  }

  // Additional facts
  for (const fact of context.additionalFacts) {
    items.push({
      ...base,
      title: fact.length > 80 ? fact.slice(0, 77) + "..." : fact,
      content: fact,
      type: "fact",
      category: "other",
      tags: ["wikipedie"],
    });
  }

  return items;
}

export async function discoverMunicipalityContext(
  deps: Dependencies,
  municipalityId: string,
  createdBy: string,
): Promise<void> {
  const municipality =
    await deps.municipalityRepository.findById(municipalityId);
  if (!municipality) return;

  const modelId = municipality.aiModelId ?? DEFAULT_AI_MODEL_ID;

  try {
    await deps.municipalityRepository.update(municipalityId, {
      contextDiscoveryStep: "fetching",
      contextDiscoveryDetail: null,
    });

    const context = await deps.contextDiscoveryService.discoverContext(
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
        console.log(
          `[discoverMunicipalityContext] lookup result: ${JSON.stringify(codes)}`,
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

    // Create knowledge items from discovered context
    const items = buildKnowledgeItems(context, municipalityId, createdBy);
    if (items.length > 0) {
      await deps.municipalityRepository.update(municipalityId, {
        contextDiscoveryStep: "saving",
        contextDiscoveryDetail: `Ukládám ${items.length} znalostí`,
      });
      await deps.knowledgeItemRepository.createMany(items);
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

    // Done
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
