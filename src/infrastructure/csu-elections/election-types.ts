/**
 * ČSÚ election type definitions and URL mapping for volby.cz open data.
 */

export interface ElectionType {
  id: string;
  label: string;
  codePrefix: string;
  tag: string;
  years: number[];
  buildUrl: (year: number, nutsOkres: string) => string | null;
}

const VOLBY_BASE = "https://www.volby.cz";

export const ELECTION_TYPES: ElectionType[] = [
  {
    id: "parliament",
    label: "Volby do Poslanecké sněmovny",
    codePrefix: "ps",
    tag: "parlament",
    years: [2002, 2006, 2010, 2013, 2017, 2021, 2025],
    buildUrl: (year, nuts) =>
      `${VOLBY_BASE}/appdata/ps${year}/odata/okresy/vysledky_okres_${nuts}.xml`,
  },
  {
    id: "senate",
    label: "Volby do Senátu",
    codePrefix: "se",
    tag: "senat",
    years: Array.from({ length: 15 }, (_, i) => 1996 + i * 2),
    buildUrl: () => null,
  },
  {
    id: "regional",
    label: "Volby do zastupitelstev krajů",
    codePrefix: "kz",
    tag: "kraj",
    years: [2000, 2004, 2008, 2012, 2016, 2020, 2024],
    buildUrl: (year, nuts) =>
      `${VOLBY_BASE}/appdata/kz${year}/odata/okresy/vysledky_okres_${nuts}.xml`,
  },
  {
    id: "european",
    label: "Volby do Evropského parlamentu",
    codePrefix: "ep",
    tag: "ep",
    years: [2004, 2009, 2014, 2019, 2024],
    buildUrl: (year, nuts) =>
      `${VOLBY_BASE}/pls/ep${year}/vysledky_okres?nuts=${nuts}`,
  },
  {
    id: "municipal",
    label: "Volby do zastupitelstev obcí",
    codePrefix: "kv",
    tag: "komunal",
    years: [2002, 2006, 2010, 2014, 2018, 2022],
    buildUrl: () => null,
  },
  {
    id: "presidential",
    label: "Volba prezidenta republiky",
    codePrefix: "prez",
    tag: "prezident",
    years: [2013, 2018, 2023],
    // Published by region and round, see buildPresidentialUrl.
    buildUrl: () => null,
  },
];

export function buildMunicipalElectionUrl(
  year: number,
  cisObce: string,
): string {
  return `${VOLBY_BASE}/pls/kv${year}/vysledky_obec?cislo_obce=${cisObce}`;
}

/**
 * A round of the presidential election in the municipalities of a region.
 * The election office publishes it by region (the first five characters of
 * the district's NUTS code), not by district like the other elections.
 */
export function buildPresidentialUrl(
  year: number,
  nutsOkres: string,
  round: 1 | 2,
): string {
  return `${VOLBY_BASE}/pls/prez${year}/vysledky_kraj?kolo=${round}&nuts=${nutsOkres.slice(0, 5)}`;
}

/** The candidates of the presidential election, with their numbers. */
export function buildPresidentialCandidatesUrl(year: number): string {
  return `${VOLBY_BASE}/pls/prez${year}/vysledky`;
}

export const ELECTION_MENTION_RE =
  /\bvolb[yáě]\b|\bzvolen[aáíý]?\b|\breferend/i;
