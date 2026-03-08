/**
 * ČSÚ election type definitions and URL mapping for volby.cz open data.
 */

export interface ElectionType {
  id: string;
  label: string;
  codePrefix: string;
  tag: string;
  keywords: RegExp;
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
    keywords: /poslaneck|sněmovn|parlamentní/i,
    years: [2002, 2006, 2010, 2013, 2017, 2021, 2025],
    buildUrl: (year, nuts) =>
      `${VOLBY_BASE}/appdata/ps${year}/odata/okresy/vysledky_okres_${nuts}.xml`,
  },
  {
    id: "senate",
    label: "Volby do Senátu",
    codePrefix: "se",
    tag: "senat",
    keywords: /senát/i,
    years: Array.from({ length: 15 }, (_, i) => 1996 + i * 2),
    buildUrl: () => null,
  },
  {
    id: "regional",
    label: "Volby do zastupitelstev krajů",
    codePrefix: "kz",
    tag: "kraj",
    keywords: /krajsk|zastupitelstv\w+\s+kraj/i,
    years: [2000, 2004, 2008, 2012, 2016, 2020, 2024],
    buildUrl: (year, nuts) =>
      `${VOLBY_BASE}/appdata/kz${year}/odata/okresy/vysledky_okres_${nuts}.xml`,
  },
  {
    id: "european",
    label: "Volby do Evropského parlamentu",
    codePrefix: "ep",
    tag: "ep",
    keywords: /evropsk\w+\s+parlamen/i,
    years: [2004, 2009, 2014, 2019, 2024],
    buildUrl: (year, nuts) =>
      `${VOLBY_BASE}/pls/ep${year}/vysledky_okres?nuts=${nuts}`,
  },
  {
    id: "municipal",
    label: "Volby do zastupitelstev obcí",
    codePrefix: "kv",
    tag: "komunal",
    keywords: /komunální|zastupitelstv\w+\s+obc|obecní\w*\s+volb/i,
    years: [2002, 2006, 2010, 2014, 2018, 2022],
    buildUrl: () => null,
  },
  {
    id: "presidential",
    label: "Volba prezidenta republiky",
    codePrefix: "prez",
    tag: "prezident",
    keywords: /prezident/i,
    years: [2013, 2018, 2023],
    buildUrl: (year, nuts) =>
      `${VOLBY_BASE}/appdata/prez${year}/odata/okresy/vysledky_okres_${nuts}.xml`,
  },
];

export function buildMunicipalElectionUrl(
  year: number,
  cisObce: string,
): string {
  return `${VOLBY_BASE}/pls/kv${year}/vysledky_obec?cislo_obce=${cisObce}`;
}

export function detectElectionTypes(
  eventTexts: string[],
  year: number,
): ElectionType[] {
  const joined = eventTexts.join(" ");
  return ELECTION_TYPES.filter(
    (et) => et.years.includes(year) && et.keywords.test(joined),
  );
}

export const ELECTION_MENTION_RE =
  /\bvolb[yáě]\b|\bzvolen[aáíý]?\b|\breferend/i;
