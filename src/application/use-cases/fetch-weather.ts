import type { MunicipalitySourceRepository } from "@/domain/repositories/municipality-source-repository";
import type {
  ChmuService,
  MeasuredPeriod,
  MonthlyClimate,
  WeatherObservation,
  MeteoStation,
} from "@/domain/services/chmu-service";
import type { Municipality } from "@/domain/entities";
import {
  MONTH_NAMES,
  distanceFromMunicipality,
  distanceKm,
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
/** Max stations to ask, without ČHMÚ's metadata, for the temperature. */
const MAX_STATION_PROBES = 5;

/** What the writer is told when the temperature could not be downloaded. */
const NO_TEMPERATURE_NOW = "ČHMÚ teď nevrací teplotu z okolní stanice";

const DAY_MS = 24 * 60 * 60 * 1000;

/** A station near to take the temperature from, found for a read. */
interface FoundStation {
  station: MeteoStation;
  /**
   * It is the one to use for the year: by ČHMÚ's metadata the nearest that
   * measured the temperature all year, or – asked month by month – the
   * nearest that measures it while every closer station answered (one that
   * could not be asked might be nearer).
   */
  rememberable: boolean;
}

/**
 * How much of the year a station's periods of measuring the daily mean
 * temperature cover: all of it (gaps of up to a day aside), part, or none.
 */
function yearCoverage(
  periods: MeasuredPeriod[] | undefined,
  year: number,
): "all" | "part" | "none" {
  const start = Date.UTC(year, 0, 1);
  const end = Date.UTC(year + 1, 0, 1) - 1;
  const inYear = (periods ?? [])
    .map((p) => ({
      from: Date.parse(p.from),
      to: p.to === null ? Infinity : Date.parse(p.to),
    }))
    .filter((p) => p.from <= end && p.to >= start)
    .sort((a, b) => a.from - b.from);
  if (inYear.length === 0) return "none";
  let reached = start;
  for (const p of inYear) {
    if (p.from > reached + DAY_MS) return "part";
    reached = Math.max(reached, p.to);
  }
  return reached + DAY_MS >= end ? "all" : "part";
}

/**
 * The station near the municipality's one (other than `excluded`) to take
 * the temperature from, chosen by ČHMÚ's station metadata without
 * downloading any station's data: the nearest that measured the daily mean
 * temperature all year, else the nearest that measured it part of the year.
 * Metadata that cannot be downloaded fails the search (an outage, tried
 * again). Without metadata (404), or when it knows no station near that
 * measured the temperature in the year, the stations are asked instead.
 */
async function findTemperatureStation(
  chmuService: ChmuService,
  stations: MeteoStation[],
  baseStation: MeteoStation,
  year: number,
  month: number,
  excluded?: string,
): Promise<FoundStation | null> {
  const candidates = stations
    .filter((s) => s.id !== baseStation.id && s.id !== excluded)
    .map((station) => ({ station, km: distanceKm(baseStation, station) }))
    .sort((a, b) => a.km - b.km)
    .map(({ station }) => station);

  let periods: ReadonlyMap<string, MeasuredPeriod[]> | null = null;
  try {
    periods = await chmuService.fetchTemperaturePeriods();
  } catch (e) {
    if (!isNotPublished(e)) {
      console.warn(
        "[weather] Could not download ČHMÚ's station metadata:",
        e instanceof Error ? e.message : e,
      );
      throw new Error(NO_TEMPERATURE_NOW);
    }
  }
  if (periods) {
    const measured = (coverage: "all" | "part") =>
      candidates.find(
        (s) => yearCoverage(periods.get(s.id), year) === coverage,
      );
    const all = measured("all");
    if (all) return { station: all, rememberable: true };
    const part = measured("part");
    if (part) return { station: part, rememberable: false };
  }
  return askStations(
    chmuService,
    candidates.slice(0, MAX_STATION_PROBES),
    baseStation,
    year,
    month,
  );
}

/**
 * The nearest of the stations that has the month's temperature, asked one
 * by one – the fallback without ČHMÚ's metadata. A station that could not
 * be asked may be the one: when none had the temperature and one could not
 * be asked, the search fails (an outage, tried again), so the weather does
 * not lose its temperature silently. Only when every station answered
 * without it – a station without data for the year (404) answers too – is
 * there none.
 */
async function askStations(
  chmuService: ChmuService,
  candidates: MeteoStation[],
  baseStation: MeteoStation,
  year: number,
  month: number,
): Promise<FoundStation | null> {
  let unanswered: unknown = undefined;
  for (const station of candidates) {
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
    if (observations.some((o) => TEMP_ELEMENTS.has(o.element))) {
      console.log(
        `[weather] Auto-discovered climate station: ${station.name} (${station.id})`,
      );
      return { station, rememberable: unanswered === undefined };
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
   * found once and used by later reads without looking again; a read fills
   * the months it lacks from a station found for the read, and replaces it
   * only when it gave no temperature all year.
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

  // The temperature, when the municipality's station does not measure it:
  // from the remembered station, and for the months it has none from a
  // station looked for once a read (undefined until then; null for none).
  const remembered: TemperatureStation | null = config.temperatureStationId
    ? {
        name: config.temperatureStationName ?? config.temperatureStationId,
        ...findListed(config.temperatureStationId),
        id: config.temperatureStationId,
      }
    : null;
  let rememberedGave = false;
  let found: FoundStation | null | undefined;
  let foundGave = false;

  // What the same months were like in the station's earlier years.
  const histories = new Map<string, Promise<MonthlyClimate[]>>();
  const historyOf = (stationId: string) => {
    let history = histories.get(stationId);
    if (!history) {
      // A comparison that cannot be downloaded is left out, not an outage.
      history = Promise.resolve()
        .then(() => chmuService.fetchMonthlyClimate(stationId))
        .catch((err) => {
          console.warn(
            `[weather] No monthly history of station ${stationId}:`,
            err instanceof Error ? err.message : err,
          );
          return [];
        });
      histories.set(stationId, history);
    }
    return history;
  };
  // A station that has measured for too few years has no usual value of its
  // own: how the month stood against other years is then told by the nearest
  // station that has measured long enough (looked for once a read).
  let reference: ReferenceStation | null | undefined;
  const referenceOf = async (): Promise<ReferenceStation | null> => {
    if (reference !== undefined) return reference;
    reference = null;
    if (!baseStation || !listed) return null;
    let periods: ReadonlyMap<string, MeasuredPeriod[]>;
    try {
      periods = await chmuService.fetchTemperaturePeriods();
    } catch {
      return null;
    }
    const longEnough = Date.UTC(year - MIN_USUAL_YEARS, 0, 1);
    const candidates = listed
      .filter((s) => s.id !== baseStation.id)
      .map((station) => ({ station, km: distanceKm(baseStation, station) }))
      .filter(({ km }) => km <= MAX_REFERENCE_KM)
      .sort((a, b) => a.km - b.km)
      .map(({ station }) => station)
      .filter((s) => {
        const measured = periods.get(s.id);
        return (
          yearCoverage(measured, year) === "all" &&
          (measured ?? []).some((p) => Date.parse(p.from) <= longEnough)
        );
      })
      .slice(0, MAX_REFERENCE_PROBES);
    for (const station of candidates) {
      const history = await historyOf(station.id);
      if (usualOf(history, "T", year, ALL_MONTHS)) {
        reference = { station, history };
        break;
      }
    }
    return reference;
  };
  /** The comparison from the reference station for what the own one lacks. */
  const borrowed = async (
    lacking: { temperature: boolean; precipitation: boolean },
    months: number[],
    of?: string,
  ): Promise<string | null> => {
    if (!lacking.temperature && !lacking.precipitation) return null;
    // A history that could not be downloaded is no sign of a young station.
    if ((await historyOf(config.stationId)).length === 0) return null;
    const ref = await referenceOf();
    if (!ref) return null;
    const told = usualSentence(
      {
        avgTemp: lacking.temperature
          ? valueOf(ref.history, "T", year, months)
          : null,
        totalPrecip: lacking.precipitation
          ? valueOf(ref.history, "SRA", year, months)
          : null,
      },
      usualOf(ref.history, "T", year, months),
      usualOf(ref.history, "SRA", year, months),
      of ?? "téhož měsíce",
      stationLabel(ref.station, place),
    );
    return told;
  };

  const ofYear: WeatherObservation[] = [];
  const monthsRead: number[] = [];
  const temperatureStations = new Set<string>();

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
      let temperature: WeatherObservation[] = [];
      if (remembered) {
        temperature = await monthTemperature(
          chmuService,
          remembered,
          year,
          month,
        );
        if (temperature.length > 0) {
          rememberedGave = true;
          temperatureFrom = remembered;
        }
      }
      if (temperature.length === 0) {
        if (found === undefined) {
          // The search needs the station list: a list that is down fails the read
          const all = await stationList;
          found = baseStation
            ? await findTemperatureStation(
                chmuService,
                all,
                baseStation,
                year,
                month,
                remembered?.id,
              )
            : null;
        }
        if (found) {
          temperature = await monthTemperature(
            chmuService,
            found.station,
            year,
            month,
          );
          if (temperature.length > 0) {
            foundGave = true;
            temperatureFrom = found.station;
          }
        }
      }
      observations.push(...temperature);
    }

    // Compute monthly summary
    const summary = computeMonthlySummary(observations);

    // Build content text
    const parts: string[] = [];
    if (measuredAt) parts.push(`Měřeno na stanici ${measuredAt}.`);
    if (temperatureFrom) {
      parts.push(`Teplota ze stanice ${stationLabel(temperatureFrom, place)}.`);
    }
    parts.push(...monthWeatherSentences(observations));

    const temperatureStationId = temperatureFrom?.id ?? config.stationId;
    const usualTemperature = usualOf(
      await historyOf(temperatureStationId),
      "T",
      year,
      [month],
    );
    const usualPrecipitation = usualOf(
      await historyOf(config.stationId),
      "SRA",
      year,
      [month],
    );
    const usual = usualSentence(summary, usualTemperature, usualPrecipitation);
    if (usual) parts.push(usual);
    const fromReference = await borrowed(
      {
        temperature: !usualTemperature && summary.avgTemp !== null,
        precipitation: !usualPrecipitation && summary.totalPrecip !== null,
      },
      [month],
    );
    if (fromReference) parts.push(fromReference);
    ofYear.push(...observations);
    monthsRead.push(month);
    if (summary.avgTemp !== null) temperatureStations.add(temperatureStationId);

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

  // The year at a glance: the days that stood out, for a writer who would
  // otherwise tell the year as twelve months of counts.
  if (monthsRead.length === ALL_MONTHS.length) {
    const parts: string[] = [];
    if (measuredAt) parts.push(`Měřeno na stanici ${measuredAt}.`);
    parts.push(...yearWeatherSentences(ofYear, year));
    const yearSummary = computeMonthlySummary(ofYear);
    // The year's temperature has a usual value only from one station.
    const usualTemperature =
      temperatureStations.size === 1
        ? usualOf(
            await historyOf([...temperatureStations][0]),
            "T",
            year,
            ALL_MONTHS,
          )
        : null;
    const usualPrecipitation = usualOf(
      await historyOf(config.stationId),
      "SRA",
      year,
      ALL_MONTHS,
    );
    const usual = usualSentence(
      yearSummary,
      usualTemperature,
      usualPrecipitation,
      "roku",
    );
    const fromReference = await borrowed(
      {
        temperature: !usualTemperature && yearSummary.avgTemp !== null,
        precipitation: !usualPrecipitation && yearSummary.totalPrecip !== null,
      },
      ALL_MONTHS,
      "roku",
    );
    const told = [usual, fromReference].filter((t): t is string => !!t);
    if (told.length > 0) {
      parts.push(
        ...told,
        "Průměr dřívějších let je průměr let, ze kterých má stanice data, ne klimatický normál ČHMÚ.",
      );
    }
    readings.push({
      source: "weather",
      title: `Počasí roku ${year} – výrazné dny a srovnání s minulými lety – ${municipality.name}`,
      content: parts.join(" "),
      type: "weather",
      category: "pocasi",
      sourceUrl: `https://opendata.chmi.cz/meteorology/climate/`,
      date: new Date(`${year}-01-01`),
      dateEnd: new Date(`${year}-12-31`),
      tags: ["pocasi", "rok", String(year)],
    });
  }

  // The station found is remembered when it gave the temperature of a month
  // of the read (what ČHMÚ's metadata says is not enough), and only when
  // there was none or in place of one that gave no temperature all year (a
  // month's gap keeps it).
  if (found?.rememberable && foundGave && (!remembered || !rememberedGave)) {
    await rememberTemperatureStation(
      deps.municipalitySourceRepository,
      municipality.id,
      config.stationId,
      found.station,
    );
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

/**
 * What a month's measurements say, as sentences for the writer. Every
 * extreme carries its day and snow and frost say on how many days they came:
 * a writer given only "snow up to 25 cm" in December will write that the
 * year ended in snow, whenever in the month it lay.
 */
export function monthWeatherSentences(
  observations: WeatherObservation[],
): string[] {
  const summary = computeMonthlySummary(observations);
  const parts: string[] = [];
  if (summary.avgTemp !== null) {
    let tempText = `Průměrná teplota ${czechNumber(summary.avgTemp)} °C`;
    if (summary.minTempEntry)
      tempText += ` (min ${czechNumber(summary.minTempEntry.value)} °C dne ${formatCzDate(summary.minTempEntry.date)})`;
    if (summary.maxTempEntry)
      tempText += `, max ${czechNumber(summary.maxTempEntry.value)} °C dne ${formatCzDate(summary.maxTempEntry.date)}`;
    // A date already ends with its period ("24.1.").
    parts.push(tempText.endsWith(".") ? tempText : `${tempText}.`);
  }
  if (summary.frostDays !== null) {
    parts.push(
      summary.frostDays.count > 0
        ? `Mrzlo ${daysCount(summary.frostDays.count)} (${daySpan(summary.frostDays)}).`
        : "Nemrzlo ani jeden den.",
    );
  }
  if (summary.totalPrecip !== null) {
    let precipText = `Celkové srážky ${czechNumber(summary.totalPrecip)} mm`;
    if (summary.maxPrecipEntry && summary.maxPrecipEntry.value > 0)
      precipText += ` (nejvíc ${czechNumber(summary.maxPrecipEntry.value)} mm dne ${formatCzDate(summary.maxPrecipEntry.date)})`;
    parts.push(`${precipText}.`);
  }
  if (summary.maxSnowEntry && summary.maxSnowEntry.value > 0) {
    parts.push(
      `Sněhová pokrývka max ${czechNumber(summary.maxSnowEntry.value)} cm dne ${formatCzDate(summary.maxSnowEntry.date)} Sníh ležel ${daysCount(summary.snowDays.count)} (${daySpan(summary.snowDays)}).`,
    );
  } else if (summary.maxSnowEntry) {
    parts.push("Sníh neležel ani jeden den.");
  }
  if (summary.maxNewSnowEntry && summary.maxNewSnowEntry.value > 0) {
    parts.push(
      `Sněžilo ${daysCount(summary.newSnowDays.count)} (${daySpan(summary.newSnowDays)}), nejvíc nového sněhu ${czechNumber(summary.maxNewSnowEntry.value)} cm dne ${formatCzDate(summary.maxNewSnowEntry.date)}`,
    );
  }
  if (summary.maxGust)
    parts.push(
      `Maximální náraz větru ${czechNumber(summary.maxGust.value)} m/s dne ${formatCzDate(summary.maxGust.date)}`,
    );
  return parts;
}

/**
 * Fewest earlier years a usual value is told from, and the most. Fewer than
 * eight mislead: against seven warm years (2016–2022) an average June came
 * out "colder than usual".
 */
const MIN_USUAL_YEARS = 8;
const MAX_USUAL_YEARS = 30;

/** How far a station may be to tell how the municipality's month stood. */
const MAX_REFERENCE_KM = 40;
/** How many stations' histories a read downloads looking for one. */
const MAX_REFERENCE_PROBES = 3;

/** A station near with a long enough history, and that history. */
interface ReferenceStation {
  station: MeteoStation;
  history: MonthlyClimate[];
}

/**
 * The station's own value of `months` in `year` out of its monthly history:
 * the mean temperature or the sum of precipitation; null unless it has
 * every one of the months.
 */
export function valueOf(
  history: MonthlyClimate[],
  element: "T" | "SRA",
  year: number,
  months: number[],
): number | null {
  const values = history
    .filter(
      (m) =>
        m.element === element && m.year === year && months.includes(m.month),
    )
    .map((m) => m.value);
  if (values.length !== months.length) return null;
  const sum = values.reduce((a, b) => a + b, 0);
  return Math.round((element === "T" ? sum / values.length : sum) * 10) / 10;
}

/** What a month (or the year) was usually like in the station's earlier years. */
interface Usual {
  value: number;
  from: number;
  to: number;
}

/**
 * The mean of `months` over the station's years before `year` (the last
 * thirty at most): the mean temperature, or the sum of precipitation. Only
 * years that have every one of the months count; with fewer than eight
 * there is no usual value.
 */
export function usualOf(
  history: MonthlyClimate[],
  element: "T" | "SRA",
  year: number,
  months: number[],
): Usual | null {
  const byYear = new Map<number, number[]>();
  for (const m of history) {
    if (m.element !== element || !months.includes(m.month)) continue;
    if (m.year >= year || m.year < year - MAX_USUAL_YEARS) continue;
    const values = byYear.get(m.year) ?? [];
    values.push(m.value);
    byYear.set(m.year, values);
  }
  const whole = [...byYear].filter(([, v]) => v.length === months.length);
  if (whole.length < MIN_USUAL_YEARS) return null;
  const perYear = whole.map(([, v]) => {
    const sum = v.reduce((a, b) => a + b, 0);
    return element === "T" ? sum / v.length : sum;
  });
  const years = whole.map(([y]) => y);
  return {
    value:
      Math.round((perYear.reduce((a, b) => a + b, 0) / perYear.length) * 10) /
      10,
    from: Math.min(...years),
    to: Math.max(...years),
  };
}

/**
 * How the month (or the year) stood against the station's earlier years:
 * "Proti průměru téhož měsíce z let 2014–2022 na téže stanici: teplota o
 * 2,7 °C vyšší (průměr 0,3 °C), srážky 89 % (průměr 41,2 mm)."
 */
function usualSentence(
  summary: { avgTemp: number | null; totalPrecip: number | null },
  temperature: Usual | null,
  precipitation: Usual | null,
  of = "téhož měsíce",
  /**
   * Another station the comparison is from: only how far it stood from its
   * own usual value is told, never its values – they are not the
   * municipality's.
   */
  elsewhere?: string,
): string | null {
  const told: string[] = [];
  if (temperature && summary.avgTemp !== null) {
    const diff = Math.round((summary.avgTemp - temperature.value) * 10) / 10;
    const how =
      diff === 0
        ? "stejná"
        : `o ${czechNumber(Math.abs(diff))} °C ${diff > 0 ? "vyšší" : "nižší"}`;
    told.push(
      elsewhere
        ? `teplota ${how} (proti letům ${temperature.from}–${temperature.to})`
        : `teplota ${how} (průměr let ${temperature.from}–${temperature.to} ${czechNumber(temperature.value)} °C)`,
    );
  }
  if (
    precipitation &&
    summary.totalPrecip !== null &&
    precipitation.value > 0
  ) {
    const share = Math.round((summary.totalPrecip / precipitation.value) * 100);
    told.push(
      elsewhere
        ? `srážky ${share} % (proti letům ${precipitation.from}–${precipitation.to})`
        : `srážky ${share} % (průměr let ${precipitation.from}–${precipitation.to} ${czechNumber(precipitation.value)} mm)`,
    );
  }
  if (told.length === 0) return null;
  return elsewhere
    ? `Stanice obce měří příliš krátce na srovnání s dřívějšími lety. Nejbližší stanice s delší řadou, ${elsewhere}, měla proti svému průměru ${of} z dřívějších let: ${told.join(", ")}. Do kroniky z toho patří jen, o kolik byl ${of === "roku" ? "rok" : "měsíc"} teplejší nebo chladnější a sušší nebo deštivější než obvykle – tuto stanici ani výpočet nejmenuj.`
    : `Proti průměru ${of} z dřívějších let na téže stanici: ${told.join(", ")}.`;
}

/** Most days one list of the year's days names. */
const MAX_LISTED_DAYS = 6;

/**
 * The year's days that stood out, for the writer to tell the year by: the
 * warmest and the coldest day, how many tropical, summer, frost and ice
 * days, the last frost of spring and the first of autumn, warm days of the
 * winter months, the days of heavy rain and the deepest snow.
 */
export function yearWeatherSentences(
  observations: WeatherObservation[],
  year: number,
): string[] {
  const of = (element: string) =>
    observations
      .filter((o) => o.element === element)
      .sort((a, b) => a.date.localeCompare(b.date));
  const maxTemps = of("TMA");
  const minTemps = of("TMI");
  const precip = of("SRA");
  const snow = of("SCE");
  const top = (arr: WeatherObservation[]) =>
    arr.length ? arr.reduce((a, b) => (b.value > a.value ? b : a)) : null;
  const bottom = (arr: WeatherObservation[]) =>
    arr.length ? arr.reduce((a, b) => (b.value < a.value ? b : a)) : null;
  const listed = (days: WeatherObservation[], unit: string) =>
    [...days]
      .sort((a, b) => b.value - a.value)
      .slice(0, MAX_LISTED_DAYS)
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((d) => `${formatCzDate(d.date)} ${czechNumber(d.value)} ${unit}`)
      .join(", ");
  const parts: string[] = [];

  const warmest = top(maxTemps);
  const coldest = bottom(minTemps);
  if (warmest) {
    parts.push(
      `Nejteplejší den roku ${formatCzDate(warmest.date)} (${czechNumber(warmest.value)} °C).`,
    );
  }
  if (coldest) {
    parts.push(
      `Nejchladnější den roku ${formatCzDate(coldest.date)} (${czechNumber(coldest.value)} °C).`,
    );
  }
  if (maxTemps.length) {
    const tropical = maxTemps.filter((o) => o.value >= 30);
    const summer = maxTemps.filter((o) => o.value >= 25);
    const ice = maxTemps.filter((o) => o.value < 0);
    parts.push(
      `Tropických dní (30 °C a víc) ${tropical.length}${tropical.length ? ` (${daySpan({ first: tropical[0].date, last: tropical.at(-1)!.date })})` : ""}, letních dní (25 °C a víc) ${summer.length}, ledových dní (celý den pod nulou) ${ice.length}.`,
    );
    const winter = maxTemps.filter(
      (o) => [0, 1, 11].includes(new Date(o.date).getMonth()) && o.value >= 10,
    );
    if (winter.length) {
      parts.push(
        `Teplé dny v zimních měsících (10 °C a víc) ${winter.length}, nejteplejší: ${listed(winter, "°C")}.`,
      );
    }
  }
  if (minTemps.length) {
    const frost = minTemps.filter((o) => o.value < 0);
    const half = `${year}-07-01`;
    const lastSpring = frost.filter((o) => o.date < half).at(-1);
    const firstAutumn = frost.find((o) => o.date >= half);
    let text = `Mrazových dní ${frost.length}`;
    if (lastSpring) {
      text += `, poslední jarní mráz ${formatCzDate(lastSpring.date)}`;
    }
    if (firstAutumn) {
      text += `, první podzimní mráz ${formatCzDate(firstAutumn.date)}`;
    }
    // A date already ends with its period.
    parts.push(text.endsWith(".") ? text : `${text}.`);
  }
  const heavy = precip.filter((o) => o.value >= 20);
  if (heavy.length) {
    parts.push(
      `Dny s vydatným deštěm nebo sněžením (20 mm a víc) ${heavy.length}${heavy.length > MAX_LISTED_DAYS ? ", nejvydatnější" : ""}: ${listed(heavy, "mm")}.`,
    );
  }
  const dry = longestDrySpell(precip);
  if (dry && dry.days >= 10) {
    parts.push(
      `Nejdelší období beze srážek ${dry.days} dní (od ${formatCzDate(dry.first)} do ${formatCzDate(dry.last)}).`,
    );
  }
  const deepest = top(snow);
  if (deepest && deepest.value > 0) {
    parts.push(
      `Sníh ležel ${daysCount(snow.filter((o) => o.value > 0).length)} v roce, nejvíc ${czechNumber(deepest.value)} cm dne ${formatCzDate(deepest.date)}`,
    );
  }
  return parts;
}

/** The longest run of days in a row without measurable precipitation. */
function longestDrySpell(
  precip: WeatherObservation[],
): { days: number; first: string; last: string } | null {
  let best: { days: number; first: string; last: string } | null = null;
  let run: WeatherObservation[] = [];
  const close = () => {
    if (run.length > (best?.days ?? 0)) {
      best = { days: run.length, first: run[0].date, last: run.at(-1)!.date };
    }
    run = [];
  };
  for (const day of precip) {
    const follows =
      run.length === 0 ||
      Date.parse(day.date) - Date.parse(run.at(-1)!.date) === DAY_MS;
    if (day.value > 0 || !follows) close();
    if (day.value <= 0) run.push(day);
  }
  close();
  return best;
}

/** "1 den", "3 dny", "12 dní". */
function daysCount(n: number): string {
  if (n === 1) return "1 den";
  return n >= 2 && n <= 4 ? `${n} dny` : `${n} dní`;
}

/**
 * The first and the last of the days – not a span, the days need not follow
 * one another: "poprvé 3.12., naposledy 18.12.", one day "3.12.".
 */
function daySpan(days: { first: string; last: string }): string {
  return days.first === days.last
    ? formatCzDate(days.first)
    : `poprvé ${formatCzDate(days.first)}, naposledy ${formatCzDate(days.last)}`;
}

/** The days on which a measurement met the test: how many, first and last. */
function daysWhere(
  observations: WeatherObservation[],
  test: (value: number) => boolean,
): { count: number; first: string; last: string } {
  const days = [
    ...new Set(observations.filter((o) => test(o.value)).map((o) => o.date)),
  ].sort();
  return { count: days.length, first: days[0] ?? "", last: days.at(-1) ?? "" };
}

function computeMonthlySummary(observations: WeatherObservation[]) {
  const temps = observations.filter((o) => o.element === "T");
  const maxTemps = observations.filter((o) => o.element === "TMA");
  const minTemps = observations.filter((o) => o.element === "TMI");
  const precip = observations.filter((o) => o.element === "SRA");
  // SCE is the depth of the snow cover, SNO the snow that fell that day.
  const snow = observations.filter((o) => o.element === "SCE");
  const newSnow = observations.filter((o) => o.element === "SNO");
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
    frostDays: minTemps.length ? daysWhere(minTemps, (v) => v < 0) : null,
    maxPrecipEntry: findMax(
      precip.map((o) => ({ value: o.value, date: o.date })),
    ),
    maxSnowEntry: findMax(snow.map((o) => ({ value: o.value, date: o.date }))),
    snowDays: daysWhere(snow, (v) => v > 0),
    maxNewSnowEntry: findMax(
      newSnow.map((o) => ({ value: o.value, date: o.date })),
    ),
    newSnowDays: daysWhere(newSnow, (v) => v > 0),
    maxGust: findMax(windGusts.map((o) => ({ value: o.value, date: o.date }))),
  };
}

/** A number as Czech writes it: a decimal comma ("0,2"). */
function czechNumber(n: number): string {
  return String(n).replace(".", ",");
}

function formatCzDate(isoDate: string): string {
  const d = new Date(isoDate);
  return `${d.getDate()}.${d.getMonth() + 1}.`;
}
