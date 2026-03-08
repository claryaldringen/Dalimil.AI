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

async function fetchXml(url: string): Promise<string> {
  console.log(`[csu-elections] Fetching: ${url}`);
  const res = await fetch(url, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { "User-Agent": "DalimilAI/1.0 (obecni-kronika)" },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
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

async function fetchPartyCodebook(resultsUrl: string): Promise<PartyCodebook> {
  const url = siblingUrl(resultsUrl, "kstrana.xml");
  try {
    const xml = await fetchXml(url);
    const parsed = xmlParser.parse(xml);
    const codebook: PartyCodebook = {};

    const strany = findArray(parsed, "STRANA");
    for (const s of strany) {
      const code = Number(s.KSTRANA ?? s.kstrana);
      const name =
        (s.NAZEV_STRANY as string) ??
        (s.ZKRATKA as string) ??
        (s.nazev_strany as string) ??
        (s.zkratka as string) ??
        `Strana ${code}`;
      if (!isNaN(code)) {
        codebook[code] = name;
      }
    }
    return codebook;
  } catch (err) {
    console.log(`[csu-elections] Party codebook not available: ${err}`);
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
    const kstrana = Number(hs.KSTRANA ?? hs.kstrana ?? 0);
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
 * results for a specific municipality identified by CIS_OBEC code.
 *
 * Also fetches the party codebook (kstrana.xml) for party names and
 * candidate preference votes (vysledky_kandid.xml).
 */
export async function fetchDistrictElectionResults(
  url: string,
  cisObce: string,
): Promise<MunicipalityElectionResult | null> {
  try {
    const xml = await fetchXml(url);
    const parsed = xmlParser.parse(xml);

    // Find the OBEC element matching cisObce
    const obecNodes = findAllObec(parsed, cisObce);
    if (obecNodes.length === 0) {
      console.log(
        `[csu-elections] Municipality ${cisObce} not found in ${url}`,
      );
      return null;
    }

    const obec = obecNodes[0];

    // Fetch party codebook and candidate votes in parallel
    const partyCodebook = await fetchPartyCodebook(url);
    const result = extractMunicipalityResult(obec, partyCodebook);

    const candidates = await fetchCandidateVotes(url, cisObce, partyCodebook);

    return { ...result, candidates };
  } catch (err) {
    console.log(`[csu-elections] Failed to fetch district results: ${err}`);
    return null;
  }
}

/**
 * Fetch municipal election results using a direct cislo_obce endpoint.
 * Used for komunální volby (municipal elections) where district-level XML
 * is not available.
 */
export async function fetchMunicipalElectionResults(
  url: string,
  cisObce: string,
): Promise<MunicipalityElectionResult | null> {
  try {
    const xml = await fetchXml(url);
    const parsed = xmlParser.parse(xml);

    // In municipal elections the response may contain the OBEC directly
    const obecNodes = findAllObec(parsed, cisObce);

    // If no OBEC node found, try to treat the root as the municipality data
    let obec: Record<string, unknown>;
    if (obecNodes.length > 0) {
      obec = obecNodes[0];
    } else {
      // Some municipal election pages have a different structure — try extracting
      // from the top-level parsed object
      const allObec = findArray(parsed, "OBEC");
      if (allObec.length > 0) {
        obec = allObec[0];
      } else {
        console.log(`[csu-elections] No municipality data found in ${url}`);
        return null;
      }
    }

    const partyCodebook = await fetchPartyCodebook(url);
    const result = extractMunicipalityResult(obec, partyCodebook);

    const candidates = await fetchCandidateVotes(url, cisObce, partyCodebook);

    return { ...result, candidates };
  } catch (err) {
    console.log(`[csu-elections] Failed to fetch municipal results: ${err}`);
    return null;
  }
}
