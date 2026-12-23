import type { ChronicleEntryRepository } from "@/domain/repositories/chronicle-entry-repository";
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import type { AiService, ResearchedFact } from "@/domain/services/ai-service";
import { NotFoundError } from "@/domain/errors";
import type { ActivityItem } from "@/lib/activity";
import { REVIEW_MODEL_ID } from "@/lib/constants";
import { loadYearMaterials, loadYearWebsite } from "./materials";
import { withUsageScope } from "@/lib/usage-scope";

/** Tag of the facts a year's research saved. */
export const RESEARCH_TAG = "research";
/** Titles of what is already known, given to the research. */
const MAX_KNOWN = 80;
const CATEGORIES = [
  "zastupitelstvo",
  "podnikani",
  "stavby",
  "kultura",
  "sport",
  "vzdelavani",
  "socialni",
  "zivotni_prostredi",
  "ostatni",
];

const hostOf = (url: string | null): string | null => {
  try {
    return url ? new URL(url).hostname.replace(/^www\./, "") : null;
  } catch {
    return null;
  }
};

/** A day of the year as a date; null for anything else. */
function dayOfYear(date: string | null, year: number): Date | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const day = new Date(`${date}T00:00:00.000Z`);
  return Number.isNaN(day.getTime()) || day.getUTCFullYear() !== year
    ? null
    : day;
}

/**
 * Which found facts are kept: with a page outside the sites already read
 * (and outside `exclude`, parts of addresses the caller does not want), and
 * one fact per page and title.
 */
export function keptFacts(
  facts: ResearchedFact[],
  options: { excludeHosts: string[]; exclude?: string[]; seen?: string[] },
): ResearchedFact[] {
  const seen = new Set(options.seen ?? []);
  return facts.filter((fact) => {
    const host = hostOf(fact.url);
    if (!host || !/^https?:\/\//.test(fact.url)) return false;
    if (!fact.title.trim() || !fact.content.trim()) return false;
    if (options.excludeHosts.some((h) => host === h || host.endsWith(`.${h}`)))
      return false;
    const address = fact.url.toLowerCase();
    if (options.exclude?.some((part) => address.includes(part.toLowerCase())))
      return false;
    const key = `${fact.url} ${fact.title.trim().toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Looks up on the internet what was published about the municipality in the
 * chronicle's year outside its own website – the regional press, results of
 * competitions and sport, fire brigades' interventions – and saves it as
 * facts from the internet (origin `web`), each with its page. What the
 * municipality's website says is already read, so its host is left out.
 * A second call adds only what is new.
 */
export async function researchYear(
  deps: {
    aiService: Pick<AiService, "researchYear">;
    chronicleEntryRepository: Pick<ChronicleEntryRepository, "findById">;
    municipalityRepository: Pick<MunicipalityRepository, "findById">;
    knowledgeItemRepository: Pick<
      KnowledgeItemRepository,
      "findByMunicipality" | "createMany"
    >;
  },
  input: {
    entryId: string;
    municipalityId: string;
    userId: string;
    /** Parts of addresses whose pages are not used (the eval's leak guard). */
    exclude?: string[];
    abortSignal?: AbortSignal;
    report?: (item: ActivityItem) => void;
  },
): Promise<{ saved: { title: string; url: string }[] }> {
  const entry = await deps.chronicleEntryRepository.findById(input.entryId);
  const municipality = await deps.municipalityRepository.findById(
    input.municipalityId,
  );
  if (!entry || !municipality)
    throw new NotFoundError("Chronicle", input.entryId);
  const year = entry.year;

  const label = "Hledání v tisku a na internetu";
  input.report?.({ label, state: "running" });

  const [website, materials] = await Promise.all([
    loadYearWebsite(deps, input.municipalityId, year),
    loadYearMaterials(deps, input.municipalityId, year),
  ]);
  const websiteHost = hostOf(municipality.websiteUrl);
  const excludeHosts = websiteHost ? [websiteHost] : [];

  let facts: ResearchedFact[];
  try {
    ({ facts } = await withUsageScope({ purpose: "research" }, () =>
      deps.aiService.researchYear(
        REVIEW_MODEL_ID,
        {
          municipalityName: municipality.name,
          district: municipality.district,
          region: municipality.region,
          year,
          known: [...website, ...materials]
            .filter((item) => item.type === "event")
            .map((item) => item.title)
            .slice(0, MAX_KNOWN),
          excludeHosts,
        },
        input.abortSignal,
      ),
    ));
  } catch (error) {
    input.report?.({ label, state: "failed", note: "nepodařilo se" });
    throw error;
  }

  const kept = keptFacts(facts, {
    excludeHosts,
    exclude: input.exclude,
    seen: materials
      .filter((item) => item.sourceType === "web" && item.sourceUrl)
      .map((item) => `${item.sourceUrl} ${item.title.trim().toLowerCase()}`),
  });
  await deps.knowledgeItemRepository.createMany(
    kept.map((fact) => ({
      municipalityId: input.municipalityId,
      title: fact.title.trim().slice(0, 200),
      content: fact.content.trim(),
      type: "event" as const,
      category: CATEGORIES.includes(fact.category) ? fact.category : "ostatni",
      sourceType: "web" as const,
      sourceId: null,
      sourceUrl: fact.url,
      contentHash: null,
      date: dayOfYear(fact.date, year),
      dateEnd: null,
      confidence: 0.8,
      verified: false,
      relevance: 0.8,
      tags: ["web", RESEARCH_TAG],
      metadata: { year },
      createdBy: input.userId,
    })),
  );
  input.report?.({
    label,
    state: "done",
    note: kept.length ? `nalezeno ${kept.length}` : "nic nového",
  });
  return { saved: kept.map((f) => ({ title: f.title, url: f.url })) };
}
