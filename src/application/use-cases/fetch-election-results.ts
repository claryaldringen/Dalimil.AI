import { createHash } from "crypto";
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import type { MunicipalitySourceRepository } from "@/domain/repositories/municipality-source-repository";
import type { UserRepository } from "@/domain/repositories/user-repository";
import type { KnowledgeItem } from "@/domain/entities";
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
  let typesToFetch: ElectionType[];
  if (electionTypeIds && electionTypeIds.length > 0) {
    typesToFetch = ELECTION_TYPES.filter((et) =>
      electionTypeIds.includes(et.id),
    );
  } else {
    typesToFetch = ELECTION_TYPES.filter((et) => et.years.includes(year));
  }

  console.log(
    `[fetchElectionResults] Fetching ${typesToFetch.length} election types for ${municipality.name} (${cisObce}), year ${year}`,
  );

  // 5. Process each election type
  let totalFetched = 0;
  let totalSkipped = 0;
  const itemsToCreate: Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">[] =
    [];

  for (const electionType of typesToFetch) {
    // Compute dedup hash
    const hash = computeElectionHash(cisObce, electionType.id, year);

    // Check duplicate
    const existing = await deps.knowledgeItemRepository.findByContentHash(
      municipalityId,
      hash,
    );
    if (existing) {
      totalSkipped++;
      console.log(
        `[fetchElectionResults] Skipping duplicate: ${electionType.id} ${year}`,
      );
      continue;
    }

    // Skip senate elections (complex obvody structure)
    if (electionType.id === "senate") {
      console.log(
        `[fetchElectionResults] Skipping senate elections (complex obvody structure)`,
      );
      continue;
    }

    // Fetch results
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
      const msg = `Failed to fetch ${electionType.id} ${year}: ${err}`;
      console.log(`[fetchElectionResults] ${msg}`);
      errors.push(msg);
      continue;
    }

    if (!result) {
      console.log(
        `[fetchElectionResults] No results found for ${electionType.id} ${year}`,
      );
      continue;
    }

    totalFetched++;

    // 6. Format content
    const content = formatElectionContent(
      electionType,
      year,
      municipality.name,
      result,
    );

    // 7. Build KnowledgeItem
    const topParties = result.parties
      .filter((p) => p.votes > 0)
      .map((p) => ({
        name: p.partyName,
        votes: p.votes,
        percentage: p.percentage,
      }));

    itemsToCreate.push({
      municipalityId,
      title: `${electionType.label} ${year} — ${municipality.name}`,
      content,
      type: "statistic" as const,
      category: "volby",
      sourceType: "api" as const,
      sourceId: source.id,
      sourceUrl: sourceUrl!,
      contentHash: hash,
      date: new Date(year, 6, 1), // midpoint of year (July 1)
      dateEnd: null,
      confidence: 0.95,
      verified: false,
      relevance: 0.9,
      tags: ["volby", electionType.tag],
      metadata: {
        electionType: electionType.id,
        turnoutPercent: result.turnoutPercent,
        registeredVoters: result.registeredVoters,
        validVotes: result.validVotes,
        topParties,
      },
      createdBy,
    });
  }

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
