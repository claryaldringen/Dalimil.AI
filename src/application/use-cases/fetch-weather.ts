import { createHash } from "crypto";
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import type { MunicipalitySourceRepository } from "@/domain/repositories/municipality-source-repository";
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type { UserRepository } from "@/domain/repositories/user-repository";
import type { ChmuService } from "@/domain/services/chmu-service";
import type { KnowledgeItem } from "@/domain/entities";

interface FetchWeatherDeps {
  municipalityRepository: MunicipalityRepository;
  municipalitySourceRepository: MunicipalitySourceRepository;
  knowledgeItemRepository: KnowledgeItemRepository;
  userRepository: UserRepository;
  chmuService: ChmuService;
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

function computeWeatherHash(
  stationId: string,
  year: number,
  month: number,
): string {
  return createHash("sha256")
    .update(
      `chmu_weather:${stationId}:${year}-${String(month).padStart(2, "0")}`,
    )
    .digest("hex");
}

export interface FetchWeatherResult {
  created: number;
  skipped: number;
}

export async function fetchWeather(
  deps: FetchWeatherDeps,
  municipalityId: string,
  year: number,
  months?: number[], // defaults to all 12
): Promise<FetchWeatherResult> {
  const municipality =
    await deps.municipalityRepository.findById(municipalityId);
  if (!municipality) throw new Error("Municipality not found");

  // Get weather source config
  const source =
    await deps.municipalitySourceRepository.findByMunicipalityAndAdapter(
      municipalityId,
      "chmu_weather",
    );
  if (!source) throw new Error("ČHMÚ weather source not configured");

  const config = source.config as { stationId: string; stationName: string };
  if (!config.stationId) throw new Error("No weather station configured");

  // Find a user to attribute items to
  const users = await deps.userRepository.findByMunicipality(municipalityId);
  const createdBy = users[0]?.id;
  if (!createdBy) throw new Error("No user found to attribute items to");

  const monthsToFetch = months ?? Array.from({ length: 12 }, (_, i) => i + 1);
  let created = 0;
  let skipped = 0;

  for (const month of monthsToFetch) {
    const hash = computeWeatherHash(config.stationId, year, month);

    // Check for existing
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
      observations = await deps.chmuService.fetchDailyWeather(
        config.stationId,
        year,
        month,
      );
    } catch {
      continue; // Skip months with no data
    }

    if (observations.length === 0) continue;

    // Compute monthly summary
    const temps = observations.filter((o) => o.element === "T");
    const maxTemps = observations.filter((o) => o.element === "TMA");
    const minTemps = observations.filter((o) => o.element === "TMI");
    const precip = observations.filter((o) => o.element === "SRA");
    const snow = observations.filter((o) => o.element === "SNO");
    const windGusts = observations.filter((o) => o.element === "Fmax");

    const avg = (arr: number[]) =>
      arr.length
        ? Math.round((arr.reduce((a, b) => a + b, 0) / arr.length) * 10) / 10
        : null;
    const max = (arr: { value: number; date: string }[]) =>
      arr.length ? arr.reduce((a, b) => (b.value > a.value ? b : a)) : null;
    const min = (arr: { value: number; date: string }[]) =>
      arr.length ? arr.reduce((a, b) => (b.value < a.value ? b : a)) : null;

    const avgTemp = avg(temps.map((o) => o.value));
    const maxTempEntry = max(
      maxTemps.map((o) => ({ value: o.value, date: o.date })),
    );
    const minTempEntry = min(
      minTemps.map((o) => ({ value: o.value, date: o.date })),
    );
    const totalPrecip = precip.length
      ? Math.round(precip.reduce((s, o) => s + o.value, 0) * 10) / 10
      : null;
    const maxSnow = snow.length ? Math.max(...snow.map((o) => o.value)) : null;
    const maxGust = max(
      windGusts.map((o) => ({ value: o.value, date: o.date })),
    );

    // Build content text
    const parts: string[] = [];
    if (avgTemp !== null) {
      let tempText = `Průměrná teplota ${avgTemp}°C`;
      if (minTempEntry)
        tempText += ` (min ${minTempEntry.value}°C dne ${formatCzDate(minTempEntry.date)})`;
      if (maxTempEntry)
        tempText += `, max ${maxTempEntry.value}°C dne ${formatCzDate(maxTempEntry.date)}`;
      parts.push(tempText + ".");
    }
    if (totalPrecip !== null) parts.push(`Celkové srážky ${totalPrecip} mm.`);
    if (maxSnow !== null && maxSnow > 0)
      parts.push(`Sněhová pokrývka max ${maxSnow} cm.`);
    if (maxGust) parts.push(`Maximální náraz větru ${maxGust.value} m/s.`);

    const mm = String(month).padStart(2, "0");
    const lastDay = new Date(year, month, 0).getDate();

    const item: Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt"> = {
      municipalityId,
      title: `Počasí ${MONTH_NAMES[month - 1]} ${year} — ${municipality.name}`,
      content: parts.join(" ") || null,
      type: "weather",
      category: "pocasi",
      sourceType: "api",
      sourceId: source.id,
      sourceUrl: `https://opendata.chmi.cz/meteorology/climate/`,
      contentHash: hash,
      date: new Date(`${year}-${mm}-01`),
      dateEnd: new Date(`${year}-${mm}-${lastDay}`),
      confidence: 0.95,
      verified: false,
      relevance: 0.8,
      tags: ["pocasi", MONTH_NAMES[month - 1], String(year)],
      metadata: {
        stationId: config.stationId,
        stationName: config.stationName,
        ...(avgTemp !== null && { avgTemp }),
        ...(minTempEntry && {
          minTemp: minTempEntry.value,
          minTempDate: minTempEntry.date,
        }),
        ...(maxTempEntry && {
          maxTemp: maxTempEntry.value,
          maxTempDate: maxTempEntry.date,
        }),
        ...(totalPrecip !== null && { totalPrecipitation: totalPrecip }),
        ...(maxSnow !== null && { maxSnowDepth: maxSnow }),
        ...(maxGust && { maxWindGust: maxGust.value }),
      },
      createdBy,
    };

    await deps.knowledgeItemRepository.create(item);
    created++;
  }

  // Update lastFetchAt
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
