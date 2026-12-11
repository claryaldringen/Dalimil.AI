import type { Municipality } from "@/domain/entities";
import { isNotPublished } from "../public-data/not-published";
import type { PublicDataEntry } from "../public-data/types";
import type {
  PopulationService,
  PopulationData,
} from "@/domain/services/population-service";

function buildPopulationContent(data: PopulationData, year: number): string {
  return [
    `Počet obyvatel k 1. 1. ${year}: ${data.populationStart}`,
    `Počet obyvatel k 31. 12. ${year}: ${data.populationEnd}`,
    `Živě narození: ${data.births}`,
    `Zemřelí: ${data.deaths}`,
    `Přistěhovalí: ${data.immigrated}`,
    `Vystěhovalí: ${data.emigrated}`,
    `Přirozený přírůstek: ${data.naturalIncrease}`,
    `Celkový přírůstek: ${data.totalIncrease}`,
    `Sňatky: ${data.marriages}`,
    `Rozvody: ${data.divorces}`,
  ].join("\n");
}

function populationEntry(data: PopulationData, year: number): PublicDataEntry {
  return {
    source: "population",
    title: `Pohyb obyvatelstva ${year}`,
    content: buildPopulationContent(data, year),
    type: "statistic",
    category: "population",
    date: new Date(`${year}-12-31`),
    dateEnd: null,
    sourceUrl: `https://csu.gov.cz/produkty/pohyb-obyvatel`,
    tags: ["obyvatelstvo", "csu"],
  };
}

/**
 * The municipality's population movement in the year, from ČSÚ; none when
 * ČSÚ has not published the year (yet).
 */
export async function readPopulation(
  deps: { populationService: PopulationService },
  municipality: Municipality,
  year: number,
): Promise<PublicDataEntry[]> {
  if (!municipality.cisObce) return [];
  let data: PopulationData;
  try {
    data = await deps.populationService.fetchPopulationData(
      municipality.cisObce,
      year,
    );
  } catch (e) {
    if (isNotPublished(e)) return [];
    throw e;
  }
  return [populationEntry(data, year)];
}
