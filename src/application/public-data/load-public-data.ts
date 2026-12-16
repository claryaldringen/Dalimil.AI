/**
 * Loads the year's public data (Wikipedia events, weather, water levels,
 * elections, budget, population, Munipolis) when the writer needs it.
 * Nothing is saved: results are only held in a short in-memory cache.
 */

import type { KnowledgeItem, Municipality } from "@/domain/entities";
import type { MunicipalitySourceRepository } from "@/domain/repositories/municipality-source-repository";
import type {
  BudgetService,
  ChmuService,
  MunipolisService,
  PopulationService,
} from "@/domain/services";
import { czechPlural, type ActivityItem } from "@/lib/activity";
import { formatMaterialItem } from "../chronicle/materials";
import { shortError } from "./short-error";
import { sourceHref } from "./source-href";
import { readBudget } from "./read-budget";
import {
  hasElectionsIn,
  electionDistrict,
  readElectionResults,
} from "../use-cases/fetch-election-results";
import {
  hydroStationsOf,
  readHydro,
  type ChosenHydroStation,
} from "../use-cases/fetch-hydro";
import { readMunipolis } from "../use-cases/fetch-munipolis";
import { readPopulation } from "../use-cases/fetch-population";
import { readWeather } from "../use-cases/fetch-weather";
import { readWikipediaEvents } from "../use-cases/fetch-wikipedia-events";
import {
  PUBLIC_SOURCES,
  PUBLIC_SOURCE_LABELS,
  SourceUnavailableError,
  type PublicDataEntry,
  type PublicSource,
} from "./types";

export const PUBLIC_DATA_CACHE_MS = 24 * 60 * 60 * 1000;
export const PUBLIC_SOURCE_TIMEOUT_MS = 45_000;
/** A source that failed is not tried again for this long (stable paging). */
export const FAILED_SOURCE_RETRY_MS = 5 * 60 * 1000;
/**
 * ČHMÚ serves an older year in one file per station, up to ~46 MB (~95 s at
 * its ~0.5 MB/s); a station that does not measure the temperature needs the
 * station metadata (~10 MB) and a second station's file too – ~70 MB for
 * Račice's 2024, ~140 s. A slower download is not lost with the attempt: the
 * ČHMÚ client gives a download up only when it stalls, the retry joins it,
 * and a later load finds its year kept. A ČHMÚ that is down holds the writer
 * longer.
 */
export const WEATHER_TIMEOUT_MS = 270_000;
/**
 * Monitor serves one large zip for all municipalities, parsed whole, so the
 * budget gets longer too.
 */
export const BUDGET_TIMEOUT_MS = 120_000;
/** Munipolis only serves its latest posts. */
const MUNIPOLIS_YEARS = 2;
const NO_ICO = "chybí IČO obce";
const NO_CSU_CODE = "chybí kód obce ČSÚ";
const NO_WATER_STATION = "obec nemá vybranou vodoměrnou stanici";

export interface PublicSourceStatus {
  source: PublicSource;
  label: string;
  applies: boolean;
  reason?: string;
}

export interface PublicData {
  year: number;
  entries: PublicDataEntry[];
  /** Sources that did not answer: an outage, worth trying again later. */
  failed: { source: PublicSource; label: string; error: string }[];
  /** Sources with nothing for the municipality, and why (no ČHMÚ station). */
  unavailable: { source: PublicSource; label: string; reason: string }[];
  notApplicable: PublicSourceStatus[];
}

export type LoadPublicDataDeps = {
  chmuService: ChmuService;
  budgetService: BudgetService;
  populationService: PopulationService;
  munipolisService: MunipolisService;
  municipalitySourceRepository: MunicipalitySourceRepository;
};

/**
 * What decides which public sources apply: the municipality's codes and its
 * water stations, kept apart in its ČHMÚ setting (`hydroStationsOf`) –
 * without them the water levels do not apply.
 */
export type PublicSourcesSubject = Pick<
  Municipality,
  "ico" | "cisObce" | "nutsOkres" | "district" | "munipolisSlug"
> & { hydroStations?: readonly Pick<ChosenHydroStation, "stationId">[] };

/** Which public sources can be read for the municipality and year, and why not. */
export function publicSourcesFor(
  m: PublicSourcesSubject,
  year: number,
  now: Date = new Date(),
): PublicSourceStatus[] {
  const reasonNot = (source: PublicSource): string | undefined => {
    switch (source) {
      case "hydro":
        return m.hydroStations?.length ? undefined : NO_WATER_STATION;
      case "budget":
        return m.ico ? undefined : NO_ICO;
      case "population":
        return m.cisObce ? undefined : NO_CSU_CODE;
      case "elections":
        if (!hasElectionsIn(year)) return `v roce ${year} nebyly volby`;
        return m.cisObce && electionDistrict(m) ? undefined : NO_CSU_CODE;
      case "munipolis":
        if (!m.munipolisSlug) return "obec nemá profil na Munipolis";
        return Math.abs(year - now.getFullYear()) <= MUNIPOLIS_YEARS
          ? undefined
          : "Munipolis dává jen nejnovější hlášení";
      default:
        return undefined;
    }
  };
  return PUBLIC_SOURCES.map((source) => {
    const reason = reasonNot(source);
    return {
      source,
      label: PUBLIC_SOURCE_LABELS[source],
      applies: reason === undefined,
      ...(reason !== undefined && { reason }),
    };
  });
}

/**
 * A source that does not apply only because the municipality lacks its ČSÚ
 * code, which the municipality's context discovery looks up.
 */
export function lacksCsuCode(status: PublicSourceStatus): boolean {
  return status.reason === NO_CSU_CODE;
}

/**
 * A source that does not apply only because the municipality lacks its IČO or
 * ČSÚ code – something its data can still get.
 */
export function lacksMunicipalityCode(status: PublicSourceStatus): boolean {
  return status.reason === NO_ICO || lacksCsuCode(status);
}

/** What a source gave: its entries, or the reason it has none. */
type SourceResult = { entries: PublicDataEntry[]; unavailable?: string };

const cache = new Map<string, SourceResult & { at: number }>();

/**
 * The cache key of a source: the municipality and year plus the municipality
 * fields that source's reader uses, so data filled in later (codes, location)
 * is read fresh instead of served from a stale success or failure.
 */
function sourceKey(
  source: PublicSource,
  municipality: Municipality,
  year: number,
  hydroStations: readonly ChosenHydroStation[],
): string {
  const m = municipality;
  const ctx = (m.context ?? {}) as { lat?: number; lon?: number };
  const used: unknown[] = (() => {
    switch (source) {
      case "weather":
        return [ctx.lat, ctx.lon];
      case "hydro":
        return [hydroStations.map((s) => s.stationId), ctx.lat, ctx.lon];
      case "elections":
        return [m.cisObce, electionDistrict(m)];
      case "budget":
        return [m.ico];
      case "population":
        return [m.cisObce];
      case "munipolis":
        return [m.munipolisSlug];
      default:
        return [];
    }
  })();
  return JSON.stringify([source, m.id, year, ...used]);
}

const failures = new Map<string, { at: number; error: string }>();

/**
 * A source being read, shared by every load that asks for it meanwhile. It
 * is stopped only when all of them are aborted.
 */
interface SharedRead {
  result: Promise<SourceResult | { error: string }>;
  controller: AbortController;
  waiting: number;
}
const inFlight = new Map<string, SharedRead>();

/** For tests. */
export function clearPublicDataCache(): void {
  cache.clear();
  failures.clear();
  inFlight.clear();
}

/**
 * Forgets what was read for the municipality – every source, or one: the
 * cached data, a remembered failure and a read in flight (which then goes
 * on only for the loads already waiting for it). For when the municipality
 * data a source reads changes, such as its ČHMÚ station.
 */
export function forgetPublicData(
  municipalityId: string,
  source?: PublicSource,
): void {
  const forgotten = (key: string) => {
    const [keySource, keyMunicipality] = JSON.parse(key) as [string, string];
    return (
      keyMunicipality === municipalityId && (!source || keySource === source)
    );
  };
  for (const map of [cache, failures, inFlight]) {
    for (const key of [...map.keys()]) {
      if (forgotten(key)) map.delete(key);
    }
  }
}

function readSource(
  deps: LoadPublicDataDeps,
  source: PublicSource,
  municipality: Municipality,
  year: number,
  hydroStations: ChosenHydroStation[],
): Promise<PublicDataEntry[]> {
  switch (source) {
    case "wikipedia":
      return readWikipediaEvents(year);
    case "weather":
      return readWeather(deps, municipality, year);
    case "hydro":
      return readHydro(deps, municipality, hydroStations, year);
    case "elections":
      return readElectionResults(deps, municipality, year);
    case "budget":
      return readBudget(deps, municipality, year);
    case "population":
      return readPopulation(deps, municipality, year);
    case "munipolis":
      return readMunipolis(deps, municipality, year);
  }
}

/** One attempt, given up after the timeout or when the caller aborts. */
function attempt(
  run: () => Promise<PublicDataEntry[]>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<PublicDataEntry[]> {
  return new Promise((resolve, reject) => {
    const onAbort = () => finish(() => reject(signal?.reason));
    const finish = (settle: () => void) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      settle();
    };
    if (signal?.aborted) return reject(signal.reason);
    signal?.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(
      () => finish(() => reject(new Error("zdroj neodpověděl včas"))),
      timeoutMs,
    );
    run().then(
      (entries) => finish(() => resolve(entries)),
      (e: unknown) => finish(() => reject(e)),
    );
  });
}

/**
 * An attempt and, when it fails, exactly one more; an abort, or a source
 * with nothing for the municipality, is never retried.
 */
async function readWithRetry(
  run: () => Promise<PublicDataEntry[]>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<PublicDataEntry[]> {
  try {
    return await attempt(run, timeoutMs, signal);
  } catch (e) {
    if (signal?.aborted) throw signal.reason;
    if (e instanceof SourceUnavailableError) throw e;
    return attempt(run, timeoutMs, signal);
  }
}

function timeoutOf(source: PublicSource): number {
  switch (source) {
    case "weather":
      return WEATHER_TIMEOUT_MS;
    case "budget":
      return BUDGET_TIMEOUT_MS;
    default:
      return PUBLIC_SOURCE_TIMEOUT_MS;
  }
}

/**
 * The read of a source, started or joined: what it gave is cached, and a
 * failure remembered, unless the read was forgotten meanwhile. Rejects only
 * when every load waiting for it was aborted.
 */
function sharedRead(
  key: string,
  source: PublicSource,
  run: () => Promise<PublicDataEntry[]>,
): SharedRead {
  const running = inFlight.get(key);
  if (running) return running;
  const controller = new AbortController();
  const read = { controller, waiting: 0 } as SharedRead;
  const current = () => inFlight.get(key) === read;
  read.result = (async () => {
    try {
      const entries = await readWithRetry(
        run,
        timeoutOf(source),
        controller.signal,
      );
      if (current()) {
        cache.set(key, { at: Date.now(), entries });
        failures.delete(key);
      }
      return { entries };
    } catch (e) {
      if (controller.signal.aborted) throw controller.signal.reason;
      if (e instanceof SourceUnavailableError) {
        const result = { entries: [], unavailable: e.message };
        if (current()) {
          cache.set(key, { at: Date.now(), ...result });
          failures.delete(key);
        }
        return result;
      }
      const error = shortError("[loadPublicData]", source, e);
      if (current()) failures.set(key, { at: Date.now(), error });
      return { error };
    } finally {
      if (current()) inFlight.delete(key);
    }
  })();
  // Nobody may be waiting when the read is stopped.
  read.result.catch(() => {});
  inFlight.set(key, read);
  return read;
}

/**
 * Waits for a shared read until the caller aborts. The last caller to abort
 * stops the read, and a later load starts a new one.
 */
function waitFor(
  key: string,
  read: SharedRead,
  signal?: AbortSignal,
): Promise<SourceResult | { error: string }> {
  read.waiting += 1;
  return new Promise((resolve, reject) => {
    let settled = false;
    const settle = () => {
      if (settled) return false;
      settled = true;
      read.waiting -= 1;
      signal?.removeEventListener("abort", onAbort);
      return true;
    };
    const onAbort = () => {
      if (!settle()) return;
      if (read.waiting === 0) {
        if (inFlight.get(key) === read) inFlight.delete(key);
        read.controller.abort(signal?.reason);
      }
      reject(signal?.reason);
    };
    if (signal?.aborted) return onAbort();
    signal?.addEventListener("abort", onAbort, { once: true });
    read.result.then(
      (result) => settle() && resolve(result),
      (e: unknown) => settle() && reject(e),
    );
  });
}

function entriesNote(n: number): string {
  return czechPlural(n, "položka", "položky", "položek");
}

/**
 * The municipality's public data for the year. A source that fails (after one
 * retry) or times out lands in `failed`; only the caller's abort rejects.
 * `report` follows each applicable source with its page: running while it is
 * read, then done or failed (also when aborted); one from the cache is done
 * straight away. `sources` reads only those (a search of the year's events);
 * the writer reads every source that applies.
 */
export async function loadPublicData(
  deps: LoadPublicDataDeps,
  input: {
    municipality: Municipality;
    year: number;
    abortSignal?: AbortSignal;
    report?: (item: ActivityItem) => void;
    sources?: PublicSource[];
  },
): Promise<PublicData> {
  const { municipality, year, abortSignal, report, sources } = input;
  if (abortSignal?.aborted) throw abortSignal.reason;
  const wanted = (source: PublicSource) => !sources || sources.includes(source);

  // The water levels apply only with the water stations kept in the
  // municipality's ČHMÚ setting. A lookup that fails is the source's outage,
  // not a reason to fail the load.
  let hydroStations: ChosenHydroStation[] = [];
  let hydroLookupError: string | undefined;
  if (wanted("hydro")) {
    try {
      hydroStations = await hydroStationsOf(
        deps.municipalitySourceRepository,
        municipality.id,
      );
    } catch (e) {
      hydroLookupError = shortError("[loadPublicData]", "hydro", e);
    }
    if (abortSignal?.aborted) throw abortSignal.reason;
  }

  const statuses = publicSourcesFor({ ...municipality, hydroStations }, year)
    .map((s) =>
      s.source === "hydro" && hydroLookupError !== undefined
        ? { source: s.source, label: s.label, applies: true }
        : s,
    )
    .filter((s) => wanted(s.source));
  const applicable = statuses.filter((s) => s.applies);
  const result: PublicData = {
    year,
    entries: [],
    failed: [],
    unavailable: [],
    notApplicable: statuses.filter((s) => !s.applies),
  };

  type Outcome = { status: PublicSourceStatus } & (
    | SourceResult
    | { error: string }
  );
  // Settled, not all: an abort rejects every source in flight, and each one
  // marks its row before the load rejects.
  const settled = await Promise.allSettled(
    applicable.map(async (status): Promise<Outcome> => {
      const href = sourceHref(status.source, year, municipality);
      const shown = { label: status.label, ...(href && { href }) };
      const done = (result: SourceResult) =>
        report?.({
          ...shown,
          state: "done",
          note: result.unavailable ?? entriesNote(result.entries.length),
        });
      if (status.source === "hydro" && hydroLookupError !== undefined) {
        report?.({ ...shown, state: "failed", note: hydroLookupError });
        return { status, error: hydroLookupError };
      }
      const key = sourceKey(status.source, municipality, year, hydroStations);
      const hit = cache.get(key);
      if (hit && Date.now() - hit.at < PUBLIC_DATA_CACHE_MS) {
        done(hit);
        return { status, entries: hit.entries, unavailable: hit.unavailable };
      }
      const failure = failures.get(key);
      if (failure && Date.now() - failure.at < FAILED_SOURCE_RETRY_MS) {
        report?.({ ...shown, state: "failed", note: failure.error });
        return { status, error: failure.error };
      }
      report?.({ ...shown, state: "running" });
      try {
        const read = sharedRead(key, status.source, () =>
          readSource(deps, status.source, municipality, year, hydroStations),
        );
        const result = await waitFor(key, read, abortSignal);
        if ("error" in result) {
          report?.({ ...shown, state: "failed", note: result.error });
        } else {
          done(result);
        }
        return { status, ...result };
      } catch (e) {
        if (abortSignal?.aborted) {
          report?.({ ...shown, state: "failed", note: "přerušeno" });
          throw abortSignal.reason;
        }
        throw e;
      }
    }),
  );
  const rejected = settled.find(
    (s): s is PromiseRejectedResult => s.status === "rejected",
  );
  if (rejected) throw rejected.reason;
  const outcomes = settled.flatMap((s) =>
    s.status === "fulfilled" ? [s.value] : [],
  );

  for (const o of outcomes) {
    const { source, label } = o.status;
    if ("error" in o) {
      result.failed.push({ source, label, error: o.error });
    } else if (o.unavailable !== undefined) {
      result.unavailable.push({ source, label, reason: o.unavailable });
    } else {
      result.entries.push(...o.entries);
    }
  }
  return result;
}

function itemsBySource(data: PublicData): Map<PublicSource, KnowledgeItem[]> {
  const bySource = new Map<PublicSource, KnowledgeItem[]>();
  for (const e of data.entries) {
    const list = bySource.get(e.source) ?? [];
    list.push({
      id: `public:${e.source}:${list.length}`,
      municipalityId: "",
      title: e.title,
      content: e.content,
      type: e.type,
      category: e.category,
      sourceType: "api",
      sourceId: null,
      sourceUrl: e.sourceUrl,
      contentHash: null,
      date: e.date,
      dateEnd: e.dateEnd,
      confidence: 1,
      verified: true,
      relevance: 1,
      tags: e.tags,
      metadata: { year: data.year },
      createdBy: "",
      createdAt: new Date(0),
      updatedAt: new Date(0),
    });
    bySource.set(e.source, list);
  }
  return bySource;
}

/** The entries as synthetic knowledge items, so they format like materials. */
export function publicDataAsItems(data: PublicData): KnowledgeItem[] {
  const bySource = itemsBySource(data);
  return PUBLIC_SOURCES.flatMap((s) => bySource.get(s) ?? []);
}

/** The loaded data as text for the model, one block per applicable source. */
export function formatPublicData(data: PublicData): string {
  const bySource = itemsBySource(data);
  const failed = new Map(data.failed.map((f) => [f.source, f]));
  const unavailable = new Map(data.unavailable.map((u) => [u.source, u]));
  const skipped = new Set(data.notApplicable.map((s) => s.source));
  const blocks: string[] = [];
  for (const source of PUBLIC_SOURCES) {
    if (skipped.has(source)) continue;
    const label = PUBLIC_SOURCE_LABELS[source];
    const failure = failed.get(source);
    const none = unavailable.get(source);
    const items = bySource.get(source) ?? [];
    if (failure) {
      blocks.push(`## ${label}: teď se nepodařilo stáhnout (${failure.error})`);
    } else if (none) {
      blocks.push(`## ${label}: ${none.reason}`);
    } else if (items.length === 0) {
      blocks.push(`## ${label}: pro rok ${data.year} nic`);
    } else {
      blocks.push(
        [`## ${label}`, ...items.map((i) => formatMaterialItem(i))].join(
          "\n\n",
        ),
      );
    }
  }
  return blocks.length > 0 ? blocks.join("\n\n") : "(žádná veřejná data)";
}
