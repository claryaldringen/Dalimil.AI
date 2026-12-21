import type { MunicipalitySourceRepository } from "@/domain/repositories/municipality-source-repository";
import type { Municipality } from "@/domain/entities";
import { isNotPublished } from "../public-data/not-published";
import type { PublicDataEntry } from "../public-data/types";
import {
  ELECTION_TYPES,
  buildMunicipalElectionUrl,
  buildPresidentialCandidatesUrl,
  buildPresidentialUrl,
  buildSenateUrls,
  councilElectionBefore,
} from "@/infrastructure/csu-elections/election-types";
import { districtNuts } from "@/infrastructure/csu-elections/lookup-municipality-code";
import type { ElectionType } from "@/infrastructure/csu-elections/election-types";
import {
  fetchDistrictElectionResults,
  fetchMunicipalElectionResults,
  fetchPresidentialResults,
} from "@/infrastructure/csu-elections/csu-elections-client";
import { fetchSenateResults } from "@/infrastructure/csu-elections/senate-results";
import type { SenateResult } from "@/infrastructure/csu-elections/senate-results";
import type {
  ElectionComparison,
  MunicipalCouncilResult,
  MunicipalityElectionResult,
  PresidentialRound,
} from "@/infrastructure/csu-elections/csu-elections-client";

/**
 * The NUTS code of the municipality's district, where the election office
 * files its results: by the district's name when it is known – codes stored
 * before the lookup went by name can be empty or another district's – and
 * the stored code otherwise.
 */
export function electionDistrict(
  municipality: Pick<Municipality, "district" | "nutsOkres">,
): string | null {
  return (
    districtNuts(municipality.district ?? undefined, undefined) ??
    (municipality.nutsOkres || null)
  );
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const percent = (value: number, digits: number) =>
  `${value.toFixed(digits).replace(".", ",")} %`;

/** Where a comparison's numbers are from, in the locative. */
function areaOf(comparison: ElectionComparison): string {
  return comparison.name ? `v okrese ${comparison.name}` : "v celé republice";
}

/** The wider area's share next to a party's or candidate's own. */
function comparedShare(
  comparison: ElectionComparison | undefined,
  key: string,
  area = comparison ? areaOf(comparison) : "",
): string {
  const share = comparison?.percentages[key];
  return comparison && share !== undefined
    ? `; ${area} ${percent(share, 2)}`
    : "";
}

function comparedTurnout(
  comparison: ElectionComparison | undefined,
  area = comparison ? areaOf(comparison) : "",
): string {
  return comparison
    ? `; ${area} byla účast ${percent(comparison.turnoutPercent, 1)}`
    : "";
}

function formatElectionContent(
  electionType: ElectionType,
  year: number,
  municipalityName: string,
  result: MunicipalityElectionResult,
): string {
  const lines: string[] = [];

  lines.push(`${electionType.label} ${year} – ${municipalityName}`);
  lines.push("");

  // Turnout
  const turnout = result.turnoutPercent.toFixed(1).replace(".", ",");
  lines.push(
    `Účast: ${turnout} % (${result.envelopesIssued} ze ${result.registeredVoters} zapsaných voličů, ${result.validVotes} platných hlasů${comparedTurnout(result.district)})`,
  );
  lines.push("");

  // Party results
  lines.push("Výsledky:");
  result.parties.forEach((party, index) => {
    const pct = party.percentage.toFixed(2).replace(".", ",");
    lines.push(
      `${index + 1}. ${party.partyName} – ${party.votes} hlasů (${pct} %${comparedShare(result.district, String(party.partyCode))})`,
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

function formatCouncilContent(
  year: number,
  municipalityName: string,
  result: MunicipalCouncilResult,
): string {
  const lines = [
    `Volby do zastupitelstev obcí ${year} – ${municipalityName}`,
    "",
    `Volilo se ${result.seats} členů zastupitelstva. Účast: ${percent(result.turnoutPercent, 1)} (${result.envelopesIssued} ze ${result.registeredVoters} zapsaných voličů).`,
    "",
    "Kandidátní listiny (každý volič má tolik hlasů, kolik se volí členů zastupitelstva – hlasů je proto víc než voličů a nejsou to počty voličů):",
  ];
  result.parties.forEach((party, index) => {
    const elected = party.elected
      .map((e) => `${e.name} (${e.votes} hlasů)`)
      .join(", ");
    lines.push(
      `${index + 1}. ${party.name} – ${party.votes} hlasů (${percent(party.percentage, 2)}), kandidátů ${party.candidates}, mandátů ${party.seats}${elected ? `. Zvoleni: ${elected}` : ""}`,
    );
  });
  return lines.join("\n");
}

function formatPresidentialContent(
  year: number,
  municipalityName: string,
  rounds: PresidentialRound[],
): string {
  const lines = [`Volba prezidenta republiky ${year} – ${municipalityName}`];
  for (const round of rounds) {
    const turnout = round.turnoutPercent.toFixed(1).replace(".", ",");
    lines.push(
      "",
      `${round.round}. kolo – účast ${turnout} % (${round.envelopesIssued} ze ${round.registeredVoters} zapsaných voličů, ${round.validVotes} platných hlasů${comparedTurnout(round.national)}):`,
    );
    round.candidates.forEach((candidate, index) => {
      const pct = candidate.percentage.toFixed(2).replace(".", ",");
      lines.push(
        `${index + 1}. ${candidate.name} – ${candidate.votes} hlasů (${pct} %${comparedShare(round.national, candidate.name)})`,
      );
    });
  }
  return lines.join("\n");
}

function formatSenateContent(
  year: number,
  municipalityName: string,
  result: SenateResult,
): string {
  const district = `senátní obvod č. ${result.districtNumber}${result.districtName ? ` ${result.districtName}` : ""}`;
  const area = "v celém obvodu";
  const lines = [
    `Volby do Senátu ${year} – ${municipalityName} (${district})`,
    "",
    "Senátora volí celý obvod, ne obec: čísla obce říkají jen, jak se hlasovalo v ní.",
  ];
  if (result.elected) {
    lines.push(`Senátorem za obvod byl zvolen: ${result.elected}.`);
  }
  for (const round of result.rounds) {
    lines.push(
      "",
      `${round.round}. kolo v obci – účast ${percent(round.turnoutPercent, 1)} (${round.envelopesIssued} ze ${round.registeredVoters} zapsaných voličů, ${round.validVotes} platných hlasů${comparedTurnout(round.district, area)}):`,
    );
    round.candidates.forEach((candidate, index) => {
      lines.push(
        `${index + 1}. ${candidate.name} – ${candidate.votes} hlasů (${percent(candidate.percentage, 2)}${comparedShare(round.district, candidate.name, area)})`,
      );
    });
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Use case
// ---------------------------------------------------------------------------

/**
 * Whether the election office has something for the year: an election held
 * in it, or the council elected before it.
 */
export function hasElectionsIn(year: number): boolean {
  return (
    ELECTION_TYPES.some((et) => et.years.includes(year)) ||
    councilElectionBefore(year) !== null
  );
}

/**
 * The council that sat when the year began, as the last regular election
 * before it elected it: the councillors' names as the office writes them,
 * for a writer whose other sources name them only in passing and inflected.
 */
function formatSittingCouncil(
  electionYear: number,
  year: number,
  municipalityName: string,
  result: MunicipalCouncilResult,
): string {
  const lines = [
    `Zastupitelstvo zvolené v řádných volbách ${electionYear} – ${municipalityName}`,
    "",
    `Na začátku roku ${year} úřadovalo zastupitelstvo o ${result.seats} členech zvolené v roce ${electionYear}. Jména jsou tu v prvním pádě, jak je vede volební úřad – tak je piš. Kdo je starostou a místostarostou, kdo v průběhu období odstoupil a který náhradník nastoupil, tady není.`,
    "",
    "Zvolení členové podle kandidátních listin:",
  ];
  for (const party of result.parties) {
    if (party.elected.length === 0) continue;
    lines.push(
      `- ${party.name} (${party.seats}): ${party.elected.map((e) => e.name).join(", ")}`,
    );
  }
  return lines.join("\n");
}

/** The sitting council's entry; null when the office has none. */
async function readSittingCouncil(
  municipality: Municipality,
  year: number,
): Promise<PublicDataEntry | null> {
  const electionYear = councilElectionBefore(year);
  const url =
    electionYear && municipality.cisObce
      ? buildMunicipalElectionUrl(electionYear, municipality.cisObce)
      : null;
  if (!electionYear || !url) return null;
  const council = await fetchMunicipalElectionResults(url);
  if (!council || council.parties.every((p) => p.elected.length === 0)) {
    return null;
  }
  return {
    source: "elections",
    title: `Zastupitelstvo zvolené v roce ${electionYear} – ${municipality.name}`,
    content: formatSittingCouncil(
      electionYear,
      year,
      municipality.name,
      council,
    ),
    type: "statistic",
    category: "volby",
    date: new Date(year, 0, 1),
    dateEnd: null,
    sourceUrl: url,
    tags: ["volby", "zastupitelstvo"],
  };
}

/** Reads the municipality's results of the given election types. */
async function readElectionTypes(
  municipality: Municipality,
  year: number,
  types: ElectionType[],
  errors: string[],
  tally: { answered: number },
): Promise<PublicDataEntry[]> {
  const { cisObce } = municipality;
  const nutsOkres = electionDistrict(municipality);
  if (!cisObce || !nutsOkres) return [];
  const readings: PublicDataEntry[] = [];

  for (const electionType of types) {
    let senate: SenateResult | null = null;
    let result: MunicipalityElectionResult | null = null;
    let council: MunicipalCouncilResult | null = null;
    let rounds: PresidentialRound[] = [];
    let sourceUrl: string;

    try {
      if (electionType.id === "senate") {
        const urls = buildSenateUrls(year);
        if (!urls) continue;
        sourceUrl = urls.results;
        senate = await fetchSenateResults(urls, cisObce);
        // The municipality's district was not up for election this year:
        // nothing, and no sign either that the office answers.
        if (!senate) continue;
      } else if (electionType.id === "presidential") {
        sourceUrl = buildPresidentialUrl(year, nutsOkres, 1);
        rounds = await fetchPresidentialResults(
          {
            candidates: buildPresidentialCandidatesUrl(year),
            round1: sourceUrl,
            round2: buildPresidentialUrl(year, nutsOkres, 2),
          },
          cisObce,
        );
      } else if (electionType.id === "municipal") {
        const url = buildMunicipalElectionUrl(year, cisObce);
        if (!url) continue;
        sourceUrl = url;
        council = await fetchMunicipalElectionResults(url);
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
      // Not published yet (this year before the vote): nothing, not a failure.
      // A past year's election is published, so a 404 there is a failure.
      if (isNotPublished(err) && year >= new Date().getFullYear()) {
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
    if (senate) {
      readings.push({
        source: "elections",
        title: `${electionType.label} ${year} – ${municipality.name}`,
        content: formatSenateContent(year, municipality.name, senate),
        type: "statistic",
        category: "volby",
        date: new Date(year, 9, 1),
        dateEnd: null,
        sourceUrl,
        tags: ["volby", electionType.tag],
      });
      continue;
    }
    if (rounds.length > 0) {
      readings.push({
        source: "elections",
        title: `${electionType.label} ${year} – ${municipality.name}`,
        content: formatPresidentialContent(year, municipality.name, rounds),
        type: "statistic",
        category: "volby",
        date: new Date(year, 0, 15),
        dateEnd: null,
        sourceUrl,
        tags: ["volby", electionType.tag],
      });
      continue;
    }
    if (council) {
      readings.push({
        source: "elections",
        title: `${electionType.label} ${year} – ${municipality.name}`,
        content: formatCouncilContent(year, municipality.name, council),
        type: "statistic",
        category: "volby",
        date: new Date(year, 8, 23),
        dateEnd: null,
        sourceUrl,
        tags: ["volby", electionType.tag],
      });
      continue;
    }
    if (!result) {
      console.log(
        `[readElectionResults] No results found for ${electionType.id} ${year}`,
      );
      continue;
    }

    readings.push({
      source: "elections",
      title: `${electionType.label} ${year} – ${municipality.name}`,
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
 * The municipality's results of the elections held in the year; none without
 * its ČSÚ codes. Throws when nothing came back because every download failed.
 */
export async function readElectionResults(
  _deps: { municipalitySourceRepository: MunicipalitySourceRepository },
  municipality: Municipality,
  year: number,
): Promise<PublicDataEntry[]> {
  const errors: string[] = [];
  const tally = { answered: 0 };
  const readings = await readElectionTypes(
    municipality,
    year,
    ELECTION_TYPES.filter((et) => et.years.includes(year)),
    errors,
    tally,
  );
  if (municipality.cisObce) {
    try {
      // Not counted as an answer: it must not hide that the year's own
      // elections could not be read.
      const sitting = await readSittingCouncil(municipality, year);
      if (sitting) readings.push(sitting);
    } catch (err) {
      const msg = `Failed to fetch the sitting council of ${year}: ${err}`;
      console.log(`[readElectionResults] ${msg}`);
      errors.push(msg);
    }
  }
  if (readings.length === 0 && errors.length > 0 && tally.answered === 0) {
    throw new Error("ČSÚ teď nevrací výsledky voleb");
  }
  return readings;
}
