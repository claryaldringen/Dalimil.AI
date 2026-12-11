import type { MunicipalitySourceRepository } from "@/domain/repositories/municipality-source-repository";
import type { Municipality } from "@/domain/entities";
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
// Helpers
// ---------------------------------------------------------------------------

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

/** Reads the municipality's results of the given election types. */
async function readElectionTypes(
  municipality: Municipality,
  year: number,
  types: ElectionType[],
  errors: string[],
  tally: { answered: number },
): Promise<PublicDataEntry[]> {
  const { cisObce, nutsOkres } = municipality;
  if (!cisObce || !nutsOkres) return [];
  const readings: PublicDataEntry[] = [];

  for (const electionType of types) {
    // Skip senate elections (complex obvody structure)
    if (electionType.id === "senate") {
      console.log(
        `[readElectionResults] Skipping senate elections (complex obvody structure)`,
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
            `[readElectionResults] No URL for ${electionType.id} ${year}`,
          );
          continue;
        }
        sourceUrl = url;
        result = await fetchDistrictElectionResults(url, cisObce);
      }
    } catch (err) {
      // Not published yet (e.g. this year before the vote): nothing, not a failure.
      if ((err as { status?: number } | null)?.status === 404) {
        tally.answered += 1;
        console.log(
          `[readElectionResults] ${electionType.id} ${year} not published`,
        );
        continue;
      }
      const msg = `Failed to fetch ${electionType.id} ${year}: ${err}`;
      console.log(`[readElectionResults] ${msg}`);
      errors.push(msg);
      continue;
    }

    tally.answered += 1;
    if (!result) {
      console.log(
        `[readElectionResults] No results found for ${electionType.id} ${year}`,
      );
      continue;
    }

    readings.push({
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
  return readings;
}
