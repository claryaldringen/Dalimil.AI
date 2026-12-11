import type { Municipality } from "@/domain/entities";
import type { MunicipalitySourceRepository } from "@/domain/repositories/municipality-source-repository";
import type {
  ChmuService,
  HydroObservation,
  HydroStation,
  HydroYear,
} from "@/domain/services/chmu-service";
import { czechPlural } from "@/lib/activity";
import {
  MONTH_NAMES,
  distanceFromMunicipality,
} from "../public-data/chmu-readings";
import { isNotPublished } from "../public-data/not-published";
import type { PublicDataEntry } from "../public-data/types";

/** A water station as the municipality's ČHMÚ setting keeps it. */
export interface ChosenHydroStation {
  stationId: string;
  stationName: string;
  streamName: string;
}

/** The water stations in a `chmu_hydro` config, as far as they are valid. */
export function parseHydroStations(config: unknown): ChosenHydroStation[] {
  const stations = (config as { stations?: unknown } | null | undefined)
    ?.stations;
  if (!Array.isArray(stations)) return [];
  return stations.flatMap((s) => {
    const station = s as Partial<ChosenHydroStation> | null;
    if (!station || typeof station.stationId !== "string") return [];
    if (!station.stationId) return [];
    return [
      {
        stationId: station.stationId,
        stationName:
          typeof station.stationName === "string" && station.stationName
            ? station.stationName
            : station.stationId,
        streamName:
          typeof station.streamName === "string" ? station.streamName : "",
      },
    ];
  });
}

/**
 * The water stations chosen for the municipality – by its context discovery
 * or on its page (source `chmu_hydro`).
 */
export async function hydroStationsOf(
  repository: Pick<
    MunicipalitySourceRepository,
    "findByMunicipalityAndAdapter"
  >,
  municipalityId: string,
): Promise<ChosenHydroStation[]> {
  const source = await repository.findByMunicipalityAndAdapter(
    municipalityId,
    "chmu_hydro",
  );
  return parseHydroStations(source?.config);
}

const ALL_MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

/** "95,7" – a value as ČHMÚ gives it, with a decimal comma. */
const czechNumber = (n: number) => String(n).replace(".", ",");

/** "3.5." from "2024-05-03". */
const czechDay = (date: string) =>
  `${Number(date.slice(8, 10))}.${Number(date.slice(5, 7))}.`;

/** The day with the highest value; the first of equal ones. */
function highest(
  days: HydroObservation[],
  value: (d: HydroObservation) => number | null,
): { value: number; date: string } | null {
  let best: { value: number; date: string } | null = null;
  for (const d of days) {
    const v = value(d);
    if (v !== null && (best === null || v > best.value)) {
      best = { value: v, date: d.date };
    }
  }
  return best;
}

/**
 * How the month's values are worded: the hourly readings give the day's
 * highest values, the daily means only the means – which understate a
 * flood, so the writer must not take them for its peak.
 */
const WORDING = {
  hourly: {
    measuredAt: (station: string) =>
      `Z hodinových měření vodoměrné stanice ${station}.`,
    discharge: "Nejvyšší průtok",
    level: "Nejvyšší vodní stav",
    floodDays: "Dny, kdy vodní stav dosáhl stupně povodňové aktivity",
    noFlood: "Vodní stav nedosáhl",
    sourceUrl: "https://opendata.chmi.cz/hydrology/historical/data/hourly/",
  },
  daily: {
    measuredAt: (station: string) =>
      `Z průměrných denních hodnot vodoměrné stanice ${station} (hodinová měření roku ČHMÚ nezveřejnil).`,
    discharge: "Nejvyšší průměrný denní průtok",
    level: "Nejvyšší průměrný denní vodní stav",
    floodDays:
      "Dny, kdy průměrný denní vodní stav dosáhl stupně povodňové aktivity",
    noFlood: "Průměrný denní vodní stav nedosáhl",
    sourceUrl: "https://opendata.chmi.cz/hydrology/historical/data/daily/",
  },
} as const;

type Wording = (typeof WORDING)[HydroYear["readings"]];

/**
 * How many days the water level reached each flood-warning level (stupeň
 * povodňové aktivity) the station has; nothing when it has none, or when
 * ČHMÚ gives no level.
 */
function floodLevels(
  days: HydroObservation[],
  station: Pick<HydroStation, "spa1h" | "spa2h" | "spa3h"> | null,
  wording: Wording,
): string | null {
  // Without a level (older years of some stations) there is nothing to say.
  if (!station || days.every((d) => d.level === null)) return null;
  const levels = [station.spa1h, station.spa2h, station.spa3h].flatMap(
    (cm, i) => (cm != null ? [{ degree: i + 1, cm }] : []),
  );
  if (levels.length === 0) return null;
  const reached = levels.map((l) => ({
    ...l,
    days: days.filter((d) => d.level !== null && d.level >= l.cm).length,
  }));
  if (reached.every((l) => l.days === 0)) {
    const lowest = levels[0];
    return `${wording.noFlood} ${lowest.degree}. stupně povodňové aktivity (${czechNumber(lowest.cm)} cm).`;
  }
  return `${wording.floodDays}: ${reached
    .map(
      (l) =>
        `${l.degree}. stupeň (${czechNumber(l.cm)} cm) ${czechPlural(l.days, "den", "dny", "dní")}`,
    )
    .join(", ")}.`;
}

/** One station's month: its highest discharge and level, and flood days. */
function monthEntry(
  chosen: ChosenHydroStation,
  listed: HydroStation | null,
  measuredAt: string,
  wording: Wording,
  days: HydroObservation[],
  year: number,
  month: number,
): PublicDataEntry | null {
  const discharge = highest(days, (d) => d.discharge);
  const level = highest(days, (d) => d.level);
  if (!discharge && !level) return null;

  const parts: string[] = [wording.measuredAt(measuredAt)];
  if (discharge) {
    parts.push(
      `${wording.discharge} ${czechNumber(discharge.value)} m³/s dne ${czechDay(discharge.date)}`,
    );
  }
  if (level) {
    parts.push(
      `${wording.level} ${czechNumber(level.value)} cm dne ${czechDay(level.date)}`,
    );
  }
  const flood = floodLevels(days, listed, wording);
  if (flood) parts.push(flood);

  const mm = String(month).padStart(2, "0");
  const lastDay = new Date(year, month, 0).getDate();
  const where = [chosen.streamName, chosen.stationName]
    .filter(Boolean)
    .join(", ");
  return {
    source: "hydro",
    title: `Vodní stav – ${where} – ${MONTH_NAMES[month - 1]} ${year}`,
    // "dne 3.5." ends the sentence too.
    content: parts.join(" "),
    type: "weather",
    category: "voda",
    date: new Date(`${year}-${mm}-01`),
    dateEnd: new Date(`${year}-${mm}-${lastDay}`),
    sourceUrl: wording.sourceUrl,
    tags: ["voda", MONTH_NAMES[month - 1], String(year)],
  };
}

/**
 * One station's months, from its year: ČHMÚ publishes a station's year at
 * once. Without it (404) the station has nothing for the year; a year that
 * fails to download fails the read (an outage, tried again).
 */
async function readStation(
  chmuService: ChmuService,
  chosen: ChosenHydroStation,
  listed: HydroStation | null,
  place: { lat?: number; lon?: number },
  year: number,
): Promise<PublicDataEntry[]> {
  const stream = chosen.streamName ? ` na toku ${chosen.streamName}` : "";
  const measuredAt = `ČHMÚ ${chosen.stationName}${stream}${listed ? distanceFromMunicipality(listed, place) : ""}`;
  let hydro: HydroYear;
  try {
    hydro = await chmuService.fetchHydroYear(chosen.stationId, year);
  } catch (e) {
    if (isNotPublished(e)) return [];
    console.warn(
      `[hydro] Failed to fetch ${year} for station ${chosen.stationId}:`,
      e instanceof Error ? e.message : e,
    );
    throw new Error(
      `ČHMÚ teď nevrací vodní stavy stanice ${chosen.stationName}`,
    );
  }
  const wording = WORDING[hydro.readings];
  return ALL_MONTHS.flatMap((month) => {
    const prefix = `${year}-${String(month).padStart(2, "0")}-`;
    const days = hydro.days.filter((d) => d.date.startsWith(prefix));
    const entry = monthEntry(
      chosen,
      listed,
      measuredAt,
      wording,
      days,
      year,
      month,
    );
    return entry ? [entry] : [];
  });
}

/**
 * The water levels of the year at the municipality's water stations, month
 * by month: the highest discharge and level with their days, and how many
 * days the level reached each flood-warning level – from the hourly
 * readings, or from the daily means (and called so) for a year ČHMÚ has
 * only those of. ČHMÚ's list of stations
 * gives the flood-warning levels: a list that cannot be downloaded fails
 * the read rather than leave them out.
 */
export async function readHydro(
  deps: { chmuService: ChmuService },
  municipality: Municipality,
  stations: ChosenHydroStation[],
  year: number,
): Promise<PublicDataEntry[]> {
  if (stations.length === 0) return [];
  const listed = await deps.chmuService.fetchHydroStations();
  const place = (municipality.context ?? {}) as { lat?: number; lon?: number };
  const perStation = await Promise.all(
    stations.map((chosen) =>
      readStation(
        deps.chmuService,
        chosen,
        listed.find((s) => s.id === chosen.stationId) ?? null,
        place,
        year,
      ),
    ),
  );
  return perStation.flat();
}
