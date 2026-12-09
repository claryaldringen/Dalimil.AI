import { createHash } from "crypto";
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import type { MunicipalitySourceRepository } from "@/domain/repositories/municipality-source-repository";
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type { UserRepository } from "@/domain/repositories/user-repository";
import type {
  ChmuService,
  WeatherObservation,
  MeteoStation,
} from "@/domain/services/chmu-service";
import type { KnowledgeItem, MunicipalitySource } from "@/domain/entities";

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

/** Temperature elements that distinguish a climate station from precipitation-only. */
const TEMP_ELEMENTS = new Set(["T", "TMA", "TMI"]);
/** Max stations to probe when looking for one with temperature data. */
const MAX_STATION_PROBES = 5;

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

/**
 * Find the nearest climate station that has temperature data (T/TMA/TMI).
 * Probes up to MAX_STATION_PROBES nearby stations by fetching one month
 * and checking if temperature elements are present.
 */
async function findClimateStation(
  chmuService: ChmuService,
  baseStation: MeteoStation,
  year: number,
  excludeId: string,
): Promise<{ station: MeteoStation; stationName: string } | null> {
  const allStations = await chmuService.fetchMeteoStations();

  // Sort by distance from base station (Haversine approximation via lat/lon diff)
  const candidates = allStations
    .filter((s) => s.id !== excludeId)
    .map((s) => ({
      station: s,
      dist:
        Math.abs(s.lat - baseStation.lat) + Math.abs(s.lon - baseStation.lon),
    }))
    .sort((a, b) => a.dist - b.dist)
    .slice(0, MAX_STATION_PROBES);

  for (const { station } of candidates) {
    try {
      const obs = await chmuService.fetchDailyWeather(station.id, year, 1);
      const hasTemp = obs.some((o) => TEMP_ELEMENTS.has(o.element));
      if (hasTemp) {
        console.log(
          `[weather] Auto-discovered climate station: ${station.name} (${station.id})`,
        );
        return { station, stationName: station.name };
      }
    } catch {
      // Station has no data for this year, skip
    }
  }
  return null;
}

/** Shown to the user (and Dalimil) when the weather cannot be fetched. */
const NO_WEATHER_STATION =
  "K obci se nepodařilo najít meteorologickou stanici ČHMÚ, počasí proto chybí.";

/**
 * The municipality's weather station: the chosen one, or else the nearest
 * one, which is saved as the municipality's choice.
 */
async function weatherStation(
  deps: FetchWeatherDeps,
  municipality: { id: string; context?: unknown },
): Promise<{
  source: MunicipalitySource;
  config: { stationId: string; stationName?: string };
}> {
  const source =
    await deps.municipalitySourceRepository.findByMunicipalityAndAdapter(
      municipality.id,
      "chmu_weather",
    );
  const config = source?.config as
    | { stationId?: string; stationName?: string }
    | undefined;
  if (source && config?.stationId) {
    return {
      source,
      config: { stationId: config.stationId, stationName: config.stationName },
    };
  }
  if (source) throw new Error(NO_WEATHER_STATION);

  const { lat, lon } = (municipality.context ?? {}) as {
    lat?: number;
    lon?: number;
  };
  if (lat == null || lon == null) throw new Error(NO_WEATHER_STATION);
  const nearest = await deps.chmuService
    .findNearestMeteoStation(lat, lon)
    .catch((e: unknown) => {
      console.error("[weather] nearest station lookup failed:", e);
      return null;
    });
  if (!nearest) throw new Error(NO_WEATHER_STATION);

  const chosen = { stationId: nearest.id, stationName: nearest.name };
  const created = await deps.municipalitySourceRepository.create({
    municipalityId: municipality.id,
    adapterId: "chmu_weather",
    enabled: true,
    config: chosen,
    schedule: null,
    lastFetchAt: null,
    lastError: null,
  });
  return { source: created, config: chosen };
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

  const { source, config } = await weatherStation(deps, municipality);

  // Find a user to attribute items to
  const users = await deps.userRepository.findByMunicipality(municipalityId);
  const createdBy = users[0]?.id;
  if (!createdBy) throw new Error("No user found to attribute items to");

  const monthsToFetch = months ?? Array.from({ length: 12 }, (_, i) => i + 1);
  let created = 0;
  let skipped = 0;

  // Discover supplementary climate station if primary lacks temperature
  let climateStationId: string | null = null;
  let climateStationName: string | null = null;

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

    // Fetch from configured station
    let observations: WeatherObservation[] = [];
    try {
      observations = await deps.chmuService.fetchDailyWeather(
        config.stationId,
        year,
        month,
      );
    } catch (err) {
      console.warn(
        `[weather] Failed to fetch ${year}-${String(month).padStart(2, "0")} for station ${config.stationId}:`,
        err instanceof Error ? err.message : err,
      );
      continue;
    }

    if (observations.length === 0) continue;

    // Auto-discover climate station on first month if primary lacks temperature
    const hasTemp = observations.some((o) => TEMP_ELEMENTS.has(o.element));
    if (!hasTemp && climateStationId === null && month === monthsToFetch[0]) {
      // Find station metadata for the configured station to get its coordinates
      const allStations = await deps.chmuService.fetchMeteoStations();
      const baseStation = allStations.find((s) => s.id === config.stationId);
      if (baseStation) {
        const found = await findClimateStation(
          deps.chmuService,
          baseStation,
          year,
          config.stationId,
        );
        if (found) {
          climateStationId = found.station.id;
          climateStationName = found.stationName;
        }
      }
    }

    // Merge temperature data from climate station if available
    if (!hasTemp && climateStationId) {
      try {
        const tempObs = await deps.chmuService.fetchDailyWeather(
          climateStationId,
          year,
          month,
        );
        // Only merge temperature-related elements
        const tempData = tempObs.filter((o) => TEMP_ELEMENTS.has(o.element));
        observations.push(...tempData);
      } catch {
        // Climate station failed for this month, continue with precipitation only
      }
    }

    // Compute monthly summary
    const summary = computeMonthlySummary(observations);

    // Build content text
    const parts: string[] = [];
    if (summary.avgTemp !== null) {
      let tempText = `Průměrná teplota ${summary.avgTemp}°C`;
      if (summary.minTempEntry)
        tempText += ` (min ${summary.minTempEntry.value}°C dne ${formatCzDate(summary.minTempEntry.date)})`;
      if (summary.maxTempEntry)
        tempText += `, max ${summary.maxTempEntry.value}°C dne ${formatCzDate(summary.maxTempEntry.date)}`;
      parts.push(tempText + ".");
    }
    if (summary.totalPrecip !== null)
      parts.push(`Celkové srážky ${summary.totalPrecip} mm.`);
    if (summary.maxSnow !== null && summary.maxSnow > 0)
      parts.push(`Sněhová pokrývka max ${summary.maxSnow} cm.`);
    if (summary.maxGust)
      parts.push(`Maximální náraz větru ${summary.maxGust.value} m/s.`);

    const mm = String(month).padStart(2, "0");
    const lastDay = new Date(year, month, 0).getDate();

    const stationLabel = climateStationId
      ? `${config.stationName} + ${climateStationName}`
      : config.stationName;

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
        ...(climateStationId && {
          climateStationId,
          climateStationName,
        }),
        ...(summary.avgTemp !== null && { avgTemp: summary.avgTemp }),
        ...(summary.minTempEntry && {
          minTemp: summary.minTempEntry.value,
          minTempDate: summary.minTempEntry.date,
        }),
        ...(summary.maxTempEntry && {
          maxTemp: summary.maxTempEntry.value,
          maxTempDate: summary.maxTempEntry.date,
        }),
        ...(summary.totalPrecip !== null && {
          totalPrecipitation: summary.totalPrecip,
        }),
        ...(summary.maxSnow !== null && { maxSnowDepth: summary.maxSnow }),
        ...(summary.maxGust && { maxWindGust: summary.maxGust.value }),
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

function computeMonthlySummary(observations: WeatherObservation[]) {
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
  const findMax = (arr: { value: number; date: string }[]) =>
    arr.length ? arr.reduce((a, b) => (b.value > a.value ? b : a)) : null;
  const findMin = (arr: { value: number; date: string }[]) =>
    arr.length ? arr.reduce((a, b) => (b.value < a.value ? b : a)) : null;

  return {
    avgTemp: avg(temps.map((o) => o.value)),
    maxTempEntry: findMax(
      maxTemps.map((o) => ({ value: o.value, date: o.date })),
    ),
    minTempEntry: findMin(
      minTemps.map((o) => ({ value: o.value, date: o.date })),
    ),
    totalPrecip: precip.length
      ? Math.round(precip.reduce((s, o) => s + o.value, 0) * 10) / 10
      : null,
    maxSnow: snow.length ? Math.max(...snow.map((o) => o.value)) : null,
    maxGust: findMax(windGusts.map((o) => ({ value: o.value, date: o.date }))),
  };
}

function formatCzDate(isoDate: string): string {
  const d = new Date(isoDate);
  return `${d.getDate()}.${d.getMonth() + 1}.`;
}
