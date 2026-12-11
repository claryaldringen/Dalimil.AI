/**
 * Loads the year's public data (Wikipedia events, weather, elections, budget,
 * population, Munipolis) when the writer needs it. Nothing is saved: results
 * are only held in a short in-memory cache.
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
import { readBudget } from "../use-cases/chronicle-sources";
import {
  hasElectionsIn,
  readElectionResults,
} from "../use-cases/fetch-election-results";
import { readMunipolis } from "../use-cases/fetch-munipolis";
import { readPopulation } from "../use-cases/fetch-population";
import { readWeather } from "../use-cases/fetch-weather";
import { readWikipediaEvents } from "../use-cases/fetch-wikipedia-events";
import {
  PUBLIC_SOURCES,
  PUBLIC_SOURCE_LABELS,
  type PublicDataEntry,
  type PublicSource,
} from "./types";

export const PUBLIC_DATA_CACHE_MS = 24 * 60 * 60 * 1000;
export const PUBLIC_SOURCE_TIMEOUT_MS = 45_000;
/** A source that failed is not tried again for this long (stable paging). */
export const FAILED_SOURCE_RETRY_MS = 5 * 60 * 1000;
/** ČHMÚ serves a 10–15 MB file per station, so weather gets longer. */
export const WEATHER_TIMEOUT_MS = 150_000;
/** Munipolis only serves its latest posts. */
const MUNIPOLIS_YEARS = 2;
const NO_ICO = "chybí IČO obce";
const NO_CSU_CODE = "chybí kód obce ČSÚ";

export interface PublicSourceStatus {
  source: PublicSource;
  label: string;
  applies: boolean;
  reason?: string;
}

export interface PublicData {
  year: number;
  entries: PublicDataEntry[];
  failed: { source: PublicSource; label: string; error: string }[];
  notApplicable: PublicSourceStatus[];
}

export type LoadPublicDataDeps = {
  chmuService: ChmuService;
  budgetService: BudgetService;
  populationService: PopulationService;
  munipolisService: MunipolisService;
  municipalitySourceRepository: MunicipalitySourceRepository;
};

/** Which public sources can be read for the municipality and year, and why not. */
export function publicSourcesFor(
  m: Pick<Municipality, "ico" | "cisObce" | "nutsOkres" | "munipolisSlug">,
  year: number,
  now: Date = new Date(),
): PublicSourceStatus[] {
  const reasonNot = (source: PublicSource): string | undefined => {
    switch (source) {
      case "budget":
        return m.ico ? undefined : NO_ICO;
      case "population":
        return m.cisObce ? undefined : NO_CSU_CODE;
      case "elections":
        if (!hasElectionsIn(year)) return `v roce ${year} nebyly volby`;
        return m.cisObce && m.nutsOkres ? undefined : NO_CSU_CODE;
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

const cache = new Map<string, { at: number; entries: PublicDataEntry[] }>();

/**
 * The cache key of a source: the municipality and year plus the municipality
 * fields that source's reader uses, so data filled in later (codes, location)
 * is read fresh instead of served from a stale success or failure.
 */
function sourceKey(
  source: PublicSource,
  municipality: Municipality,
  year: number,
): string {
  const m = municipality;
  const ctx = (m.context ?? {}) as { lat?: number; lon?: number };
  const used: unknown[] = (() => {
    switch (source) {
      case "weather":
        return [ctx.lat, ctx.lon];
      case "elections":
        return [m.cisObce, m.nutsOkres];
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

/** For tests. */
export function clearPublicDataCache(): void {
  cache.clear();
  failures.clear();
}

function readSource(
  deps: LoadPublicDataDeps,
  source: PublicSource,
  municipality: Municipality,
  year: number,
): Promise<PublicDataEntry[]> {
  switch (source) {
    case "wikipedia":
      return readWikipediaEvents(year);
    case "weather":
      return readWeather(deps, municipality, year);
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

/** An attempt and, when it fails, exactly one more; an abort is never retried. */
async function readWithRetry(
  run: () => Promise<PublicDataEntry[]>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<PublicDataEntry[]> {
  try {
    return await attempt(run, timeoutMs, signal);
  } catch {
    if (signal?.aborted) throw signal.reason;
    return attempt(run, timeoutMs, signal);
  }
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

  const statuses = publicSourcesFor(municipality, year).filter(
    (s) => !sources || sources.includes(s.source),
  );
  const applicable = statuses.filter((s) => s.applies);
  const result: PublicData = {
    year,
    entries: [],
    failed: [],
    notApplicable: statuses.filter((s) => !s.applies),
  };

  type Outcome =
    | { status: PublicSourceStatus; entries: PublicDataEntry[] }
    | { status: PublicSourceStatus; error: string };
  // Settled, not all: an abort rejects every source in flight, and each one
  // marks its row before the load rejects.
  const settled = await Promise.allSettled(
    applicable.map(async (status): Promise<Outcome> => {
      const href = sourceHref(status.source, year, municipality);
      const shown = { label: status.label, ...(href && { href }) };
      const key = sourceKey(status.source, municipality, year);
      const hit = cache.get(key);
      if (hit && Date.now() - hit.at < PUBLIC_DATA_CACHE_MS) {
        report?.({
          ...shown,
          state: "done",
          note: entriesNote(hit.entries.length),
        });
        return { status, entries: hit.entries };
      }
      const failure = failures.get(key);
      if (failure && Date.now() - failure.at < FAILED_SOURCE_RETRY_MS) {
        report?.({ ...shown, state: "failed", note: failure.error });
        return { status, error: failure.error };
      }
      report?.({ ...shown, state: "running" });
      try {
        const entries = await readWithRetry(
          () => readSource(deps, status.source, municipality, year),
          status.source === "weather"
            ? WEATHER_TIMEOUT_MS
            : PUBLIC_SOURCE_TIMEOUT_MS,
          abortSignal,
        );
        cache.set(key, { at: Date.now(), entries });
        failures.delete(key);
        report?.({
          ...shown,
          state: "done",
          note: entriesNote(entries.length),
        });
        return { status, entries };
      } catch (e) {
        if (abortSignal?.aborted) {
          report?.({ ...shown, state: "failed", note: "přerušeno" });
          throw abortSignal.reason;
        }
        const error = shortError("[loadPublicData]", status.source, e);
        failures.set(key, { at: Date.now(), error });
        report?.({ ...shown, state: "failed", note: error });
        return { status, error };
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
    if ("error" in o) {
      result.failed.push({
        source: o.status.source,
        label: o.status.label,
        error: o.error,
      });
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
  const skipped = new Set(data.notApplicable.map((s) => s.source));
  const blocks: string[] = [];
  for (const source of PUBLIC_SOURCES) {
    if (skipped.has(source)) continue;
    const label = PUBLIC_SOURCE_LABELS[source];
    const failure = failed.get(source);
    const items = bySource.get(source) ?? [];
    if (failure) {
      blocks.push(`## ${label}: teď se nepodařilo stáhnout (${failure.error})`);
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
