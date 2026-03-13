import { createHash } from "crypto";
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import type { MunicipalitySourceRepository } from "@/domain/repositories/municipality-source-repository";
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type { UserRepository } from "@/domain/repositories/user-repository";
import type { PopulationService } from "@/domain/services/population-service";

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

export async function fetchPopulation(
  deps: FetchPopulationDeps,
  municipalityId: string,
  year: number,
): Promise<FetchPopulationResult> {
  // 1. Load municipality, validate cisObce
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

  // 2. Get or create MunicipalitySource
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

  // 3. Find attribution user
  const users = await deps.userRepository.findByMunicipality(municipalityId);
  const createdBy = users[0]?.id;
  if (!createdBy) {
    throw new Error("No users found for municipality");
  }

  // 4. Check for duplicate via content hash
  const hash = createHash("sha256")
    .update(`population:${municipality.cisObce}:${year}`)
    .digest("hex");

  const existing = await deps.knowledgeItemRepository.findByContentHash(
    municipalityId,
    hash,
  );
  if (existing) {
    return { totalCreated: 0 };
  }

  // 5. Fetch population data
  try {
    const data = await deps.populationService.fetchPopulationData(
      municipality.cisObce,
      year,
    );

    // 6. Build knowledge item content
    const content = [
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

    await deps.knowledgeItemRepository.createMany([
      {
        municipalityId,
        title: `Pohyb obyvatelstva ${year}`,
        content,
        type: "statistic" as const,
        category: "population",
        sourceType: "api" as const,
        sourceId: source.id,
        sourceUrl: `https://csu.gov.cz/produkty/pohyb-obyvatel`,
        contentHash: hash,
        date: new Date(`${year}-12-31`),
        dateEnd: null,
        confidence: 1.0,
        verified: true,
        relevance: 0.9,
        tags: ["obyvatelstvo", "csu"],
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
      },
    ]);

    await deps.municipalitySourceRepository.update(source.id, {
      lastFetchAt: new Date(),
      lastError: null,
    });

    return { totalCreated: 1 };
  } catch (e) {
    const errorMsg = e instanceof Error ? e.message : String(e);

    await deps.municipalitySourceRepository.update(source.id, {
      lastFetchAt: new Date(),
      lastError: errorMsg,
    });

    throw e;
  }
}
