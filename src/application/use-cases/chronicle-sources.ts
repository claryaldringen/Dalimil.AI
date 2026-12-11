/**
 * Data sources behind a chronicle year: what public data is missing, fetching
 * it, and how well each chronicle section is covered by knowledge items.
 *
 * Moved out of the former /api/chronicle/prepare/auto-fetch route so the chat
 * agent can call it as a tool.
 */

import { createHash } from "crypto";
import type { KnowledgeItem, Municipality } from "@/domain/entities";
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import type { MunicipalitySourceRepository } from "@/domain/repositories/municipality-source-repository";
import type { UserRepository } from "@/domain/repositories/user-repository";
import type {
  BudgetService,
  MunicipalityBudget,
  ChmuService,
  MunipolisService,
  PopulationService,
} from "@/domain/services";
import { fetchWikipediaEvents } from "./fetch-wikipedia-events";
import { fetchWeather } from "./fetch-weather";
import { fetchElectionResults, hasElectionsIn } from "./fetch-election-results";
import { isMaterialOfYear } from "../chronicle/materials";
import { fetchPopulationBulk } from "./fetch-population";
import { fetchMunipolis } from "./fetch-munipolis";
import { PUBLIC_SOURCES, PUBLIC_SOURCE_LABELS } from "../public-data/types";
import type { PublicDataEntry, PublicSource } from "../public-data/types";

export { PUBLIC_SOURCES, PUBLIC_SOURCE_LABELS };
export type { PublicSource };

export interface ChronicleSourcesDeps {
  knowledgeItemRepository: KnowledgeItemRepository;
  municipalityRepository: MunicipalityRepository;
  municipalitySourceRepository: MunicipalitySourceRepository;
  userRepository: UserRepository;
  chmuService: ChmuService;
  budgetService: BudgetService;
  populationService: PopulationService;
  munipolisService: MunipolisService;
}

export interface FetchResult {
  source: PublicSource;
  label: string;
  /** The public page of the source, for the user to open. */
  href?: string;
  ok: boolean;
  created?: number;
  error?: string;
}

/** The public page of a source, as far as the municipality tells it. */
export function sourceHref(
  source: PublicSource,
  year: number,
  municipality: { ico?: string | null; munipolisSlug?: string | null } | null,
): string | undefined {
  switch (source) {
    case "wikipedia":
      // The year's article that fetchWikipediaEvents reads.
      return `https://cs.wikipedia.org/wiki/${year}`;
    case "weather":
      return "https://www.chmi.cz/";
    case "elections":
      return "https://www.volby.cz/";
    case "budget":
      return municipality?.ico
        ? `https://monitor.statnipokladna.gov.cz/ucetni-jednotka/${municipality.ico}/`
        : "https://monitor.statnipokladna.gov.cz/";
    case "population":
      return "https://csu.gov.cz/produkty/pohyb-obyvatel";
    case "munipolis":
      return municipality?.munipolisSlug
        ? `https://${municipality.munipolisSlug}.munipolis.cz`
        : undefined;
  }
}

/**
 * Which public source an item came from, by the marks each fetcher leaves.
 * Munipolis goes first: its announcements carry topic categories (volby…).
 */
export function publicSourceOf(
  item: Pick<KnowledgeItem, "category" | "tags">,
): PublicSource | null {
  const tags = item.tags ?? [];
  if (tags.includes("munipolis")) return "munipolis";
  // The year's events; the municipality's own article is tagged
  // "wikipedie" too, but it is not this source.
  if (
    tags.includes("wikipedie") &&
    (tags.includes("republika") || tags.includes("svet"))
  ) {
    return "wikipedia";
  }
  if (item.category === "pocasi" || tags.includes("pocasi")) return "weather";
  if (item.category === "volby" || tags.includes("volby")) return "elections";
  if (item.category === "finance" || tags.includes("rozpocet")) return "budget";
  if (item.category === "population") return "population";
  return null;
}

/** Items relevant to a chronicle year (undated items, ±2 years window). */
export function filterItemsForYear<T extends { date: Date | null }>(
  items: T[],
  year: number,
): T[] {
  return items.filter(
    (i) => !i.date || Math.abs(i.date.getFullYear() - year) <= 2,
  );
}

function hasContent(item: KnowledgeItem, minLength: number): boolean {
  return (item.content?.length ?? 0) > minLength;
}

function isUsableBudget(item: KnowledgeItem): boolean {
  const meta = item.metadata as Record<string, unknown> | null;
  if (meta?.totalRevenue && Number(meta.totalRevenue) > 0) return true;
  return hasContent(item, 50);
}

/**
 * Returns public sources that have no usable data for the year yet. Removes
 * stale empty budget items so that they do not block a re-fetch.
 */
export async function findMissingPublicSources(
  deps: Pick<
    ChronicleSourcesDeps,
    "knowledgeItemRepository" | "municipalityRepository"
  >,
  municipalityId: string,
  year: number,
): Promise<PublicSource[]> {
  const municipality =
    await deps.municipalityRepository.findById(municipalityId);
  if (!municipality) throw new Error("Obec nenalezena");

  const all =
    await deps.knowledgeItemRepository.findByMunicipality(municipalityId);
  // Only the year's own data is in the year's materials, so only that
  // counts as there: last year's weather does not stand in for this year's.
  const items = all.filter((i) => isMaterialOfYear(i, year));

  const isBudget = (i: KnowledgeItem) =>
    i.category === "finance" || i.tags?.includes("rozpocet");
  for (const stale of filterItemsForYear(all, year).filter(
    (i) => isBudget(i) && !isUsableBudget(i),
  )) {
    await deps.knowledgeItemRepository.delete(stale.id);
  }

  const has = {
    wikipedia: items.some(
      (i) =>
        publicSourceOf(i) === "wikipedia" &&
        i.date?.getFullYear() === year &&
        hasContent(i, 20),
    ),
    weather: items.some(
      (i) =>
        (i.category === "pocasi" || i.tags?.includes("pocasi")) &&
        hasContent(i, 20),
    ),
    // A year without elections has nothing to download.
    elections:
      !hasElectionsIn(year) ||
      items.some(
        (i) =>
          (i.category === "volby" || i.tags?.includes("volby")) &&
          hasContent(i, 20),
      ),
    budget: items.some((i) => isBudget(i) && isUsableBudget(i)),
    population: items.some(
      (i) => i.category === "population" && hasContent(i, 20),
    ),
    // Munipolis gives the latest posts only, whatever the year: posts of
    // the years around count, as downloading again brings no older ones.
    munipolis: filterItemsForYear(all, year).some(
      (i) => i.tags?.includes("munipolis") && hasContent(i, 10),
    ),
  };

  const missing: PublicSource[] = [];
  if (!has.wikipedia) missing.push("wikipedia");
  if (!has.weather) missing.push("weather");
  if (!has.elections) missing.push("elections");
  if (!has.budget && municipality.ico) missing.push("budget");
  if (!has.population && municipality.cisObce) missing.push("population");
  if (!has.munipolis && municipality.munipolisSlug) missing.push("munipolis");
  return missing;
}

const formatCzk = (n: number) =>
  new Intl.NumberFormat("cs-CZ", { maximumFractionDigits: 0 }).format(n);

function topBudgetLines(rows: { nazev: string; skutecnost: number }[]) {
  return rows
    .filter((r) => r.skutecnost !== 0)
    .sort((a, b) => Math.abs(b.skutecnost) - Math.abs(a.skutecnost))
    .slice(0, 10)
    .map((r) => `  ${r.nazev}: ${formatCzk(r.skutecnost)} Kč`);
}

function budgetEntry(
  ico: string,
  budget: MunicipalityBudget,
  year: number,
): PublicDataEntry {
  return {
    source: "budget",
    title: `Rozpočet obce ${year} – souhrn`,
    content: [
      `Celkové příjmy: ${formatCzk(budget.totalRevenue)} Kč`,
      `Celkové výdaje: ${formatCzk(budget.totalExpenditure)} Kč`,
      `Saldo: ${formatCzk(budget.balance)} Kč`,
      "",
      "Hlavní příjmy:",
      ...topBudgetLines(budget.revenue),
      "",
      "Hlavní výdaje:",
      ...topBudgetLines(budget.expenditure),
    ].join("\n"),
    type: "statistic",
    category: "finance",
    date: new Date(`${year}-12-31`),
    dateEnd: null,
    sourceUrl: `https://monitor.statnipokladna.gov.cz/ucetni-jednotka/${ico}/rozpocet/souhrnny?rad=t&obdobi=${String(year).slice(2)}12`,
    tags: ["rozpocet", "monitor-sp"],
  };
}

function hasBudgetFigures(budget: MunicipalityBudget | undefined) {
  return (
    !!budget && (budget.totalRevenue !== 0 || budget.totalExpenditure !== 0)
  );
}

/** The municipality's budget summary of the year; none when it has no figures. */
export async function readBudget(
  deps: { budgetService: BudgetService },
  municipality: Municipality,
  year: number,
): Promise<PublicDataEntry[]> {
  if (!municipality.ico) return [];
  const budgets = await deps.budgetService.fetchBudgetsForIcos(
    [municipality.ico],
    year,
  );
  const budget = budgets.get(municipality.ico);
  if (!budget || !hasBudgetFigures(budget)) return [];
  return [budgetEntry(municipality.ico, budget, year)];
}

async function fetchBudget(
  deps: ChronicleSourcesDeps,
  year: number,
  fallbackUserId: string,
): Promise<number> {
  // One download serves all registered municipalities.
  const eligible = (await deps.municipalityRepository.findAll()).filter(
    (m) => m.ico,
  );
  if (eligible.length === 0) return 0;

  const budgets = await deps.budgetService.fetchBudgetsForIcos(
    eligible.map((m) => m.ico!),
    year,
  );

  let created = 0;
  for (const m of eligible) {
    const budget = budgets.get(m.ico!);
    if (!budget || !hasBudgetFigures(budget)) continue;

    const existing = await deps.knowledgeItemRepository.findByMunicipality(
      m.id,
      { category: "finance", type: "statistic" },
    );
    if (
      existing.some((i) => i.date?.getFullYear() === year && isUsableBudget(i))
    )
      continue;

    const users = await deps.userRepository.findByMunicipality(m.id);
    const entry = budgetEntry(m.ico!, budget, year);
    await deps.knowledgeItemRepository.createMany([
      {
        municipalityId: m.id,
        title: entry.title,
        content: entry.content,
        type: entry.type,
        category: entry.category,
        sourceType: "api",
        sourceId: null,
        sourceUrl: entry.sourceUrl,
        contentHash: createHash("sha256")
          .update(`budget:${m.ico}:${year}`)
          .digest("hex"),
        date: entry.date,
        dateEnd: entry.dateEnd,
        confidence: 1.0,
        verified: true,
        relevance: 0.9,
        tags: entry.tags,
        metadata: {
          totalRevenue: budget.totalRevenue,
          totalExpenditure: budget.totalExpenditure,
          balance: budget.balance,
        },
        createdBy: users[0]?.id ?? fallbackUserId,
      },
    ]);
    created++;
  }
  return created;
}

async function fetchOne(
  deps: ChronicleSourcesDeps,
  source: PublicSource,
  municipalityId: string,
  year: number,
  userId: string,
): Promise<number> {
  switch (source) {
    case "wikipedia":
      return (await fetchWikipediaEvents(deps, municipalityId, year))
        .totalCreated;
    case "weather":
      return (await fetchWeather(deps, municipalityId, year)).created;
    case "elections":
      return (await fetchElectionResults(deps, municipalityId, year))
        .totalCreated;
    case "budget":
      return fetchBudget(deps, year, userId);
    case "population":
      return (await fetchPopulationBulk(deps, year)).totalCreated;
    case "munipolis":
      return (await fetchMunipolis(deps, municipalityId)).totalCreated;
  }
}

/** Fetches the given public sources one after another; never throws. */
const MAX_ERROR_CHARS = 200;

/**
 * The error as the model and the user get it: a short message as it is, a
 * long technical one (e.g. a failed SQL query) only in the server log.
 */
export function shortError(source: PublicSource, e: unknown): string {
  const message = e instanceof Error ? e.message : String(e);
  if (message.length <= MAX_ERROR_CHARS) return message;
  console.error(`[fetchPublicSources] ${source} failed:`, e);
  return "Technická chyba při ukládání – podrobnosti jsou v logu serveru.";
}

export async function fetchPublicSources(
  deps: ChronicleSourcesDeps,
  input: {
    municipalityId: string;
    year: number;
    userId: string;
    sources: PublicSource[];
  },
  callbacks: {
    /** Before a source is fetched. */
    onStart?: (started: Pick<FetchResult, "source" | "label" | "href">) => void;
    /** After a source is fetched or failed. */
    onDone?: (result: FetchResult) => void;
  } = {},
): Promise<FetchResult[]> {
  // Only for the sources' pages: a failed lookup leaves them out.
  let municipality: Awaited<
    ReturnType<ChronicleSourcesDeps["municipalityRepository"]["findById"]>
  > = null;
  try {
    municipality = await deps.municipalityRepository.findById(
      input.municipalityId,
    );
  } catch {
    municipality = null;
  }
  const results: FetchResult[] = [];
  for (const source of input.sources) {
    const label = PUBLIC_SOURCE_LABELS[source];
    const href = sourceHref(source, input.year, municipality);
    callbacks.onStart?.({ source, label, href });
    let result: FetchResult;
    try {
      const created = await fetchOne(
        deps,
        source,
        input.municipalityId,
        input.year,
        input.userId,
      );
      result = { source, label, href, ok: true, created };
    } catch (e) {
      result = { source, label, href, ok: false, error: shortError(source, e) };
    }
    results.push(result);
    callbacks.onDone?.(result);
  }
  return results;
}
