import type { MunicipalitySourceRepository } from "@/domain/repositories/municipality-source-repository";
import type {
  ChmuService,
  WeatherObservation,
  MeteoStation,
} from "@/domain/services/chmu-service";
import type { Municipality } from "@/domain/entities";
import {
  SourceUnavailableError,
  type PublicDataEntry,
} from "../public-data/types";

interface ReadWeatherDeps {
  chmuService: ChmuService;
  municipalitySourceRepository: MunicipalitySourceRepository;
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
const ALL_MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

/** Temperature elements that distinguish a climate station from precipitation-only. */
const TEMP_ELEMENTS = new Set(["T", "TMA", "TMI"]);
/** Max stations to probe when looking for one with temperature data. */
const MAX_STATION_PROBES = 5;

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
): Promise<MeteoStation | null> {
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
        return station;
      }
    } catch {
      // Station has no data for this year, skip
    }
  }
  return null;
}

interface StationConfig {
  stationId: string;
  stationName?: string;
}

/** Kilometres between two points (haversine). */
function distanceKm(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
): number {
  const toRad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toRad;
  const dLon = (b.lon - a.lon) * toRad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * toRad) * Math.cos(b.lat * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/**
 * "ČHMÚ Křivoklát, 3,9 km od obce" – where the readings come from, so the
 * writer and Dalimil can say so: the municipality's weather is measured at a
 * station, not in the municipality itself.
 */
function stationLabel(
  station: { name: string; lat?: number; lon?: number },
  place: { lat?: number; lon?: number },
): string {
  const label = `ČHMÚ ${station.name}`;
  if (
    station.lat == null ||
    station.lon == null ||
    place.lat == null ||
    place.lon == null
  ) {
    return label;
  }
  const km = distanceKm(
    { lat: place.lat, lon: place.lon },
    { lat: station.lat, lon: station.lon },
  );
  return `${label}, ${km.toFixed(1).replace(".", ",")} km od obce`;
}

/** What the writer is told when the municipality has no station. */
const NO_WEATHER_STATION = "obec nemá stanici ČHMÚ";

/**
 * The municipality's weather station: the chosen one, or else the nearest
 * one, which is saved as the municipality's choice. Without one – none
 * chosen on purpose, no location to look for one, or none on ČHMÚ's list –
 * the weather is unavailable, which is not an outage; a list that cannot be
 * downloaded is one.
 */
async function weatherStation(
  deps: ReadWeatherDeps,
  municipality: { id: string; context?: unknown },
): Promise<StationConfig> {
  const source =
    await deps.municipalitySourceRepository.findByMunicipalityAndAdapter(
      municipality.id,
      "chmu_weather",
    );
  const config = source?.config as Partial<StationConfig> | undefined;
  if (source && config?.stationId) {
    return { stationId: config.stationId, stationName: config.stationName };
  }
  if (source) throw new SourceUnavailableError(NO_WEATHER_STATION);

  const { lat, lon } = (municipality.context ?? {}) as {
    lat?: number;
    lon?: number;
  };
  if (lat == null || lon == null) {
    throw new SourceUnavailableError(NO_WEATHER_STATION);
  }
  const nearest = await deps.chmuService.findNearestMeteoStation(lat, lon);
  if (!nearest) throw new SourceUnavailableError(NO_WEATHER_STATION);

  const chosen = { stationId: nearest.id, stationName: nearest.name };
  await deps.municipalitySourceRepository.create({
    municipalityId: municipality.id,
    adapterId: "chmu_weather",
    enabled: true,
    config: chosen,
    schedule: null,
    lastFetchAt: null,
    lastError: null,
  });
  return chosen;
}

/** The monthly weather summaries of the year from the municipality's station. */
async function readWeatherMonths(
  chmuService: ChmuService,
  municipality: { name: string; context?: unknown },
  config: StationConfig,
  year: number,
  tally: { failed: number; answered: number },
): Promise<PublicDataEntry[]> {
  const readings: PublicDataEntry[] = [];
  const place = (municipality.context ?? {}) as { lat?: number; lon?: number };

  // The station list names and places the station. Without it the setting
  // still names it; only the search for a station that measures the
  // temperature cannot do without it.
  const stationList = (async () => chmuService.fetchMeteoStations())();
  const baseStation = await stationList.then(
    (all) => all.find((s) => s.id === config.stationId) ?? null,
    () => null,
  );
  const measuredAt = baseStation
    ? stationLabel(baseStation, place)
    : config.stationName
      ? stationLabel({ name: config.stationName }, place)
      : null;

  // Discover supplementary climate station if primary lacks temperature
  let climateStation: MeteoStation | null = null;

  for (const month of ALL_MONTHS) {
    // Fetch from configured station
    let observations: WeatherObservation[] = [];
    try {
      observations = await chmuService.fetchDailyWeather(
        config.stationId,
        year,
        month,
      );
    } catch (err) {
      tally.failed += 1;
      console.warn(
        `[weather] Failed to fetch ${year}-${String(month).padStart(2, "0")} for station ${config.stationId}:`,
        err instanceof Error ? err.message : err,
      );
      continue;
    }

    tally.answered += 1;
    if (observations.length === 0) continue;

    // Auto-discover climate station on first month if primary lacks temperature
    const hasTemp = observations.some((o) => TEMP_ELEMENTS.has(o.element));
    if (!hasTemp && climateStation === null && month === ALL_MONTHS[0]) {
      // The search needs the station list: a list that is down fails the read
      await stationList;
      if (baseStation) {
        const found = await findClimateStation(
          chmuService,
          baseStation,
          year,
          config.stationId,
        );
        if (found) climateStation = found;
      }
    }

    // Merge temperature data from climate station if available
    let temperatureFrom: MeteoStation | null = null;
    if (!hasTemp && climateStation) {
      try {
        const tempObs = await chmuService.fetchDailyWeather(
          climateStation.id,
          year,
          month,
        );
        // Only merge temperature-related elements
        const tempData = tempObs.filter((o) => TEMP_ELEMENTS.has(o.element));
        observations.push(...tempData);
        if (tempData.length > 0) temperatureFrom = climateStation;
      } catch {
        // Climate station failed for this month, continue with precipitation only
      }
    }

    // Compute monthly summary
    const summary = computeMonthlySummary(observations);

    // Build content text
    const parts: string[] = [];
    if (measuredAt) parts.push(`Měřeno na stanici ${measuredAt}.`);
    if (temperatureFrom) {
      parts.push(`Teplota ze stanice ${stationLabel(temperatureFrom, place)}.`);
    }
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

    readings.push({
      source: "weather",
      title: `Počasí ${MONTH_NAMES[month - 1]} ${year} – ${municipality.name}`,
      content: parts.join(" "),
      type: "weather",
      category: "pocasi",
      sourceUrl: `https://opendata.chmi.cz/meteorology/climate/`,
      date: new Date(`${year}-${mm}-01`),
      dateEnd: new Date(`${year}-${mm}-${lastDay}`),
      tags: ["pocasi", MONTH_NAMES[month - 1], String(year)],
    });
  }
  return readings;
}

/**
 * The municipality's weather month by month, from its ČHMÚ station. Throws
 * when nothing came back because every month's download failed.
 */
export async function readWeather(
  deps: ReadWeatherDeps,
  municipality: Municipality,
  year: number,
): Promise<PublicDataEntry[]> {
  const config = await weatherStation(deps, municipality);
  const tally = { failed: 0, answered: 0 };
  const readings = await readWeatherMonths(
    deps.chmuService,
    municipality,
    config,
    year,
    tally,
  );
  if (readings.length === 0 && tally.failed > 0 && tally.answered === 0) {
    throw new Error("ČHMÚ teď nevrací data");
  }
  return readings;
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
