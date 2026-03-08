# ČSÚ Elections Adapter Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Automatically fetch election results from ČSÚ (volby.cz) for a municipality when Wikipedia events mention elections in a given year.

**Architecture:** New `csu_elections` adapter following the existing metadata-adapter + use-case pattern. Wikipedia parser detects election keywords in national events, triggering `fetchElectionResults` use case that downloads XML from volby.cz, parses municipality-level results (turnout, party votes, preference votes), and creates KnowledgeItems with `category: "volby"`. Two triggers: (1) inline during `fetchWikipediaEvents`, (2) fallback in generate route if wiki items mention elections but no `category: "volby"` items exist.

**Tech Stack:** Node.js fetch for HTTP, fast-xml-parser for XML parsing, existing Drizzle schema + KnowledgeItem entity.

---

## Task 1: Add `cisObce` and `nutsOkres` to Municipality

**Files:**

- Modify: `src/domain/entities/municipality.ts`
- Modify: `src/infrastructure/database/schema/municipalities.ts`
- Modify: `src/app/api/municipality/route.ts`

**Step 1: Add fields to Municipality entity**

In `src/domain/entities/municipality.ts`, add after `ico: string | null;` (line 21):

```typescript
cisObce: string | null;
nutsOkres: string | null;
```

**Step 2: Add columns to DB schema**

In `src/infrastructure/database/schema/municipalities.ts`, add after `ico: text("ico"),` (line 10):

```typescript
cisObce: text("cis_obce"),
nutsOkres: text("nuts_okres"),
```

**Step 3: Push schema to DB**

Run: `yarn db:push`

**Step 4: Add to municipality API validator and PATCH**

In `src/app/api/municipality/route.ts`, add to `updateMunicipalitySchema`:

```typescript
cisObce: z.string().regex(/^\d{6}$/).optional().or(z.literal("")),
nutsOkres: z.string().regex(/^CZ\d{4}$/).optional().or(z.literal("")),
```

**Step 5: Type check**

Run: `npx tsc --noEmit`
Expected: 0 errors

**Step 6: Commit**

```bash
git add src/domain/entities/municipality.ts src/infrastructure/database/schema/municipalities.ts src/app/api/municipality/route.ts
git commit -m "feat: add cisObce and nutsOkres fields to Municipality"
```

---

## Task 2: Election type definitions and URL mapping

**Files:**

- Create: `src/infrastructure/csu-elections/election-types.ts`

**Step 1: Create election types module**

```typescript
/**
 * ČSÚ election type definitions and URL mapping for volby.cz open data.
 *
 * URL patterns:
 * - Static XML (ps, kz, prez): /appdata/{code}{year}/odata/okresy/vysledky_okres_{NUTS}.xml
 * - PL/SQL (ep, kv): /pls/{code}{year}/vysledky_okres?nuts={NUTS} or vysledky_obec?cislo_obce={CIS}
 * - Senate: /appdata/senat/{date}/odata/...
 */

export interface ElectionType {
  /** Internal identifier */
  id: string;
  /** Czech label */
  label: string;
  /** ČSÚ code prefix (e.g. "ps", "kz") */
  codePrefix: string;
  /** Tag for KnowledgeItem (e.g. "parlament", "kraj") */
  tag: string;
  /** Keywords to detect this election type in Wikipedia text */
  keywords: RegExp;
  /** Known election years */
  years: number[];
  /** URL builder: returns URL to fetch district-level XML with all municipalities */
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
    buildUrl: () => null, // Senate uses a different structure (obvody), handled separately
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
    buildUrl: (_year, _nuts) => null, // Municipal uses cislo_obce, handled separately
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

/** Build URL for municipal elections (uses cislo_obce directly). */
export function buildMunicipalElectionUrl(
  year: number,
  cisObce: string,
): string {
  return `${VOLBY_BASE}/pls/kv${year}/vysledky_obec?cislo_obce=${cisObce}`;
}

/**
 * Detect which election types occurred in a given year based on event text.
 * Returns matching election types.
 */
export function detectElectionTypes(
  eventTexts: string[],
  year: number,
): ElectionType[] {
  const joined = eventTexts.join(" ");
  return ELECTION_TYPES.filter(
    (et) => et.years.includes(year) && et.keywords.test(joined),
  );
}

/**
 * Broad regex to detect any mention of elections in Wikipedia event text.
 */
export const ELECTION_MENTION_RE =
  /\bvolb[yáě]\b|\bzvolen[aáíý]?\b|\breferend/i;
```

**Step 2: Install fast-xml-parser**

Run: `yarn add fast-xml-parser`

**Step 3: Commit**

```bash
git add src/infrastructure/csu-elections/election-types.ts package.json yarn.lock
git commit -m "feat: add election type definitions and URL mapping for ČSÚ"
```

---

## Task 3: ČSÚ Elections XML client and parser

**Files:**

- Create: `src/infrastructure/csu-elections/csu-elections-client.ts`

**Step 1: Create the client**

This module fetches XML from volby.cz and parses it into structured election results. The XML structure varies slightly by election type but follows a common pattern:

```xml
<VYSLEDKY_OKRES>
  <OKRES NUTS_OKRES="CZ0642">
    <OBEC CIS_OBEC="539571" NAZ_OBEC="Brno">
      <UCAST ZAPSANI_VOLICI="..." VYDANE_OBALKY="..." UCAST_PROC="..." PLATNE_HLASY="..." />
      <HLASY_STRANA KSTRANA="6" HLASY="9" PROC_HLASU="6.76" />
    </OBEC>
  </OKRES>
</VYSLEDKY_OKRES>
```

Party names come from a separate codebook XML (`kstrana.xml`).

```typescript
import { XMLParser } from "fast-xml-parser";

const TIMEOUT_MS = 15_000;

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

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "",
  isArray: (name) =>
    ["OBEC", "HLASY_STRANA", "OKRES", "HLASY_KANDID", "KANDID"].includes(name),
});

async function fetchXml(url: string): Promise<string | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Fetch party codebook (kstrana.xml) for an election to map KSTRANA codes to names.
 */
async function fetchPartyCodebook(
  baseUrl: string,
): Promise<Map<number, string>> {
  // Try common codebook locations
  const codebookUrls = [
    baseUrl.replace(/\/okresy\/.*$/, "/kstrana.xml"),
    baseUrl
      .replace(/\/vysledky.*$/, "")
      .replace(/\/odata.*$/, "/odata/kstrana.xml"),
  ];

  for (const url of codebookUrls) {
    const xml = await fetchXml(url);
    if (!xml) continue;
    try {
      const data = parser.parse(xml);
      const map = new Map<number, string>();
      // Handle both root element variants
      const parties =
        data?.KSTRANA?.STRANA ??
        data?.CISELNIK?.STRANA ??
        data?.CISELNIKY?.KSTRANA?.STRANA ??
        [];
      const list = Array.isArray(parties) ? parties : [parties];
      for (const p of list) {
        if (p?.KSTRANA && p?.NAZEV) {
          map.set(Number(p.KSTRANA), String(p.NAZEV));
        }
        if (p?.VSTRANA && p?.NAZEV_STRANY) {
          map.set(Number(p.VSTRANA), String(p.NAZEV_STRANY));
        }
      }
      if (map.size > 0) return map;
    } catch {
      continue;
    }
  }
  return new Map();
}

/**
 * Fetch candidate preference votes for a municipality.
 */
async function fetchCandidateVotes(
  baseUrl: string,
  cisObce: string,
  partyNames: Map<number, string>,
): Promise<ElectionCandidateVote[]> {
  // Try common candidate file patterns
  const candidateUrls = [
    baseUrl.replace(/vysledky_okres_.*$/, `vysledky_kandid.xml`),
    baseUrl.replace(/\/okresy\/.*$/, "/vysledky_kandid.xml"),
  ];

  for (const url of candidateUrls) {
    const xml = await fetchXml(url);
    if (!xml) continue;
    try {
      const data = parser.parse(xml);
      const candidates: ElectionCandidateVote[] = [];

      // Navigate to municipality candidates
      const findCandidates = (obj: Record<string, unknown>): void => {
        if (!obj || typeof obj !== "object") return;
        const obec = (obj as Record<string, unknown>)["OBEC"];
        if (Array.isArray(obec)) {
          for (const o of obec) {
            if (String(o?.CIS_OBEC) === cisObce) {
              const kandList = o?.HLASY_KANDID ?? o?.KANDID ?? [];
              const list = Array.isArray(kandList) ? kandList : [kandList];
              for (const k of list) {
                if (k?.JMENO || k?.PRIJMENI) {
                  candidates.push({
                    name: [k.TITULPRED, k.JMENO, k.PRIJMENI, k.TITULZA]
                      .filter(Boolean)
                      .join(" ")
                      .trim(),
                    partyName:
                      partyNames.get(Number(k.KSTRANA)) ??
                      `Strana ${k.KSTRANA}`,
                    preferenceVotes: Number(k.HLASY ?? k.POCHLASU ?? 0),
                  });
                }
              }
            }
          }
        }
        // Recurse into child objects
        for (const val of Object.values(obj)) {
          if (val && typeof val === "object" && !Array.isArray(val)) {
            findCandidates(val as Record<string, unknown>);
          }
        }
      };

      findCandidates(data);
      if (candidates.length > 0) {
        // Sort by preference votes descending, take top 20
        return candidates
          .sort((a, b) => b.preferenceVotes - a.preferenceVotes)
          .slice(0, 20);
      }
    } catch {
      continue;
    }
  }
  return [];
}

/**
 * Parse district-level XML and extract results for a specific municipality.
 */
function parseMunicipalityFromDistrictXml(
  xml: string,
  cisObce: string,
  partyNames: Map<number, string>,
): MunicipalityElectionResult | null {
  const data = parser.parse(xml);

  // Find the municipality — navigate through possible root structures
  const findObec = (obj: unknown): Record<string, unknown> | null => {
    if (!obj || typeof obj !== "object") return null;
    const rec = obj as Record<string, unknown>;
    if (rec["OBEC"]) {
      const obcList = Array.isArray(rec["OBEC"]) ? rec["OBEC"] : [rec["OBEC"]];
      for (const obec of obcList) {
        if (String(obec?.CIS_OBEC) === cisObce)
          return obec as Record<string, unknown>;
      }
    }
    for (const val of Object.values(rec)) {
      if (val && typeof val === "object") {
        const found = findObec(val);
        if (found) return found;
      }
    }
    return null;
  };

  const obec = findObec(data);
  if (!obec) return null;

  const ucast = (obec["UCAST"] ?? {}) as Record<string, unknown>;
  const hlasyStrany = obec["HLASY_STRANA"];
  const partyList = Array.isArray(hlasyStrany)
    ? hlasyStrany
    : hlasyStrany
      ? [hlasyStrany]
      : [];

  const parties: ElectionPartyResult[] = partyList
    .map((p: Record<string, unknown>) => ({
      partyCode: Number(p.KSTRANA ?? p.VSTRANA ?? 0),
      partyName:
        partyNames.get(Number(p.KSTRANA ?? p.VSTRANA ?? 0)) ??
        `Strana ${p.KSTRANA}`,
      votes: Number(p.HLASY ?? p.POCHLASU ?? 0),
      percentage: Number(p.PROC_HLASU ?? p.PROCHLASU ?? 0),
    }))
    .filter((p: ElectionPartyResult) => p.votes > 0)
    .sort(
      (a: ElectionPartyResult, b: ElectionPartyResult) => b.votes - a.votes,
    );

  return {
    municipalityCode: cisObce,
    municipalityName: String(obec["NAZ_OBEC"] ?? ""),
    registeredVoters: Number(
      ucast["ZAPSANI_VOLICI"] ?? ucast["ZAP_VOL_CELKEM"] ?? 0,
    ),
    envelopesIssued: Number(
      ucast["VYDANE_OBALKY"] ?? ucast["VYD_OBAL_CELKEM"] ?? 0,
    ),
    turnoutPercent: Number(ucast["UCAST_PROC"] ?? 0),
    validVotes: Number(ucast["PLATNE_HLASY"] ?? ucast["PL_HL_CELKEM"] ?? 0),
    parties,
    candidates: [],
  };
}

/**
 * Fetch election results for a municipality from a district-level URL.
 */
export async function fetchDistrictElectionResults(
  url: string,
  cisObce: string,
): Promise<MunicipalityElectionResult | null> {
  console.log(`[csu-elections] Fetching: ${url}`);
  const xml = await fetchXml(url);
  if (!xml) {
    console.log(`[csu-elections] No data from ${url}`);
    return null;
  }

  const partyNames = await fetchPartyCodebook(url);
  const result = parseMunicipalityFromDistrictXml(xml, cisObce, partyNames);

  if (result && partyNames.size > 0) {
    // Try to fetch candidate preference votes
    result.candidates = await fetchCandidateVotes(url, cisObce, partyNames);
  }

  return result;
}

/**
 * Fetch municipal election results directly by cislo_obce.
 */
export async function fetchMunicipalElectionResults(
  url: string,
  cisObce: string,
): Promise<MunicipalityElectionResult | null> {
  console.log(`[csu-elections] Fetching municipal: ${url}`);
  const xml = await fetchXml(url);
  if (!xml) return null;

  const partyNames = await fetchPartyCodebook(url);
  return parseMunicipalityFromDistrictXml(xml, cisObce, partyNames);
}
```

**Step 2: Commit**

```bash
git add src/infrastructure/csu-elections/csu-elections-client.ts
git commit -m "feat: add ČSÚ elections XML client and parser"
```

---

## Task 4: `fetchElectionResults` use case

**Files:**

- Create: `src/application/use-cases/fetch-election-results.ts`

**Step 1: Create the use case**

```typescript
import { createHash } from "crypto";
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import type { MunicipalitySourceRepository } from "@/domain/repositories/municipality-source-repository";
import type { UserRepository } from "@/domain/repositories/user-repository";
import type { KnowledgeItem } from "@/domain/entities";
import {
  ELECTION_TYPES,
  buildMunicipalElectionUrl,
  type ElectionType,
} from "@/infrastructure/csu-elections/election-types";
import {
  fetchDistrictElectionResults,
  fetchMunicipalElectionResults,
  type MunicipalityElectionResult,
} from "@/infrastructure/csu-elections/csu-elections-client";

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

function computeElectionHash(
  cisObce: string,
  electionId: string,
  year: number,
): string {
  return createHash("sha256")
    .update(`election:${cisObce}:${electionId}:${year}`)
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
  lines.push(
    `Účast: ${result.turnoutPercent.toFixed(1).replace(".", ",")} % ` +
      `(${result.envelopesIssued} ze ${result.registeredVoters} zapsaných voličů, ` +
      `${result.validVotes} platných hlasů)`,
  );
  lines.push("");
  lines.push("Výsledky:");

  for (let i = 0; i < result.parties.length; i++) {
    const p = result.parties[i];
    lines.push(
      `${i + 1}. ${p.partyName} — ${p.votes} hlasů (${p.percentage.toFixed(2).replace(".", ",")} %)`,
    );

    // Add preference votes for this party's candidates
    const partyCandidates = result.candidates.filter(
      (c) => c.partyName === p.partyName && c.preferenceVotes > 0,
    );
    if (partyCandidates.length > 0) {
      const top5 = partyCandidates.slice(0, 5);
      lines.push(
        `   Preferenční hlasy: ${top5.map((c) => `${c.name} (${c.preferenceVotes})`).join(", ")}`,
      );
    }
  }

  return lines.join("\n");
}

/**
 * Fetch election results for a municipality from ČSÚ open data.
 *
 * @param electionTypes - Which election types to fetch. If empty, detects from ELECTION_TYPES.years.
 */
export async function fetchElectionResults(
  deps: FetchElectionResultsDeps,
  municipalityId: string,
  year: number,
  electionTypeIds?: string[],
): Promise<FetchElectionResultsResult> {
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

  if (!municipality.cisObce) {
    console.log("[fetchElectionResults] No cisObce set, skipping");
    return {
      totalFetched: 0,
      totalCreated: 0,
      totalSkipped: 0,
      errors: ["cisObce not set"],
    };
  }

  if (!municipality.nutsOkres) {
    console.log("[fetchElectionResults] No nutsOkres set, skipping");
    return {
      totalFetched: 0,
      totalCreated: 0,
      totalSkipped: 0,
      errors: ["nutsOkres not set"],
    };
  }

  // Find createdBy user
  const users = await deps.userRepository.findByMunicipality(municipalityId);
  const createdBy = users[0]?.id;
  if (!createdBy) {
    return {
      totalFetched: 0,
      totalCreated: 0,
      totalSkipped: 0,
      errors: ["No user found"],
    };
  }

  // Get or create MunicipalitySource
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

  // Determine which election types to fetch
  const typesToFetch = electionTypeIds
    ? ELECTION_TYPES.filter((et) => electionTypeIds.includes(et.id))
    : ELECTION_TYPES.filter((et) => et.years.includes(year));

  const result: FetchElectionResultsResult = {
    totalFetched: 0,
    totalCreated: 0,
    totalSkipped: 0,
    errors: [],
  };

  const itemsToCreate: Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">[] =
    [];

  for (const electionType of typesToFetch) {
    const hash = computeElectionHash(
      municipality.cisObce,
      electionType.id,
      year,
    );

    // Check for duplicate
    const existing = await deps.knowledgeItemRepository.findByContentHash(
      municipalityId,
      hash,
    );
    if (existing) {
      result.totalSkipped++;
      continue;
    }

    try {
      let electionResult: MunicipalityElectionResult | null = null;

      if (electionType.id === "municipal") {
        // Municipal elections use direct cislo_obce endpoint
        const url = buildMunicipalElectionUrl(year, municipality.cisObce);
        electionResult = await fetchMunicipalElectionResults(
          url,
          municipality.cisObce,
        );
      } else if (electionType.id === "senate") {
        // Senate has a different structure — skip for now, complex obvody mapping
        console.log(
          `[fetchElectionResults] Skipping senate (complex structure)`,
        );
        continue;
      } else {
        const url = electionType.buildUrl(year, municipality.nutsOkres);
        if (!url) continue;
        electionResult = await fetchDistrictElectionResults(
          url,
          municipality.cisObce,
        );
      }

      if (!electionResult) {
        console.log(
          `[fetchElectionResults] No data for ${electionType.id} ${year}`,
        );
        continue;
      }

      result.totalFetched++;

      const content = formatElectionContent(
        electionType,
        year,
        municipality.name,
        electionResult,
      );

      // Determine date — use election day if known, otherwise July 1 as midpoint
      const electionDate = new Date(year, 6, 1);

      itemsToCreate.push({
        municipalityId,
        title: `${electionType.label} ${year}`.slice(0, 200),
        content,
        type: "statistic" as const,
        category: "volby",
        sourceType: "api" as const,
        sourceId: source.id,
        sourceUrl: `https://www.volby.cz/opendata/${electionType.codePrefix}${year}/${electionType.codePrefix}${year}_opendata.htm`,
        contentHash: hash,
        date: electionDate,
        dateEnd: null,
        confidence: 0.95,
        verified: false,
        relevance: 0.9,
        tags: ["volby", electionType.tag],
        metadata: {
          electionType: electionType.id,
          electionCode: `${electionType.codePrefix}${year}`,
          turnoutPercent: electionResult.turnoutPercent,
          registeredVoters: electionResult.registeredVoters,
          validVotes: electionResult.validVotes,
          topParties: electionResult.parties.slice(0, 5).map((p) => ({
            name: p.partyName,
            votes: p.votes,
            percentage: p.percentage,
          })),
        },
        createdBy,
      });
    } catch (err) {
      const msg = `${electionType.id}: ${err instanceof Error ? err.message : "Unknown error"}`;
      console.error(`[fetchElectionResults] Error: ${msg}`);
      result.errors.push(msg);
    }
  }

  if (itemsToCreate.length > 0) {
    await deps.knowledgeItemRepository.createMany(itemsToCreate);
    result.totalCreated = itemsToCreate.length;
  }

  // Update source timestamp
  await deps.municipalitySourceRepository.update(source.id, {
    lastFetchAt: new Date(),
    lastError: result.errors.length > 0 ? result.errors.join("; ") : null,
  });

  console.log(
    `[fetchElectionResults] Done: fetched=${result.totalFetched}, created=${result.totalCreated}, skipped=${result.totalSkipped}`,
  );

  return result;
}
```

**Step 2: Commit**

```bash
git add src/application/use-cases/fetch-election-results.ts
git commit -m "feat: add fetchElectionResults use case"
```

---

## Task 5: Metadata adapter

**Files:**

- Create: `src/infrastructure/adapters/csu-elections-adapter.ts`

**Step 1: Create adapter (metadata-only, following existing pattern)**

```typescript
import type { SourceAdapter } from "@/domain/services/source-adapter";
import type { KnowledgeItem } from "@/domain/entities";

export class CsuElectionsAdapter implements SourceAdapter {
  readonly id = "csu_elections";
  readonly name = "ČSÚ volby";
  readonly description =
    "Volební výsledky z otevřených dat Českého statistického úřadu (volby.cz)";
  readonly supportsScheduled = false;
  readonly supportsOnDemand = true;
  readonly requiresConfig = true;

  async fetch(
    _municipalityId: string,
    _config: Record<string, unknown>,
    _since?: Date,
  ): Promise<Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">[]> {
    // Election fetching is orchestrated by fetch-election-results use case.
    return [];
  }

  async validate(config: Record<string, unknown>): Promise<boolean> {
    return (
      typeof config.cisObce === "string" &&
      /^\d{6}$/.test(config.cisObce) &&
      typeof config.nutsOkres === "string" &&
      /^CZ\d{4}$/.test(config.nutsOkres)
    );
  }
}
```

**Step 2: Commit**

```bash
git add src/infrastructure/adapters/csu-elections-adapter.ts
git commit -m "feat: add CsuElectionsAdapter metadata adapter"
```

---

## Task 6: Election detection in Wikipedia parser

**Files:**

- Modify: `src/infrastructure/wikipedia/parse-yearly-events.ts`

**Step 1: Add election detection to WikiEvent**

Add `isElection` field to the `WikiEvent` interface (line 1):

```typescript
export interface WikiEvent {
  text: string;
  category: "world" | "national";
  month: string | null;
  day: number | null;
  isElection: boolean;
}
```

**Step 2: Import and use ELECTION_MENTION_RE**

At the top of the file, after existing imports, add:

```typescript
import { ELECTION_MENTION_RE } from "@/infrastructure/csu-elections/election-types";
```

**Step 3: Set isElection when pushing events**

Change the `events.push` call (line 116) from:

```typescript
events.push({ text, category: currentCategory, month, day });
```

to:

```typescript
events.push({
  text,
  category: currentCategory,
  month,
  day,
  isElection: currentCategory === "national" && ELECTION_MENTION_RE.test(text),
});
```

**Step 4: Commit**

```bash
git add src/infrastructure/wikipedia/parse-yearly-events.ts
git commit -m "feat: detect election mentions in Wikipedia events"
```

---

## Task 7: Trigger election fetch from `fetchWikipediaEvents`

**Files:**

- Modify: `src/application/use-cases/fetch-wikipedia-events.ts`

**Step 1: Add election fetch import and dependency**

Add to imports (after line 10):

```typescript
import { fetchElectionResults } from "@/application/use-cases/fetch-election-results";
import { detectElectionTypes } from "@/infrastructure/csu-elections/election-types";
```

Add `municipalityRepository: MunicipalityRepository` to `FetchWikipediaEventsDeps`:

```typescript
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";

interface FetchWikipediaEventsDeps {
  municipalitySourceRepository: MunicipalitySourceRepository;
  knowledgeItemRepository: KnowledgeItemRepository;
  userRepository: UserRepository;
  municipalityRepository: MunicipalityRepository;
}
```

**Step 2: Add election result to return type**

```typescript
export interface FetchWikipediaEventsResult {
  totalParsed: number;
  totalCreated: number;
  totalSkippedDuplicate: number;
  electionsFetched: number;
}
```

**Step 3: After creating wiki items (before final return), add election detection**

After the `createMany` call and before `municipalitySourceRepository.update`, add:

```typescript
// Detect and fetch election results
let electionsFetched = 0;
const electionEvents = events.filter((e) => e.isElection);
if (electionEvents.length > 0) {
  const detectedTypes = detectElectionTypes(
    electionEvents.map((e) => e.text),
    year,
  );
  if (detectedTypes.length > 0) {
    console.log(
      `[fetchWikipediaEvents] Detected elections: ${detectedTypes.map((t) => t.id).join(", ")}`,
    );
    try {
      const electionResult = await fetchElectionResults(
        {
          knowledgeItemRepository: deps.knowledgeItemRepository,
          municipalityRepository: deps.municipalityRepository,
          municipalitySourceRepository: deps.municipalitySourceRepository,
          userRepository: deps.userRepository,
        },
        municipalityId,
        year,
        detectedTypes.map((t) => t.id),
      );
      electionsFetched = electionResult.totalCreated;
    } catch (e) {
      console.error("[fetchWikipediaEvents] Election fetch failed:", e);
    }
  }
}
```

Update the return statement to include `electionsFetched`.

**Step 4: Update the caller in generate route**

In `src/app/api/chronicle/generate/route.ts`, update the `fetchWikipediaEvents` call (around line 80) to pass `municipalityRepository`:

```typescript
const wikiResult = await fetchWikipediaEvents(
  {
    municipalitySourceRepository: container.municipalitySourceRepository,
    knowledgeItemRepository: container.knowledgeItemRepository,
    userRepository: container.userRepository,
    municipalityRepository: container.municipalityRepository,
  },
  municipalityId,
  parsed.data.year,
);
```

Also, after the wiki items are added to `prepared.aiInput`, add fetched election items too:

```typescript
if (wikiResult.electionsFetched > 0) {
  const electionItems = freshItems.filter((item) => item.category === "volby");
  for (const item of electionItems) {
    prepared.aiInput.knowledgeItems.push({
      title: item.title,
      content: item.content,
      type: item.type,
      date: item.date,
      category: item.category,
      tags: item.tags,
    });
    prepared.knowledgeItemIds.push(item.id);
  }
}
```

**Step 5: Commit**

```bash
git add src/application/use-cases/fetch-wikipedia-events.ts src/app/api/chronicle/generate/route.ts
git commit -m "feat: trigger election data fetch when Wikipedia mentions elections"
```

---

## Task 8: Fallback trigger in generate route

**Files:**

- Modify: `src/app/api/chronicle/generate/route.ts`

**Step 1: Add fallback election fetch**

After the wiki auto-fetch block (after line ~116), add a new block that checks if there are national wiki items mentioning elections but no `category: "volby"` items:

```typescript
// Fallback: if wiki items mention elections but no election data exists, fetch it
const hasElectionMention = prepared.aiInput.knowledgeItems.some(
  (item) =>
    item.category === "national" &&
    item.content &&
    /\bvolb[yáě]\b|\bzvolen[aáíý]?\b/i.test(item.content),
);
const hasElectionData = prepared.aiInput.knowledgeItems.some(
  (item) => item.category === "volby",
);
if (hasElectionMention && !hasElectionData) {
  try {
    const { fetchElectionResults } =
      await import("@/application/use-cases/fetch-election-results");
    const electionResult = await fetchElectionResults(
      {
        knowledgeItemRepository: container.knowledgeItemRepository,
        municipalityRepository: container.municipalityRepository,
        municipalitySourceRepository: container.municipalitySourceRepository,
        userRepository: container.userRepository,
      },
      municipalityId,
      parsed.data.year,
    );
    if (electionResult.totalCreated > 0) {
      const electionItems =
        await container.knowledgeItemRepository.findByMunicipality(
          municipalityId,
        );
      const newElectionItems = electionItems.filter(
        (item) => item.category === "volby",
      );
      for (const item of newElectionItems) {
        prepared.aiInput.knowledgeItems.push({
          title: item.title,
          content: item.content,
          type: item.type,
          date: item.date,
          category: item.category,
          tags: item.tags,
        });
        prepared.knowledgeItemIds.push(item.id);
      }
    }
  } catch (e) {
    console.error("[generate] Fallback election fetch failed:", e);
  }
}
```

**Step 2: Type check**

Run: `npx tsc --noEmit`
Expected: 0 errors

**Step 3: Commit**

```bash
git add src/app/api/chronicle/generate/route.ts
git commit -m "feat: add fallback election data fetch in generate route"
```

---

## Task 9: Auto-lookup `cisObce` during onboarding

**Files:**

- Create: `src/infrastructure/csu-elections/lookup-municipality-code.ts`
- Modify: `src/application/use-cases/discover-municipality-context.ts`

**Step 1: Create municipality code lookup**

```typescript
import { XMLParser } from "fast-xml-parser";

const TIMEOUT_MS = 10_000;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "",
  isArray: (name) => ["OBEC", "OKRES"].includes(name),
});

/**
 * Lookup municipality cisObce and nutsOkres from ČSÚ codebook.
 * Uses the most recent parliamentary election codebook (widely available).
 */
export async function lookupMunicipalityCode(
  name: string,
  district: string | null,
): Promise<{ cisObce: string; nutsOkres: string } | null> {
  // Try recent election codebooks
  const codebookYears = [2025, 2024, 2022, 2021];
  const prefixes = ["ps", "kz", "kv"];

  for (const year of codebookYears) {
    for (const prefix of prefixes) {
      try {
        const url = `https://www.volby.cz/appdata/${prefix}${year}/odata/cisob.xml`;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
        let text: string;
        try {
          const res = await fetch(url, { signal: controller.signal });
          if (!res.ok) continue;
          text = await res.text();
        } finally {
          clearTimeout(timeout);
        }

        const data = parser.parse(text);
        const okresy = data?.CISOB?.OKRES ?? data?.OKRES ?? [];
        const okresList = Array.isArray(okresy) ? okresy : [okresy];

        const nameLower = name.toLowerCase().trim();
        const matches: {
          cisObce: string;
          nutsOkres: string;
          okresName: string;
        }[] = [];

        for (const okres of okresList) {
          const obce = okres?.OBEC ?? [];
          const obceList = Array.isArray(obce) ? obce : [obce];
          for (const obec of obceList) {
            const obecName = String(obec?.NAZ_OBEC ?? "")
              .toLowerCase()
              .trim();
            if (obecName === nameLower) {
              matches.push({
                cisObce: String(obec.CIS_OBEC),
                nutsOkres: String(okres.NUTS_OKRES ?? okres.NUTS),
                okresName: String(okres.NAZ_OKRES ?? ""),
              });
            }
          }
        }

        if (matches.length === 0) continue;
        if (matches.length === 1) return matches[0];

        // Multiple matches — try to disambiguate by district
        if (district) {
          const districtLower = district.toLowerCase();
          const match = matches.find((m) =>
            m.okresName.toLowerCase().includes(districtLower),
          );
          if (match) return match;
        }

        // Can't disambiguate — return null (user must set manually)
        console.log(
          `[lookupMunicipalityCode] Ambiguous: ${matches.length} matches for "${name}"`,
        );
        return null;
      } catch {
        continue;
      }
    }
  }

  return null;
}
```

**Step 2: Add auto-lookup to discover-municipality-context**

In `src/application/use-cases/discover-municipality-context.ts`, add import:

```typescript
import { lookupMunicipalityCode } from "@/infrastructure/csu-elections/lookup-municipality-code";
```

After the context is saved (after line 158, the `municipalityRepository.update` call with `context`), add:

```typescript
// Auto-lookup cisObce if not set
if (!municipality.cisObce) {
  try {
    const codes = await lookupMunicipalityCode(
      municipality.name,
      municipality.district,
    );
    if (codes) {
      await deps.municipalityRepository.update(municipalityId, {
        cisObce: codes.cisObce,
        nutsOkres: codes.nutsOkres,
      });
      console.log(
        `[discoverMunicipalityContext] Auto-set cisObce=${codes.cisObce}, nutsOkres=${codes.nutsOkres}`,
      );
    }
  } catch (e) {
    console.error("[discoverMunicipalityContext] cisObce lookup failed:", e);
  }
}
```

**Step 3: Commit**

```bash
git add src/infrastructure/csu-elections/lookup-municipality-code.ts src/application/use-cases/discover-municipality-context.ts
git commit -m "feat: auto-lookup cisObce during municipality context discovery"
```

---

## Task 10: Final type check and verification

**Step 1: Type check**

Run: `npx tsc --noEmit`
Expected: 0 errors

**Step 2: Verify file structure**

New files:

- `src/infrastructure/csu-elections/election-types.ts`
- `src/infrastructure/csu-elections/csu-elections-client.ts`
- `src/infrastructure/csu-elections/lookup-municipality-code.ts`
- `src/infrastructure/adapters/csu-elections-adapter.ts`
- `src/application/use-cases/fetch-election-results.ts`

Modified files:

- `src/domain/entities/municipality.ts` — added `cisObce`, `nutsOkres`
- `src/infrastructure/database/schema/municipalities.ts` — added columns
- `src/app/api/municipality/route.ts` — added fields to validator
- `src/infrastructure/wikipedia/parse-yearly-events.ts` — added `isElection` to WikiEvent
- `src/application/use-cases/fetch-wikipedia-events.ts` — trigger election fetch
- `src/app/api/chronicle/generate/route.ts` — pass municipalityRepository, fallback fetch
- `src/application/use-cases/discover-municipality-context.ts` — auto-lookup cisObce

**Step 3: Manual testing checklist**

1. Set `cisObce` and `nutsOkres` in municipality settings (or verify auto-lookup works)
2. Generate chronicle for a year with elections (e.g. 2024) → should auto-fetch ČSÚ data
3. Check knowledge items list → new items with category "volby" should appear
4. In wizard data-review-step → "Volby" checkbox should appear
5. Generate with "Volby" selected → prose paragraph about election results
