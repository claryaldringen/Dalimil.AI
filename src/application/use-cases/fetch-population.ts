import { createHash } from "crypto";
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import type { MunicipalitySourceRepository } from "@/domain/repositories/municipality-source-repository";
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type { UserRepository } from "@/domain/repositories/user-repository";
import type { Municipality } from "@/domain/entities";
import type { PublicDataEntry } from "../public-data/types";
import type {
  PopulationService,
  PopulationData,
} from "@/domain/services/population-service";

interface FetchPopulationDeps {
  municipalityRepository: MunicipalityRepository;
  municipalitySourceRepository: MunicipalitySourceRepository;
  knowledgeItemRepository: KnowledgeItemRepository;
  userRepository: UserRepository;
  populationService: PopulationService;
}

export interface FetchPopulationResult {
  totalCreated: number;
}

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

function populationHash(cisObce: string, year: number): string {
  return createHash("sha256")
    .update(`population:${cisObce}:${year}`)
    .digest("hex");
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

/** The municipality's population movement in the year, from ČSÚ. */
export async function readPopulation(
  deps: { populationService: PopulationService },
  municipality: Municipality,
  year: number,
): Promise<PublicDataEntry[]> {
  if (!municipality.cisObce) return [];
  const data = await deps.populationService.fetchPopulationData(
    municipality.cisObce,
    year,
  );
  return [populationEntry(data, year)];
}

/**
 * Fetch population data for a single municipality.
 */
export async function fetchPopulation(
  deps: FetchPopulationDeps,
  municipalityId: string,
  year: number,
): Promise<FetchPopulationResult> {
  const municipality =
    await deps.municipalityRepository.findById(municipalityId);
  if (!municipality) {
    throw new Error(`Municipality ${municipalityId} not found`);
  }
  if (!municipality.cisObce) {
    throw new Error(
      `Municipality ${municipality.name} does not have a ČSÚ code (cisObce)`,
    );
  }

  const hash = populationHash(municipality.cisObce, year);
  const existing = await deps.knowledgeItemRepository.findByContentHash(
    municipalityId,
    hash,
  );
  if (existing) {
    return { totalCreated: 0 };
  }

  const data = await deps.populationService.fetchPopulationData(
    municipality.cisObce,
    year,
  );

  const users = await deps.userRepository.findByMunicipality(municipalityId);
  const createdBy = users[0]?.id;
  if (!createdBy) {
    throw new Error("No users found for municipality");
  }

  let source =
    await deps.municipalitySourceRepository.findByMunicipalityAndAdapter(
      municipalityId,
      "csu_population",
    );
  if (!source) {
    source = await deps.municipalitySourceRepository.create({
      municipalityId,
      adapterId: "csu_population",
      enabled: true,
      config: {},
      schedule: null,
      lastFetchAt: null,
      lastError: null,
    });
  }

  await deps.knowledgeItemRepository.createMany([
    buildPopulationItem(municipalityId, data, year, hash, source.id, createdBy),
  ]);

  await deps.municipalitySourceRepository.update(source.id, {
    lastFetchAt: new Date(),
    lastError: null,
  });

  return { totalCreated: 1 };
}

/**
 * Download CSV once and save population data for ALL registered municipalities.
 */
export async function fetchPopulationBulk(
  deps: FetchPopulationDeps,
  year: number,
): Promise<FetchPopulationResult> {
  // 1. Download and parse CSV for all municipalities at once
  const allData = await deps.populationService.fetchAllPopulationData(year);

  // 2. Get all municipalities with cisObce
  const municipalities = await deps.municipalityRepository.findAll();
  const eligible = municipalities.filter((m) => m.cisObce);

  let totalCreated = 0;

  for (const municipality of eligible) {
    const cisObce = municipality.cisObce!;
    const data = allData.get(cisObce);
    if (!data) continue;

    // 3. Deduplicate
    const hash = populationHash(cisObce, year);
    const existing = await deps.knowledgeItemRepository.findByContentHash(
      municipality.id,
      hash,
    );
    if (existing) continue;

    // 4. Find user for attribution
    const users = await deps.userRepository.findByMunicipality(municipality.id);
    const createdBy = users[0]?.id;
    if (!createdBy) continue;

    // 5. Get or create source
    let source =
      await deps.municipalitySourceRepository.findByMunicipalityAndAdapter(
        municipality.id,
        "csu_population",
      );
    if (!source) {
      source = await deps.municipalitySourceRepository.create({
        municipalityId: municipality.id,
        adapterId: "csu_population",
        enabled: true,
        config: {},
        schedule: null,
        lastFetchAt: null,
        lastError: null,
      });
    }

    // 6. Create knowledge item
    await deps.knowledgeItemRepository.createMany([
      buildPopulationItem(
        municipality.id,
        data,
        year,
        hash,
        source.id,
        createdBy,
      ),
    ]);

    await deps.municipalitySourceRepository.update(source.id, {
      lastFetchAt: new Date(),
      lastError: null,
    });

    totalCreated++;
  }

  return { totalCreated };
}

function buildPopulationItem(
  municipalityId: string,
  data: PopulationData,
  year: number,
  hash: string,
  sourceId: string,
  createdBy: string,
) {
  const entry = populationEntry(data, year);
  return {
    municipalityId,
    title: entry.title,
    content: entry.content,
    type: entry.type,
    category: entry.category,
    sourceType: "api" as const,
    sourceId,
    sourceUrl: entry.sourceUrl,
    contentHash: hash,
    date: entry.date,
    dateEnd: entry.dateEnd,
    confidence: 1.0,
    verified: true,
    relevance: 0.9,
    tags: entry.tags,
    metadata: {
      populationStart: data.populationStart,
      populationEnd: data.populationEnd,
      births: data.births,
      deaths: data.deaths,
      immigrated: data.immigrated,
      emigrated: data.emigrated,
      naturalIncrease: data.naturalIncrease,
      totalIncrease: data.totalIncrease,
      marriages: data.marriages,
      divorces: data.divorces,
    },
    createdBy,
  };
}
