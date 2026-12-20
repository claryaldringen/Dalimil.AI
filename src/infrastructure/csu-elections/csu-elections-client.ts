/**
 * ČSÚ Elections XML client — fetches and parses election results
 * from volby.cz open data for a specific municipality.
 */

import { XMLParser } from "fast-xml-parser";

// ---------------------------------------------------------------------------
// Public interfaces
// ---------------------------------------------------------------------------

export interface ElectionPartyResult {
  partyCode: number;
  partyName: string;
  votes: number;
  percentage: number;
}

export interface ElectionCandidateVote {
  name: string;
  partyName: string;
  preferenceVotes: number;
}

export interface MunicipalityElectionResult {
  municipalityCode: string;
  municipalityName: string;
  registeredVoters: number;
  envelopesIssued: number;
  turnoutPercent: number;
  validVotes: number;
  parties: ElectionPartyResult[];
  candidates: ElectionCandidateVote[];
  /**
   * The whole district's result out of the same file, to set the
   * municipality against; absent where the office files none.
   */
  district?: ElectionComparison;
}

/** A wider area's turnout and shares, to set a municipality against. */
export interface ElectionComparison {
  /** The area's name: a district, or null for the whole country. */
  name: string | null;
  turnoutPercent: number;
  /** Share of the valid votes by party code or candidate's name. */
  percentages: Record<string, number>;
}

// ---------------------------------------------------------------------------
// XML parser configuration
// ---------------------------------------------------------------------------

const ARRAY_TAGS = new Set([
  "OBEC",
  "HLASY_STRANA",
  "OKRES",
  "HLASY_KANDID",
  "KANDID",
  "STRANA",
  "KANDIDAT",
  "HODN_KAND",
  "VOLEBNI_STRANA",
  "ZASTUPITEL",
]);

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "",
  parseAttributeValue: true,
  isArray: (tagName: string) => ARRAY_TAGS.has(tagName),
});

const TIMEOUT_MS = 15_000;

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------

/** A failed HTTP request to volby.cz, carrying the response status. */
export class CsuHttpError extends Error {
  constructor(
    readonly status: number,
    url: string,
  ) {
    super(`HTTP ${status} for ${url}`);
  }
}

async function fetchXml(url: string): Promise<string> {
  console.log(`[csu-elections] Fetching: ${url}`);
  const res = await fetch(url, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { "User-Agent": "DalimilAI/1.0 (obecni-kronika)" },
  });
  if (!res.ok) {
    throw new CsuHttpError(res.status, url);
  }
  return res.text();
}

function siblingUrl(baseUrl: string, filename: string): string {
  const idx = baseUrl.lastIndexOf("/");
  return baseUrl.slice(0, idx + 1) + filename;
}

// ---------------------------------------------------------------------------
// Party codebook
// ---------------------------------------------------------------------------

interface PartyCodebook {
  [kstrana: number]: string;
}

function extractPartyName(s: Record<string, unknown>, code: number): string {
  return (
    (s.NAZEV_STRANY as string) ??
    (s.ZKRATKA as string) ??
    (s.NAZ_STR as string) ??
    (s.nazev_strany as string) ??
    (s.zkratka as string) ??
    (s.naz_str as string) ??
    `Strana ${code}`
  );
}

async function fetchPartyCodebook(resultsUrl: string): Promise<PartyCodebook> {
  // Try XML codebook at sibling path (works for appdata-based elections)
  const url = siblingUrl(resultsUrl, "kstrana.xml");
  try {
    const xml = await fetchXml(url);
    const parsed = xmlParser.parse(xml);
    const codebook: PartyCodebook = {};

    const strany = findArray(parsed, "STRANA");
    for (const s of strany) {
      const code = Number(s.KSTRANA ?? s.kstrana ?? s.ESTRANA ?? s.estrana);
      const name = extractPartyName(s, code);
      if (!isNaN(code)) {
        codebook[code] = name;
      }
    }
    if (Object.keys(codebook).length > 0) return codebook;
  } catch {
    // XML codebook not available — try fallbacks
  }

  // Fallback: try vysledky.xml (aggregate results contain STRANA with NAZ_STR)
  // Works for regional elections (kz) where kstrana.xml doesn't exist
  try {
    const vysledkyUrl = resultsUrl.replace(
      /\/okresy\/vysledky_okres_[^/]+\.xml$/,
      "/vysledky.xml",
    );
    if (vysledkyUrl !== resultsUrl) {
      const xml = await fetchXml(vysledkyUrl);
      const parsed = xmlParser.parse(xml);
      const codebook: PartyCodebook = {};

      const strany = findArray(parsed, "STRANA");
      for (const s of strany) {
        const code = Number(s.KSTRANA ?? s.kstrana ?? s.ESTRANA ?? s.estrana);
        const name = extractPartyName(s, code);
        if (!isNaN(code) && !codebook[code]) {
          codebook[code] = name;
        }
      }
      if (Object.keys(codebook).length > 0) {
        console.log(
          `[csu-elections] Loaded ${Object.keys(codebook).length} party names from vysledky.xml`,
        );
        return codebook;
      }
    }
  } catch {
    // vysledky.xml not available — try HTML fallback
  }

  // Last resort: parse party names from HTML results page (for EP and PLS-based endpoints)
  return fetchPartyCodebookFromHtml(resultsUrl);
}

/**
 * Parse party names from the volby.cz HTML results page.
 * Works for EP elections where no XML codebook is available.
 */
async function fetchPartyCodebookFromHtml(
  resultsUrl: string,
): Promise<PartyCodebook> {
  try {
    // Derive the HTML results page URL from the XML endpoint
    // e.g. /pls/ep2024/vysledky_okres?nuts=CZ020C → /pls/ep2024/ep11?xjazyk=CZ&xkraj=0
    // e.g. /appdata/kz2024/... → /pls/kz2024/kz11?xjazyk=CZ&xkraj=0
    const match = resultsUrl.match(/\/(ep|kz|ps|prez)(\d{4})\//);
    if (!match) return {};

    const [, type, year] = match;
    const prefix =
      type === "ep"
        ? "ep"
        : type === "kz"
          ? "kz"
          : type === "ps"
            ? "ps"
            : "prez";
    const htmlUrl = `https://www.volby.cz/pls/${type}${year}/${prefix}11?xjazyk=CZ&xkraj=0`;

    const res = await fetch(htmlUrl, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "User-Agent": "DalimilAI/1.0 (obecni-kronika)" },
    });
    if (!res.ok) return {};

    const html = await res.text();
    const codebook: PartyCodebook = {};

    // Parse numbered rows: party number in t1sb1 column, name in t1sb2 column
    const rowRegex =
      /<td[^>]*headers="t1sa1 t1sb1"[^>]*>\s*(\d+)\s*<\/td>\s*<td[^>]*headers="t1sa1 t1sb2"[^>]*>([^<]+)<\/td>/g;
    let m;
    while ((m = rowRegex.exec(html)) !== null) {
      const code = Number(m[1]);
      const name = m[2].trim();
      if (!isNaN(code) && name) {
        codebook[code] = name;
      }
    }

    // Also parse t2 table (second half of parties on EP/KZ pages)
    const t2Regex =
      /<td[^>]*headers="t2sa1 t2sb1"[^>]*>\s*(\d+)\s*<\/td>\s*<td[^>]*headers="t2sa1 t2sb2"[^>]*>([^<]+)<\/td>/g;
    while ((m = t2Regex.exec(html)) !== null) {
      const code = Number(m[1]);
      const name = m[2].trim();
      if (!isNaN(code) && name) {
        codebook[code] = name;
      }
    }

    if (Object.keys(codebook).length > 0) {
      console.log(
        `[csu-elections] Loaded ${Object.keys(codebook).length} party names from HTML`,
      );
    }
    return codebook;
  } catch (err) {
    console.log(`[csu-elections] HTML party codebook fallback failed: ${err}`);
    return {};
  }
}

// ---------------------------------------------------------------------------
// Candidate votes
// ---------------------------------------------------------------------------

async function fetchCandidateVotes(
  resultsUrl: string,
  cisObce: string,
  partyCodebook: PartyCodebook,
): Promise<ElectionCandidateVote[]> {
  const url = siblingUrl(resultsUrl, "vysledky_kandid.xml");
  try {
    const xml = await fetchXml(url);
    const parsed = xmlParser.parse(xml);
    const candidates: ElectionCandidateVote[] = [];

    // Find OBEC nodes matching cisObce
    const obecNodes = findAllObec(parsed, cisObce);
    for (const obec of obecNodes) {
      const hlasyKandid = ensureArray(
        obec.HLASY_KANDID ?? obec.hlasy_kandid,
      ) as Record<string, unknown>[];
      for (const hk of hlasyKandid) {
        const kstrana = Number(hk.KSTRANA ?? hk.kstrana ?? 0);
        const name =
          (hk.JMENO as string) ??
          (hk.jmeno as string) ??
          buildCandidateName(hk);
        const votes = Number(
          hk.HLASY ?? hk.hlasy ?? hk.PREF_HLASY ?? hk.pref_hlasy ?? 0,
        );
        candidates.push({
          name: name || "Neznámý",
          partyName: partyCodebook[kstrana] ?? `Strana ${kstrana}`,
          preferenceVotes: votes,
        });
      }
    }

    // If no OBEC-scoped candidates found, try flat KANDID list
    if (candidates.length === 0) {
      const kandids = findArray(parsed, "KANDID");
      for (const k of kandids) {
        const cobec = String(k.CIS_OBEC ?? k.cis_obec ?? "");
        if (cobec !== cisObce) continue;
        const kstrana = Number(k.KSTRANA ?? k.kstrana ?? 0);
        const votes = Number(
          k.HLASY ?? k.hlasy ?? k.PREF_HLASY ?? k.pref_hlasy ?? 0,
        );
        candidates.push({
          name: buildCandidateName(k),
          partyName: partyCodebook[kstrana] ?? `Strana ${kstrana}`,
          preferenceVotes: votes,
        });
      }
    }

    // Sort by preference votes descending and return top 20
    candidates.sort((a, b) => b.preferenceVotes - a.preferenceVotes);
    return candidates.slice(0, 20);
  } catch (err) {
    console.log(`[csu-elections] Candidate votes not available: ${err}`);
    return [];
  }
}

function buildCandidateName(node: Record<string, unknown>): string {
  const first = (node.JMENO as string) ?? (node.jmeno as string) ?? "";
  const last = (node.PRIJMENI as string) ?? (node.prijmeni as string) ?? "";
  const titBefore =
    (node.TITULPRED as string) ?? (node.titulpred as string) ?? "";
  const titAfter = (node.TITULZA as string) ?? (node.titulza as string) ?? "";

  const parts = [titBefore, first, last].filter(Boolean);
  const name = parts.join(" ");
  return titAfter ? `${name}, ${titAfter}` : name;
}

// ---------------------------------------------------------------------------
// Tree search helpers
// ---------------------------------------------------------------------------

/**
 * Recursively search the parsed XML tree for all OBEC nodes with matching CIS_OBEC.
 */
function findAllObec(obj: unknown, cisObce: string): Record<string, unknown>[] {
  const results: Record<string, unknown>[] = [];
  walkTree(obj, cisObce, results);
  return results;
}

function walkTree(
  node: unknown,
  cisObce: string,
  results: Record<string, unknown>[],
): void {
  if (node === null || node === undefined || typeof node !== "object") return;

  if (Array.isArray(node)) {
    for (const item of node) {
      walkTree(item, cisObce, results);
    }
    return;
  }

  const rec = node as Record<string, unknown>;

  // Check if this node is an OBEC element with matching code
  const code = String(rec.CIS_OBEC ?? rec.cis_obec ?? "");
  if (code === cisObce) {
    results.push(rec);
  }

  // Recurse into child nodes
  for (const key of Object.keys(rec)) {
    const val = rec[key];
    if (typeof val === "object" && val !== null) {
      walkTree(val, cisObce, results);
    }
  }
}

/**
 * Find all elements with a given tag name by recursively searching the tree.
 */
function findArray(obj: unknown, tagName: string): Record<string, unknown>[] {
  const results: Record<string, unknown>[] = [];
  findArrayRecursive(obj, tagName, results);
  return results;
}

function findArrayRecursive(
  node: unknown,
  tagName: string,
  results: Record<string, unknown>[],
): void {
  if (node === null || node === undefined || typeof node !== "object") return;

  if (Array.isArray(node)) {
    for (const item of node) {
      findArrayRecursive(item, tagName, results);
    }
    return;
  }

  const rec = node as Record<string, unknown>;
  for (const key of Object.keys(rec)) {
    if (key === tagName || key === tagName.toLowerCase()) {
      const val = rec[key];
      if (Array.isArray(val)) {
        for (const item of val) {
          if (typeof item === "object" && item !== null) {
            results.push(item as Record<string, unknown>);
          }
        }
      } else if (typeof val === "object" && val !== null) {
        results.push(val as Record<string, unknown>);
      }
    } else {
      const val = rec[key];
      if (typeof val === "object" && val !== null) {
        findArrayRecursive(val, tagName, results);
      }
    }
  }
}

function ensureArray<T>(val: T | T[] | undefined | null): T[] {
  if (val === undefined || val === null) return [];
  return Array.isArray(val) ? val : [val];
}

// ---------------------------------------------------------------------------
// Result extraction
// ---------------------------------------------------------------------------

function extractMunicipalityResult(
  obec: Record<string, unknown>,
  partyCodebook: PartyCodebook,
): Omit<MunicipalityElectionResult, "candidates"> {
  const municipalityCode = String(obec.CIS_OBEC ?? obec.cis_obec ?? "");
  const municipalityName = String(obec.NAZ_OBEC ?? obec.naz_obec ?? "");

  // Turnout data — may be nested under UCAST or directly on OBEC
  const ucast = (obec.UCAST ?? obec.ucast ?? obec) as Record<string, unknown>;

  const registeredVoters = Number(
    ucast.ZAPSANI_VOLICI ??
      ucast.zapsani_volici ??
      ucast.ZAP_VOL_CELKEM ??
      ucast.zap_vol_celkem ??
      0,
  );
  const envelopesIssued = Number(
    ucast.VYDANE_OBALKY ??
      ucast.vydane_obalky ??
      ucast.VYD_OBALKY_CELKEM ??
      ucast.vyd_obalky_celkem ??
      0,
  );
  const turnoutPercent = Number(ucast.UCAST_PROC ?? ucast.ucast_proc ?? 0);
  const validVotes = Number(
    ucast.PLATNE_HLASY ??
      ucast.platne_hlasy ??
      ucast.PL_HL_CELKEM ??
      ucast.pl_hl_celkem ??
      0,
  );

  // Party results
  const hlasyStrana = ensureArray(
    (obec.HLASY_STRANA ?? obec.hlasy_strana) as
      | Record<string, unknown>
      | Record<string, unknown>[]
      | undefined,
  );

  const parties: ElectionPartyResult[] = hlasyStrana.map((hs) => {
    // EP elections use ESTRANA, regional/parliamentary use KSTRANA
    const kstrana = Number(
      hs.KSTRANA ?? hs.kstrana ?? hs.ESTRANA ?? hs.estrana ?? 0,
    );
    const votes = Number(
      hs.HLASY ?? hs.hlasy ?? hs.POCHLASU ?? hs.pochlasu ?? 0,
    );
    const percentage = Number(
      hs.PROC_HLASU ?? hs.proc_hlasu ?? hs.PROCHLASU ?? hs.prochlasu ?? 0,
    );

    return {
      partyCode: kstrana,
      partyName: partyCodebook[kstrana] ?? `Strana ${kstrana}`,
      votes,
      percentage,
    };
  });

  // Sort parties by votes descending
  parties.sort((a, b) => b.votes - a.votes);

  return {
    municipalityCode,
    municipalityName,
    registeredVoters,
    envelopesIssued,
    turnoutPercent,
    validVotes,
    parties,
  };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Fetch district-level XML (e.g. vysledky_okres_CZ0642.xml) and extract
 * results for a specific municipality identified by CIS_OBEC code; null when
 * the municipality is not in it. A failed download throws.
 *
 * Also fetches the party codebook (kstrana.xml) for party names and
 * candidate preference votes (vysledky_kandid.xml).
 */
export async function fetchDistrictElectionResults(
  url: string,
  cisObce: string,
): Promise<MunicipalityElectionResult | null> {
  const xml = await fetchXml(url);
  const parsed = xmlParser.parse(xml);

  // Find the OBEC element matching cisObce
  const obecNodes = findAllObec(parsed, cisObce);
  if (obecNodes.length === 0) {
    console.log(`[csu-elections] Municipality ${cisObce} not found in ${url}`);
    return null;
  }

  const obec = obecNodes[0];

  const partyCodebook = await fetchPartyCodebook(url);
  const result = extractMunicipalityResult(obec, partyCodebook);

  const candidates = await fetchCandidateVotes(url, cisObce, partyCodebook);

  return {
    ...result,
    candidates,
    district: districtComparison(parsed, partyCodebook),
  };
}

/** The district's own totals in a district file; undefined without them. */
function districtComparison(
  parsed: unknown,
  partyCodebook: PartyCodebook,
): ElectionComparison | undefined {
  const okres = findArray(parsed, "OKRES")[0];
  if (!okres || !okres.UCAST) return undefined;
  const totals = extractMunicipalityResult(okres, partyCodebook);
  if (totals.parties.length === 0 || totals.validVotes === 0) return undefined;
  const name = String(okres.NAZ_OKRES ?? "").trim();
  return {
    name: name || null,
    turnoutPercent: totals.turnoutPercent,
    percentages: Object.fromEntries(
      totals.parties.map((p) => [String(p.partyCode), p.percentage]),
    ),
  };
}

/** One list of candidates in a municipal election. */
export interface CouncilParty {
  name: string;
  votes: number;
  percentage: number;
  candidates: number;
  seats: number;
  /** The elected, in the order the office lists them. */
  elected: { name: string; votes: number }[];
}

/** A municipal election: who ran for the council and who sits on it. */
export interface MunicipalCouncilResult {
  /** Seats on the council. */
  seats: number;
  registeredVoters: number;
  envelopesIssued: number;
  turnoutPercent: number;
  /** Most votes first. Each voter has as many votes as there are seats. */
  parties: CouncilParty[];
}

/**
 * The council election out of the office's answer for one municipality;
 * null when it holds no result (the municipality did not vote that day).
 */
export function parseMunicipalCouncil(
  xml: string,
): MunicipalCouncilResult | null {
  const obec = findArray(xmlParser.parse(xml), "OBEC")[0];
  if (!obec) return null;
  const ucast = findArray(obec, "UCAST")[0];
  const lists = findArray(obec, "VOLEBNI_STRANA");
  if (!ucast || lists.length === 0) return null;
  const parties = lists
    .map((list) => ({
      name: String(list.NAZEV_STRANY ?? "").trim(),
      votes: Number(list.HLASY ?? 0),
      percentage: Number(list.HLASY_PROC ?? 0),
      candidates: Number(list.KANDIDATU_POCET ?? 0),
      seats: Number(list.ZASTUPITELE_POCET ?? 0),
      elected: ensureArray(
        list.ZASTUPITEL as Record<string, unknown>[] | undefined,
      ).map((z) => ({
        name: [z.JMENO, z.PRIJMENI].filter(Boolean).join(" "),
        votes: Number(z.HLASY ?? 0),
      })),
    }))
    .sort((a, b) => b.votes - a.votes);
  return {
    seats: Number(obec.VOLENO_ZASTUP ?? 0),
    registeredVoters: Number(ucast.ZAPSANI_VOLICI ?? 0),
    envelopesIssued: Number(ucast.VYDANE_OBALKY ?? 0),
    turnoutPercent: Number(ucast.UCAST_PROC ?? 0),
    parties,
  };
}

/**
 * A municipality's council election; null when the office has no result
 * for it. A failed download throws.
 */
export async function fetchMunicipalElectionResults(
  url: string,
): Promise<MunicipalCouncilResult | null> {
  const result = parseMunicipalCouncil(await fetchXml(url));
  if (!result) {
    console.log(`[csu-elections] No municipality data found in ${url}`);
  }
  return result;
}

// ---------------------------------------------------------------------------
// Presidential election
// ---------------------------------------------------------------------------

export interface PresidentialRound {
  round: 1 | 2;
  registeredVoters: number;
  envelopesIssued: number;
  turnoutPercent: number;
  validVotes: number;
  /** Most votes first. */
  candidates: { name: string; votes: number; percentage: number }[];
  /** The round in the whole country, by candidate's name. */
  national?: ElectionComparison;
}

/**
 * The rounds of a presidential election in the whole country, out of the
 * candidates' file; a round nobody ran in is left out.
 */
export function parsePresidentialNation(
  xml: string,
): Map<1 | 2, ElectionComparison> {
  const parsed = xmlParser.parse(xml);
  const turnouts = new Map<number, number>();
  for (const u of findArray(parsed, "UCAST")) {
    const round = Number(u.KOLO);
    const turnout = Number(u.UCAST_PROC);
    if (!isNaN(round) && !isNaN(turnout)) turnouts.set(round, turnout);
  }
  const nation = new Map<1 | 2, ElectionComparison>();
  for (const round of [1, 2] as const) {
    const percentages: Record<string, number> = {};
    for (const k of findArray(parsed, "KANDIDAT")) {
      const name = [k.JMENO, k.PRIJMENI].filter(Boolean).join(" ");
      const share = Number(k[`HLASY_PROC_${round}KOLO`]);
      if (name && k[`HLASY_PROC_${round}KOLO`] !== undefined && !isNaN(share)) {
        percentages[name] = share;
      }
    }
    const turnoutPercent = turnouts.get(round);
    if (Object.keys(percentages).length > 0 && turnoutPercent !== undefined) {
      nation.set(round, { name: null, turnoutPercent, percentages });
    }
  }
  return nation;
}

/** The candidates' names by their number on the ballot. */
export function parsePresidentialCandidates(xml: string): Map<number, string> {
  const names = new Map<number, string>();
  for (const k of findArray(xmlParser.parse(xml), "KANDIDAT")) {
    const number = Number(k.PORADOVE_CISLO);
    const name = [k.JMENO, k.PRIJMENI].filter(Boolean).join(" ");
    if (!isNaN(number) && name) names.set(number, name);
  }
  return names;
}

/**
 * One municipality's round out of the region's results; null when the
 * municipality is not in them.
 */
export function parsePresidentialRound(
  xml: string,
  cisObce: string,
  round: 1 | 2,
  names: Map<number, string>,
): PresidentialRound | null {
  const obec = findAllObec(xmlParser.parse(xml), cisObce)[0];
  if (!obec) return null;
  const ucast = (obec.UCAST ?? {}) as Record<string, unknown>;
  const validVotes = Number(ucast.PLATNE_HLASY ?? 0);
  const candidates = ensureArray(
    obec.HODN_KAND as Record<string, unknown>[] | undefined,
  )
    .map((k) => {
      const number = Number(k.PORADOVE_CISLO);
      const votes = Number(k.HLASY ?? 0);
      return {
        name: names.get(number) ?? `Kandidát č. ${number}`,
        votes,
        percentage: validVotes > 0 ? (votes / validVotes) * 100 : 0,
      };
    })
    .sort((a, b) => b.votes - a.votes);
  return {
    round,
    registeredVoters: Number(ucast.ZAPSANI_VOLICI ?? 0),
    envelopesIssued: Number(ucast.VYDANE_OBALKY ?? 0),
    turnoutPercent: Number(ucast.UCAST_PROC ?? 0),
    validVotes,
    candidates,
  };
}

/**
 * The municipality's rounds of a presidential election; none when the
 * municipality is not in the region's results. A second round that was not
 * held (the office answers 404) is left out.
 */
export async function fetchPresidentialResults(
  urls: { candidates: string; round1: string; round2: string },
  cisObce: string,
): Promise<PresidentialRound[]> {
  const [candidatesXml, round1Xml, round2Xml] = await Promise.all([
    fetchXml(urls.candidates),
    fetchXml(urls.round1),
    fetchXml(urls.round2).catch((err) => {
      if (err instanceof CsuHttpError && err.status === 404) return null;
      throw err;
    }),
  ]);
  const names = parsePresidentialCandidates(candidatesXml);
  const nation = parsePresidentialNation(candidatesXml);
  const rounds = [
    parsePresidentialRound(round1Xml, cisObce, 1, names),
    round2Xml ? parsePresidentialRound(round2Xml, cisObce, 2, names) : null,
  ];
  return rounds
    .filter((r): r is PresidentialRound => r !== null)
    .map((r) => ({ ...r, national: nation.get(r.round) }));
}
