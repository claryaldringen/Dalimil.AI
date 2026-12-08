import type {
  KnowledgeItemRepository,
  MunicipalityRepository,
} from "@/domain/repositories";
import {
  PUBLIC_SOURCES,
  PUBLIC_SOURCE_LABELS,
  publicSourceOf,
  type PublicSource,
} from "./chronicle-sources";

export interface PublicDataStatus {
  source: PublicSource;
  label: string;
  /** Items of the source dated in the year. */
  items: number;
  /** When the newest of them was downloaded (ISO), or null. */
  fetchedAt: string | null;
  /** What the municipality lacks for the source, in Czech. */
  needs?: string;
}

/** The whole calendar year, for date filters. */
export function yearRange(year: number): { from: Date; to: Date } {
  return {
    from: new Date(`${year}-01-01T00:00:00.000Z`),
    to: new Date(`${year}-12-31T23:59:59.999Z`),
  };
}

/** Per public source: how many items the year has and when they came. */
export async function publicDataStatus(
  deps: {
    knowledgeItemRepository: Pick<
      KnowledgeItemRepository,
      "findByMunicipality"
    >;
    municipalityRepository: Pick<MunicipalityRepository, "findById">;
  },
  municipalityId: string,
  year: number,
): Promise<PublicDataStatus[]> {
  const [items, municipality] = await Promise.all([
    deps.knowledgeItemRepository.findByMunicipality(municipalityId, {
      sourceType: "api",
      dateRange: yearRange(year),
    }),
    deps.municipalityRepository.findById(municipalityId),
  ]);

  const needs: Partial<Record<PublicSource, string>> = {
    ...(!municipality?.ico && { budget: "Obec nemá IČO." }),
    ...(!municipality?.cisObce && {
      population: "Doplňte kód obce ČSÚ v údajích o obci.",
    }),
    ...(!municipality?.munipolisSlug && {
      munipolis: "Doplňte profil obce na Munipolis v údajích o obci.",
    }),
  };

  return PUBLIC_SOURCES.map((source) => {
    const own = items.filter((i) => publicSourceOf(i) === source);
    const newest = own.reduce<Date | null>(
      (max, i) => (!max || i.createdAt > max ? i.createdAt : max),
      null,
    );
    return {
      source,
      label: PUBLIC_SOURCE_LABELS[source],
      items: own.length,
      fetchedAt: newest?.toISOString() ?? null,
      ...(needs[source] && { needs: needs[source] }),
    };
  });
}
