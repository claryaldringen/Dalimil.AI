import type { MunicipalitySourceRepository } from "@/domain/repositories/municipality-source-repository";
import type {
  ChmuService,
  WeatherObservation,
  MeteoStation,
} from "@/domain/services/chmu-service";
import type { Municipality } from "@/domain/entities";
import {
  MONTH_NAMES,
  distanceFromMunicipality,
} from "../public-data/chmu-readings";
import { isNotPublished } from "../public-data/not-published";
import {
  SourceUnavailableError,
  type PublicDataEntry,
} from "../public-data/types";

interface ReadWeatherDeps {
  chmuService: ChmuService;
  municipalitySourceRepository: MunicipalitySourceRepository;
}

const ALL_MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

/** Temperature elements that distinguish a climate station from precipitation-only. */
const TEMP_ELEMENTS = new Set(["T", "TMA", "TMI"]);
/** Max stations to probe when looking for one with temperature data. */
const MAX_STATION_PROBES = 5;

/** What the writer is told when the temperature could not be downloaded. */
const NO_TEMPERATURE_NOW = "ČHMÚ teď nevrací teplotu z okolní stanice";

/** A station near that measured the month's temperature. */
interface ClimateStation {
  station: MeteoStation;
  /** The month's temperature readings there. */
  temperature: WeatherObservation[];
  /**
   * Every station closer to the base answered: it is the nearest that
   * measures the temperature, and can be remembered. A station that could
   * not be asked might be nearer.
   */
  nearest: boolean;
}

/**
 * Find the nearest climate station that has temperature data (T/TMA/TMI).
 * Probes up to MAX_STATION_PROBES nearby stations (other than `excluded`)
 * by fetching the month and checking if temperature elements are present.
 * A station that could not be asked may be the one: when none had the
 * temperature and one could not be asked, the search fails (an outage,
 * tried again), so the weather does not lose its temperature silently.
 * Only when every station answered without it – a station without data
 * for the year (404) answers too – is there none.
 */
async function findClimateStation(
  chmuService: ChmuService,
  stations: MeteoStation[],
  baseStation: MeteoStation,
  year: number,
  month: number,
  excluded?: string,
): Promise<ClimateStation | null> {
  // Sort by distance from base station (Haversine approximation via lat/lon diff)
  const candidates = stations
    .filter((s) => s.id !== baseStation.id && s.id !== excluded)
    .map((s) => ({
      station: s,
      dist:
        Math.abs(s.lat - baseStation.lat) + Math.abs(s.lon - baseStation.lon),
    }))
    .sort((a, b) => a.dist - b.dist)
    .slice(0, MAX_STATION_PROBES);

  let unanswered: unknown = undefined;
  for (const { station } of candidates) {
    let observations: WeatherObservation[];
    try {
      observations = await chmuService.fetchDailyWeather(
        station.id,
        year,
        month,
      );
    } catch (e) {
      if (!isNotPublished(e)) unanswered ??= e;
      continue;
    }
    const temperature = observations.filter((o) =>
      TEMP_ELEMENTS.has(o.element),
    );
    if (temperature.length > 0) {
      console.log(
        `[weather] Auto-discovered climate station: ${station.name} (${station.id})`,
      );
      return { station, temperature, nearest: unanswered === undefined };
    }
  }
  if (unanswered !== undefined) {
    console.warn(
      `[weather] Could not ask a station near ${baseStation.name} for the temperature:`,
      unanswered instanceof Error ? unanswered.message : unanswered,
    );
    throw new Error(NO_TEMPERATURE_NOW);
  }
  return null;
}

interface StationConfig {
  stationId: string;
  stationName?: string;
  /**
   * The station near that measures the temperature when this one does not,
   * found once and used by later reads without looking again – unless it
   * has no temperature for their year.
   */
  temperatureStationId?: string;
  temperatureStationName?: string;
}

/** A station the temperature is taken from, placed when the list knows it. */
type TemperatureStation = {
  id: string;
  name: string;
  lat?: number;
  lon?: number;
};

/**
 * "ČHMÚ Křivoklát, 3,9 km od obce" – where the readings come from, so the
 * writer and Dalimil can say so: the municipality's weather is measured at a
 * station, not in the municipality itself.
 */
function stationLabel(
  station: { name: string; lat?: number; lon?: number },
  place: { lat?: number; lon?: number },
): string {
  return `ČHMÚ ${station.name}${distanceFromMunicipality(station, place)}`;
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
    return { ...config, stationId: config.stationId };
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

/**
 * Saves the station that measures the temperature in the municipality's
 * weather setting – only while the setting still has the station it was
 * found for (another one may have been chosen meanwhile), in one statement.
 * Not saving it costs the next read only the search.
 */
async function rememberTemperatureStation(
  repository: MunicipalitySourceRepository,
  municipalityId: string,
  stationId: string,
  found: MeteoStation,
): Promise<void> {
  try {
    await repository.mergeConfigIf(
      municipalityId,
      "chmu_weather",
      { key: "stationId", value: stationId },
      { temperatureStationId: found.id, temperatureStationName: found.name },
    );
  } catch (e) {
    console.warn(
      "[weather] Could not remember the temperature station:",
      e instanceof Error ? e.message : e,
    );
  }
}

/**
 * The month's temperature from the station near. A download that fails
 * fails the read (the month would lose its temperature silently); a
 * station without data for the month (404) gives none.
 */
async function monthTemperature(
  chmuService: ChmuService,
  station: TemperatureStation,
  year: number,
  month: number,
): Promise<WeatherObservation[]> {
  try {
    const observations = await chmuService.fetchDailyWeather(
      station.id,
      year,
      month,
    );
    return observations.filter((o) => TEMP_ELEMENTS.has(o.element));
  } catch (e) {
    if (isNotPublished(e)) return [];
    console.warn(
      `[weather] Failed to fetch the temperature ${year}-${String(month).padStart(2, "0")} from station ${station.id}:`,
      e instanceof Error ? e.message : e,
    );
    throw new Error(NO_TEMPERATURE_NOW);
  }
}

/** The monthly weather summaries of the year from the municipality's station. */
async function readWeatherMonths(
  deps: ReadWeatherDeps,
  municipality: { id: string; name: string; context?: unknown },
  config: StationConfig,
  year: number,
  tally: { failed: number; answered: number },
): Promise<PublicDataEntry[]> {
  const { chmuService } = deps;
  const readings: PublicDataEntry[] = [];
  const place = (municipality.context ?? {}) as { lat?: number; lon?: number };

  // The station list names and places the stations. Without it the setting
  // still names them; only the search for a station that measures the
  // temperature cannot do without it.
  const stationList = (async () => chmuService.fetchMeteoStations())();
  const listed = await stationList.then(
    (all) => all,
    () => null,
  );
  const findListed = (id: string) => listed?.find((s) => s.id === id) ?? null;
  const baseStation = findListed(config.stationId);
  const measuredAt = baseStation
    ? stationLabel(baseStation, place)
    : config.stationName
      ? stationLabel({ name: config.stationName }, place)
      : null;

  // The station the temperature comes from when the municipality's does not
  // measure it: the remembered one, or one looked for on the first month
  // that lacks it – also when the remembered one has given no temperature
  // of the year yet. Looked for once a read.
  let temperatureStation: TemperatureStation | null =
    config.temperatureStationId
      ? {
          name: config.temperatureStationName ?? config.temperatureStationId,
          ...findListed(config.temperatureStationId),
          id: config.temperatureStationId,
        }
      : null;
  let searched = false;
  let temperatureGiven = false;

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

    let temperatureFrom: TemperatureStation | null = null;
    const hasTemp = observations.some((o) => TEMP_ELEMENTS.has(o.element));
    if (!hasTemp) {
      let temperature = temperatureStation
        ? await monthTemperature(chmuService, temperatureStation, year, month)
        : [];
      // A remembered station with a month's gap keeps its place; one that
      // has no temperature of the year is replaced for the read.
      if (temperature.length === 0 && !searched && !temperatureGiven) {
        searched = true;
        // The search needs the station list: a list that is down fails the read
        const all = await stationList;
        const found = baseStation
          ? await findClimateStation(
              chmuService,
              all,
              baseStation,
              year,
              month,
              temperatureStation?.id,
            )
          : null;
        if (found) {
          if (found.nearest) {
            await rememberTemperatureStation(
              deps.municipalitySourceRepository,
              municipality.id,
              config.stationId,
              found.station,
            );
          }
          temperatureStation = found.station;
          temperature = found.temperature;
        }
      }
      observations.push(...temperature);
      if (temperature.length > 0) {
        temperatureGiven = true;
        temperatureFrom = temperatureStation;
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
 * when nothing came back because every month's download failed, and when
 * the temperature from a station near could not be downloaded.
 */
export async function readWeather(
  deps: ReadWeatherDeps,
  municipality: Municipality,
  year: number,
): Promise<PublicDataEntry[]> {
  const config = await weatherStation(deps, municipality);
  const tally = { failed: 0, answered: 0 };
  const readings = await readWeatherMonths(
    deps,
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
