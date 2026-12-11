import { createHash } from "crypto";
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import type { MunicipalitySourceRepository } from "@/domain/repositories/municipality-source-repository";
import type { UserRepository } from "@/domain/repositories/user-repository";
import type { KnowledgeItem, Municipality } from "@/domain/entities";
import type { PublicDataEntry } from "../public-data/types";
import {
  ELECTION_TYPES,
  buildMunicipalElectionUrl,
} from "@/infrastructure/csu-elections/election-types";
import type { ElectionType } from "@/infrastructure/csu-elections/election-types";
import {
  fetchDistrictElectionResults,
  fetchMunicipalElectionResults,
} from "@/infrastructure/csu-elections/csu-elections-client";
import type { MunicipalityElectionResult } from "@/infrastructure/csu-elections/csu-elections-client";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface FetchElectionResultsDeps {
  knowledgeItemRepository: KnowledgeItemRepository;
  municipalityRepository: MunicipalityRepository;
  municipalitySourceRepository: MunicipalitySourceRepository;
  userRepository: UserRepository;
}

export interface FetchElectionResultsResult {
  totalFetched: number;
  totalCreated: number;
  totalSkipped: number;
  errors: string[];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function computeElectionHash(
  cisObce: string,
  electionTypeId: string,
  year: number,
): string {
  return createHash("sha256")
    .update("election:" + cisObce + ":" + electionTypeId + ":" + year)
    .digest("hex");
}

function formatElectionContent(
  electionType: ElectionType,
  year: number,
  municipalityName: string,
  result: MunicipalityElectionResult,
): string {
  const lines: string[] = [];

  lines.push(`${electionType.label} ${year} — ${municipalityName}`);
  lines.push("");

  // Turnout
  const turnout = result.turnoutPercent.toFixed(1).replace(".", ",");
  lines.push(
    `Účast: ${turnout} % (${result.envelopesIssued} ze ${result.registeredVoters} zapsaných voličů, ${result.validVotes} platných hlasů)`,
  );
  lines.push("");

  // Party results
  lines.push("Výsledky:");
  result.parties.forEach((party, index) => {
    const pct = party.percentage.toFixed(2).replace(".", ",");
    lines.push(
      `${index + 1}. ${party.partyName} — ${party.votes} hlasů (${pct} %)`,
    );

    // Preference votes for candidates of this party
    const partyCandidates = result.candidates.filter(
      (c) => c.partyName === party.partyName && c.preferenceVotes > 0,
    );
    if (partyCandidates.length > 0) {
      const prefList = partyCandidates
        .map((c) => `${c.name} (${c.preferenceVotes})`)
        .join(", ");
      lines.push(`   Preferenční hlasy: ${prefList}`);
    }
  });

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Use case
// ---------------------------------------------------------------------------

/** Whether Czech voters went to the polls in the year. */
export function hasElectionsIn(year: number): boolean {
  return ELECTION_TYPES.some((et) => et.years.includes(year));
}

function electionTypesOf(year: number, electionTypeIds?: string[]) {
  return electionTypeIds && electionTypeIds.length > 0
    ? ELECTION_TYPES.filter((et) => electionTypeIds.includes(et.id))
    : ELECTION_TYPES.filter((et) => et.years.includes(year));
}

interface ElectionReading {
  electionType: ElectionType;
  entry: PublicDataEntry;
  /** The figures behind the entry, for the saved item. */
  metadata: Record<string, unknown>;
}

/** Reads the municipality's results of the given election types. */
async function readElectionTypes(
  municipality: Municipality,
  year: number,
  types: ElectionType[],
  errors: string[],
  tally?: { answered: number },
): Promise<ElectionReading[]> {
  const { cisObce, nutsOkres } = municipality;
  if (!cisObce || !nutsOkres) return [];
  const readings: ElectionReading[] = [];

  for (const electionType of types) {
    // Skip senate elections (complex obvody structure)
    if (electionType.id === "senate") {
      console.log(
        `[fetchElectionResults] Skipping senate elections (complex obvody structure)`,
      );
      continue;
    }

    let result: MunicipalityElectionResult | null = null;
    let sourceUrl: string;

    try {
      if (electionType.id === "municipal") {
        sourceUrl = buildMunicipalElectionUrl(year, cisObce);
        result = await fetchMunicipalElectionResults(sourceUrl, cisObce);
      } else {
        const url = electionType.buildUrl(year, nutsOkres);
        if (!url) {
          console.log(
            `[fetchElectionResults] No URL for ${electionType.id} ${year}`,
          );
          continue;
        }
        sourceUrl = url;
        result = await fetchDistrictElectionResults(url, cisObce);
      }
    } catch (err) {
      // Not published yet (e.g. this year before the vote): nothing, not a failure.
      if ((err as { status?: number } | null)?.status === 404) {
        if (tally) tally.answered += 1;
        console.log(
          `[fetchElectionResults] ${electionType.id} ${year} not published`,
        );
        continue;
      }
      const msg = `Failed to fetch ${electionType.id} ${year}: ${err}`;
      console.log(`[fetchElectionResults] ${msg}`);
      errors.push(msg);
      continue;
    }

    if (tally) tally.answered += 1;
    if (!result) {
      console.log(
        `[fetchElectionResults] No results found for ${electionType.id} ${year}`,
      );
      continue;
    }

    readings.push({
      electionType,
      entry: {
        source: "elections",
        title: `${electionType.label} ${year} — ${municipality.name}`,
        content: formatElectionContent(
          electionType,
          year,
          municipality.name,
          result,
        ),
        type: "statistic",
        category: "volby",
        date: new Date(year, 6, 1), // midpoint of year (July 1)
        dateEnd: null,
        sourceUrl,
        tags: ["volby", electionType.tag],
      },
      metadata: {
        electionType: electionType.id,
        turnoutPercent: result.turnoutPercent,
        registeredVoters: result.registeredVoters,
        validVotes: result.validVotes,
        topParties: result.parties
          .filter((p) => p.votes > 0)
          .map((p) => ({
            name: p.partyName,
            votes: p.votes,
            percentage: p.percentage,
          })),
      },
    });
  }
  return readings;
}

/**
 * The municipality's results of the elections held in the year (or of the
 * given election types); none without its ČSÚ codes. Throws when nothing came
 * back because every download failed.
 */
export async function readElectionResults(
  _deps: { municipalitySourceRepository: MunicipalitySourceRepository },
  municipality: Municipality,
  year: number,
  electionTypeIds?: string[],
): Promise<PublicDataEntry[]> {
  const errors: string[] = [];
  const tally = { answered: 0 };
  const readings = await readElectionTypes(
    municipality,
    year,
    electionTypesOf(year, electionTypeIds),
    errors,
    tally,
  );
  if (readings.length === 0 && errors.length > 0 && tally.answered === 0) {
    throw new Error("ČSÚ teď nevrací výsledky voleb");
  }
  return readings.map((r) => r.entry);
}

export async function fetchElectionResults(
  deps: FetchElectionResultsDeps,
  municipalityId: string,
  year: number,
  electionTypeIds?: string[],
): Promise<FetchElectionResultsResult> {
  const errors: string[] = [];

  // 1. Look up municipality
  const municipality =
    await deps.municipalityRepository.findById(municipalityId);
  if (!municipality) {
    return {
      totalFetched: 0,
      totalCreated: 0,
      totalSkipped: 0,
      errors: ["Municipality not found"],
    };
  }

  const { cisObce, nutsOkres } = municipality;
  if (!cisObce || !nutsOkres) {
    return {
      totalFetched: 0,
      totalCreated: 0,
      totalSkipped: 0,
      errors: [
        "Municipality is missing cisObce or nutsOkres — configure them in municipality settings first",
      ],
    };
  }

  // 2. Find createdBy user
  const users = await deps.userRepository.findByMunicipality(municipalityId);
  const createdBy = users[0]?.id;
  if (!createdBy) {
    return {
      totalFetched: 0,
      totalCreated: 0,
      totalSkipped: 0,
      errors: ["No user found to attribute items to"],
    };
  }

  // 3. Get or create MunicipalitySource for csu_elections
  let source =
    await deps.municipalitySourceRepository.findByMunicipalityAndAdapter(
      municipalityId,
      "csu_elections",
    );

  if (!source) {
    source = await deps.municipalitySourceRepository.create({
      municipalityId,
      adapterId: "csu_elections",
      enabled: true,
      config: {},
      schedule: null,
      lastFetchAt: null,
      lastError: null,
    });
  }

  // 4. Determine which election types to fetch
  const typesToFetch = electionTypesOf(year, electionTypeIds);

  console.log(
    `[fetchElectionResults] Fetching ${typesToFetch.length} election types for ${municipality.name} (${cisObce}), year ${year}`,
  );

  // 5. Skip the types already saved
  let totalSkipped = 0;
  const missingTypes: ElectionType[] = [];
  for (const electionType of typesToFetch) {
    const existing = await deps.knowledgeItemRepository.findByContentHash(
      municipalityId,
      computeElectionHash(cisObce, electionType.id, year),
    );
    if (existing) {
      totalSkipped++;
      console.log(
        `[fetchElectionResults] Skipping duplicate: ${electionType.id} ${year}`,
      );
    } else {
      missingTypes.push(electionType);
    }
  }

  // 6. Read the rest and build the items
  const readings = await readElectionTypes(
    municipality,
    year,
    missingTypes,
    errors,
  );
  const totalFetched = readings.length;
  const itemsToCreate: Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">[] =
    readings.map(({ electionType, entry, metadata }) => ({
      municipalityId,
      title: entry.title,
      content: entry.content,
      type: entry.type,
      category: entry.category,
      sourceType: "api" as const,
      sourceId: source.id,
      sourceUrl: entry.sourceUrl,
      contentHash: computeElectionHash(cisObce, electionType.id, year),
      date: entry.date,
      dateEnd: entry.dateEnd,
      confidence: 0.95,
      verified: false,
      relevance: 0.9,
      tags: entry.tags,
      metadata,
      createdBy,
    }));

  // 8. Batch create and update source
  let totalCreated = 0;
  if (itemsToCreate.length > 0) {
    await deps.knowledgeItemRepository.createMany(itemsToCreate);
    totalCreated = itemsToCreate.length;
  }

  await deps.municipalitySourceRepository.update(source.id, {
    lastFetchAt: new Date(),
    lastError: errors.length > 0 ? errors.join("; ") : null,
  });

  console.log(
    `[fetchElectionResults] Done: fetched=${totalFetched}, created=${totalCreated}, skipped=${totalSkipped}, errors=${errors.length}`,
  );

  return { totalFetched, totalCreated, totalSkipped, errors };
}
