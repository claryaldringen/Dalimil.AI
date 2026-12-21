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
    years: [2008, 2010, 2012, 2014, 2016, 2018, 2020, 2022, 2024, 2026],
    // Published as one archive of polling stations, see buildSenateUrls.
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
    years: [2002, 2006, 2010, 2014, 2018, 2022, 2026],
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

/**
 * The first day of the regular municipal elections of each year: the office
 * answers only when the day is named.
 */
const MUNICIPAL_ELECTION_DAYS: Record<number, string> = {
  2002: "20021101",
  2006: "20061020",
  2010: "20101015",
  2014: "20141010",
  2018: "20181005",
  2022: "20220923",
  2026: "20261009",
};

/**
 * The regular council election whose council sat when `year` began; null
 * before the first one the office publishes.
 */
export function councilElectionBefore(year: number): number | null {
  const earlier = Object.keys(MUNICIPAL_ELECTION_DAYS)
    .map(Number)
    .filter((y) => y < year);
  return earlier.length > 0 ? Math.max(...earlier) : null;
}

/** A municipality's council election; null for a year without one. */
export function buildMunicipalElectionUrl(
  year: number,
  cisObce: string,
): string | null {
  const day = MUNICIPAL_ELECTION_DAYS[year];
  if (!day) return null;
  // From 2026 on the office files each council as a file of its own.
  return year >= 2026
    ? `${VOLBY_BASE}/appdata/kv${year}/${day}/odata/zastup/vysledky_obec_${cisObce}.xml`
    : `${VOLBY_BASE}/pls/kv${year}/vysledky_obec?datumvoleb=${day}&cislo_obce=${cisObce}`;
}

/**
 * The regular Senate elections: the first day, and the archive of polling
 * stations after the second round – the office names each one differently.
 * By-elections of a single district are not here.
 */
const SENATE_ELECTIONS: Record<number, { day: string; stations: string }> = {
  2008: { day: "20081017", stations: "se2008/SE2008data.zip" },
  2010: { day: "20101015", stations: "se2010/SE2010data.zip" },
  2012: { day: "20121012", stations: "se2012/SE2012data.zip" },
  2014: { day: "20141010", stations: "se2014/SE2014data20141018.zip" },
  2016: { day: "20161007", stations: "se2016/SE2016data20161015.zip" },
  2018: {
    day: "20181005",
    stations: "se2018/SENAT2018_data_20181013_k2_xml.zip",
  },
  2020: {
    day: "20201002",
    stations: "se2020/SENAT2020_data_20201010_k2_xml.zip",
  },
  2022: {
    day: "20220923",
    stations: "se2022/SE2022_data_20221001_k2_xml.zip",
  },
  2024: { day: "20240920", stations: "se2024/SE2024data20240928_xml.zip" },
  2026: { day: "20261009", stations: "se2026/SE2026data20261017_xml.zip" },
};

/**
 * A Senate election's polling stations and its results by district; null for
 * a year without a regular one.
 */
export function buildSenateUrls(
  year: number,
): { stations: string; results: string } | null {
  const election = SENATE_ELECTIONS[year];
  if (!election) return null;
  return {
    stations: `${VOLBY_BASE}/opendata/${election.stations}`,
    // From 2024 on the results are a file, before that a query by the day.
    results:
      year >= 2024
        ? `${VOLBY_BASE}/appdata/senat/${election.day}/odata/vysledky.xml`
        : `${VOLBY_BASE}/pls/senat/vysledky?datum_voleb=${election.day}`,
  };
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
