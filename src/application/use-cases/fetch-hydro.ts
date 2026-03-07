import { createHash } from "crypto";
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import type { MunicipalitySourceRepository } from "@/domain/repositories/municipality-source-repository";
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type { UserRepository } from "@/domain/repositories/user-repository";
import type { ChmuService, HydroStation } from "@/domain/services/chmu-service";
import type { KnowledgeItem } from "@/domain/entities";

interface FetchHydroDeps {
  municipalityRepository: MunicipalityRepository;
  municipalitySourceRepository: MunicipalitySourceRepository;
  knowledgeItemRepository: KnowledgeItemRepository;
  userRepository: UserRepository;
  chmuService: ChmuService;
}

interface HydroStationConfig {
  stationId: string;
  stationName: string;
  streamName: string;
}

const MONTH_NAMES = [
  "leden",
  "únor",
  "březen",
  "duben",
  "květen",
  "červen",
  "červenec",
  "srpen",
  "září",
  "říjen",
  "listopad",
  "prosinec",
];

function computeHydroHash(
  stationId: string,
  year: number,
  month: number,
): string {
  return createHash("sha256")
    .update(`chmu_hydro:${stationId}:${year}-${String(month).padStart(2, "0")}`)
    .digest("hex");
}

export interface FetchHydroResult {
  created: number;
  skipped: number;
}

export async function fetchHydro(
  deps: FetchHydroDeps,
  municipalityId: string,
  year: number,
  months?: number[],
): Promise<FetchHydroResult> {
  const municipality =
    await deps.municipalityRepository.findById(municipalityId);
  if (!municipality) throw new Error("Municipality not found");

  const source =
    await deps.municipalitySourceRepository.findByMunicipalityAndAdapter(
      municipalityId,
      "chmu_hydro",
    );
  if (!source) throw new Error("ČHMÚ hydro source not configured");

  const config = source.config as { stations: HydroStationConfig[] };
  if (!config.stations?.length) throw new Error("No hydro stations configured");

  const users = await deps.userRepository.findByMunicipality(municipalityId);
  const createdBy = users[0]?.id;
  if (!createdBy) throw new Error("No user found to attribute items to");

  // Fetch hydro station metadata for SPA thresholds
  let allHydroStations: HydroStation[] = [];
  try {
    allHydroStations = await deps.chmuService.fetchHydroStations();
  } catch {
    // Continue without thresholds
  }

  const monthsToFetch = months ?? Array.from({ length: 12 }, (_, i) => i + 1);
  let created = 0;
  let skipped = 0;

  for (const stationCfg of config.stations) {
    const stationMeta = allHydroStations.find(
      (s) => s.id === stationCfg.stationId,
    );

    for (const month of monthsToFetch) {
      const hash = computeHydroHash(stationCfg.stationId, year, month);

      const existing = await deps.knowledgeItemRepository.findByContentHash(
        municipalityId,
        hash,
      );
      if (existing) {
        skipped++;
        continue;
      }

      let observations;
      try {
        observations = await deps.chmuService.fetchDailyHydro(
          stationCfg.stationId,
          year,
          month,
        );
      } catch {
        continue;
      }

      if (observations.length === 0) continue;

      const levels = observations
        .filter((o) => o.level !== null)
        .map((o) => ({ value: o.level!, date: o.date }));
      const discharges = observations
        .filter((o) => o.discharge !== null)
        .map((o) => ({ value: o.discharge!, date: o.date }));

      const avgLevel = levels.length
        ? Math.round(levels.reduce((s, o) => s + o.value, 0) / levels.length)
        : null;
      const maxLevelEntry = levels.length
        ? levels.reduce((a, b) => (b.value > a.value ? b : a))
        : null;
      const minLevelEntry = levels.length
        ? levels.reduce((a, b) => (b.value < a.value ? b : a))
        : null;
      const avgDischarge = discharges.length
        ? Math.round(
            (discharges.reduce((s, o) => s + o.value, 0) / discharges.length) *
              100,
          ) / 100
        : null;
      const maxDischargeEntry = discharges.length
        ? discharges.reduce((a, b) => (b.value > a.value ? b : a))
        : null;

      // Detect flood warnings
      const floodWarnings: { date: string; level: number }[] = [];
      if (stationMeta) {
        for (const obs of levels) {
          if (stationMeta.spa3h && obs.value >= stationMeta.spa3h) {
            floodWarnings.push({ date: obs.date, level: 3 });
          } else if (stationMeta.spa2h && obs.value >= stationMeta.spa2h) {
            floodWarnings.push({ date: obs.date, level: 2 });
          } else if (stationMeta.spa1h && obs.value >= stationMeta.spa1h) {
            floodWarnings.push({ date: obs.date, level: 1 });
          }
        }
      }

      // Build content
      const parts: string[] = [];
      if (avgLevel !== null) parts.push(`Průměrná hladina ${avgLevel} cm`);
      if (avgDischarge !== null) parts.push(`průtok ${avgDischarge} m³/s`);
      if (maxLevelEntry) {
        let maxText = `Maximum ${maxLevelEntry.value} cm dne ${formatCzDate(maxLevelEntry.date)}`;
        const maxWarning = floodWarnings.find(
          (w) => w.date === maxLevelEntry.date,
        );
        if (maxWarning) maxText += ` (${maxWarning.level}. SPA)`;
        parts.push(maxText);
      }
      if (minLevelEntry) {
        parts.push(
          `Minimum ${minLevelEntry.value} cm dne ${formatCzDate(minLevelEntry.date)}`,
        );
      }

      const mm = String(month).padStart(2, "0");
      const lastDay = new Date(year, month, 0).getDate();

      const item: Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt"> = {
        municipalityId,
        title: `Vodní stav ${stationCfg.streamName} u ${stationCfg.stationName} — ${MONTH_NAMES[month - 1]} ${year}`,
        content: parts.join(". ") + "." || null,
        type: "weather",
        category: "vodni_stavy",
        sourceType: "api",
        sourceId: source.id,
        sourceUrl: `https://opendata.chmi.cz/hydrology/`,
        contentHash: hash,
        date: new Date(`${year}-${mm}-01`),
        dateEnd: new Date(`${year}-${mm}-${lastDay}`),
        confidence: 0.95,
        verified: false,
        relevance: 0.8,
        tags: [
          "vodni_stavy",
          MONTH_NAMES[month - 1],
          String(year),
          stationCfg.streamName.toLowerCase(),
        ],
        metadata: {
          stationId: stationCfg.stationId,
          stationName: stationCfg.stationName,
          streamName: stationCfg.streamName,
          ...(avgLevel !== null && { avgLevel }),
          ...(minLevelEntry && {
            minLevel: minLevelEntry.value,
            minLevelDate: minLevelEntry.date,
          }),
          ...(maxLevelEntry && {
            maxLevel: maxLevelEntry.value,
            maxLevelDate: maxLevelEntry.date,
          }),
          ...(avgDischarge !== null && { avgDischarge }),
          ...(maxDischargeEntry && { maxDischarge: maxDischargeEntry.value }),
          ...(floodWarnings.length > 0 && { floodWarnings }),
        },
        createdBy,
      };

      await deps.knowledgeItemRepository.create(item);
      created++;
    }
  }

  await deps.municipalitySourceRepository.update(source.id, {
    lastFetchAt: new Date(),
    lastError: null,
  });

  return { created, skipped };
}

function formatCzDate(isoDate: string): string {
  const d = new Date(isoDate);
  return `${d.getDate()}.${d.getMonth() + 1}.`;
}
