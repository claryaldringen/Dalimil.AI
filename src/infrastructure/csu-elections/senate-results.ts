/**
 * Senate elections: a third of the 81 districts votes every two years, in two
 * rounds. The election office files the municipalities' votes only by polling
 * station, as one archive for the whole election; the candidates and the
 * district's own result are a separate small file.
 */

import { inflateRawSync } from "node:zlib";
import { XMLParser } from "fast-xml-parser";
import { CsuHttpError } from "./csu-elections-client";
import type { ElectionComparison } from "./csu-elections-client";

export interface SenateRound {
  round: 1 | 2;
  registeredVoters: number;
  envelopesIssued: number;
  turnoutPercent: number;
  validVotes: number;
  /** Most votes first. */
  candidates: { name: string; votes: number; percentage: number }[];
  /** The round in the whole Senate district, by candidate's name. */
  district?: ElectionComparison;
}

export interface SenateResult {
  districtNumber: number;
  districtName: string | null;
  /** Who won the seat, when the office says so. */
  elected: string | null;
  rounds: SenateRound[];
}

const TIMEOUT_MS = 30_000;

async function download(url: string): Promise<Response> {
  console.log(`[csu-elections] Fetching: ${url}`);
  const res = await fetch(url, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { "User-Agent": "DalimilAI/1.0 (obecni-kronika)" },
  });
  if (!res.ok) throw new CsuHttpError(res.status, url);
  return res;
}

/**
 * The first file of a ZIP archive, read by the archive's directory at its
 * end – the office's archives hold exactly one file.
 */
export function firstZipEntry(zip: Buffer): Buffer {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) throw new Error("Not a ZIP archive");
  const directory = zip.readUInt32LE(end + 16);
  if (zip.readUInt32LE(directory) !== 0x02014b50) {
    throw new Error("ZIP archive without a directory");
  }
  const method = zip.readUInt16LE(directory + 10);
  const size = zip.readUInt32LE(directory + 20);
  const local = zip.readUInt32LE(directory + 42);
  const start =
    local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
  const data = zip.subarray(start, start + size);
  if (method === 0) return Buffer.from(data);
  if (method === 8) return inflateRawSync(data);
  throw new Error(`ZIP compression ${method} is not supported`);
}

const field = (row: string, name: string): number => {
  const match = row.match(new RegExp(`<${name}>(\\d+)</${name}>`));
  return match ? Number(match[1]) : 0;
};

export interface SenateMunicipalityVotes {
  districtNumber: number;
  rounds: {
    round: 1 | 2;
    registeredVoters: number;
    envelopesIssued: number;
    validVotes: number;
    /** Votes by the candidate's number on the ballot. */
    votes: Map<number, number>;
  }[];
}

/**
 * The municipality's votes summed over its polling stations; null when the
 * municipality did not vote (its district was not up for election).
 */
export function parseSenateStations(
  xml: string,
  cisObce: string,
): SenateMunicipalityVotes | null {
  const mark = `<OBEC>${Number(cisObce)}</OBEC>`;
  const rows = xml.split("<SE_T5_ROW>").filter((row) => row.includes(mark));
  if (rows.length === 0) return null;
  const rounds = new Map<number, SenateMunicipalityVotes["rounds"][number]>();
  for (const row of rows) {
    const number = field(row, "KOLO");
    if (number !== 1 && number !== 2) continue;
    const round = rounds.get(number) ?? {
      round: number,
      registeredVoters: 0,
      envelopesIssued: 0,
      validVotes: 0,
      votes: new Map<number, number>(),
    };
    round.registeredVoters += field(row, "VOL_SEZNAM");
    round.envelopesIssued += field(row, "VYD_OBALKY");
    round.validVotes += field(row, "PL_HL_CELK");
    for (const match of row.matchAll(/<HLASY_(\d+)>(\d+)<\/HLASY_\1>/g)) {
      const candidate = Number(match[1]);
      round.votes.set(
        candidate,
        (round.votes.get(candidate) ?? 0) + Number(match[2]),
      );
    }
    rounds.set(number, round);
  }
  return {
    districtNumber: field(rows[0], "OBVOD"),
    rounds: [...rounds.values()].sort((a, b) => a.round - b.round),
  };
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "",
  parseAttributeValue: false,
  isArray: (tagName: string) =>
    tagName === "OBVOD" || tagName === "KANDIDAT" || tagName === "UCAST",
});

interface SenateDistrict {
  name: string | null;
  elected: string | null;
  /** Candidates by their number on the ballot. */
  names: Map<number, string>;
  /** Who ran in each round, by number. */
  ran: Map<1 | 2, Set<number>>;
  rounds: Map<1 | 2, ElectionComparison>;
}

/** One Senate district out of the election's results; null when not in them. */
export function parseSenateDistrict(
  xml: string,
  districtNumber: number,
): SenateDistrict | null {
  const districts = (xmlParser.parse(xml)?.VYSLEDKY?.OBVOD ?? []) as Record<
    string,
    unknown
  >[];
  const district = districts.find((d) => Number(d.CISLO) === districtNumber);
  if (!district) return null;
  const candidates = (district.KANDIDAT ?? []) as Record<string, string>[];
  const turnouts = new Map<number, number>();
  for (const u of (district.UCAST ?? []) as Record<string, string>[]) {
    turnouts.set(Number(u.KOLO), Number(u.UCAST_PROC));
  }
  const names = new Map<number, string>();
  const ran = new Map<1 | 2, Set<number>>();
  const rounds = new Map<1 | 2, ElectionComparison>();
  let elected: string | null = null;
  const name = typeof district.NAZEV === "string" ? district.NAZEV : null;
  for (const k of candidates) {
    const fullName = [k.JMENO, k.PRIJMENI].filter(Boolean).join(" ");
    names.set(Number(k.PORADOVE_CISLO), fullName);
    if (k.ZVOLEN_1KOLO === "ZVOLEN" || k.ZVOLEN_2KOLO === "ZVOLEN") {
      elected = fullName;
    }
  }
  for (const round of [1, 2] as const) {
    const percentages: Record<string, number> = {};
    const numbers = new Set<number>();
    for (const k of candidates) {
      const share = k[`HLASY_PROC_${round}KOLO`];
      if (share === undefined || isNaN(Number(share))) continue;
      numbers.add(Number(k.PORADOVE_CISLO));
      percentages[names.get(Number(k.PORADOVE_CISLO)) ?? ""] = Number(share);
    }
    const turnoutPercent = turnouts.get(round);
    if (numbers.size === 0) continue;
    ran.set(round, numbers);
    if (turnoutPercent !== undefined && !isNaN(turnoutPercent)) {
      rounds.set(round, { name, turnoutPercent, percentages });
    }
  }
  return { name, elected, names, ran, rounds };
}

/** The municipality's votes set against its district's candidates. */
export function combineSenate(
  votes: SenateMunicipalityVotes,
  district: SenateDistrict | null,
): SenateResult {
  const rounds = votes.rounds.map((r): SenateRound => {
    const ran = district?.ran.get(r.round);
    const candidates = [...r.votes.entries()]
      .filter(([number, count]) => (ran ? ran.has(number) : count > 0))
      .map(([number, count]) => ({
        name: district?.names.get(number) ?? `Kandidát č. ${number}`,
        votes: count,
        percentage: r.validVotes > 0 ? (count / r.validVotes) * 100 : 0,
      }))
      .sort((a, b) => b.votes - a.votes);
    return {
      round: r.round,
      registeredVoters: r.registeredVoters,
      envelopesIssued: r.envelopesIssued,
      turnoutPercent:
        r.registeredVoters > 0
          ? (r.envelopesIssued / r.registeredVoters) * 100
          : 0,
      validVotes: r.validVotes,
      candidates,
      district: district?.rounds.get(r.round),
    };
  });
  return {
    districtNumber: votes.districtNumber,
    districtName: district?.name ?? null,
    elected: district?.elected ?? null,
    rounds,
  };
}

/**
 * The municipality's Senate election; null when its district did not vote
 * that year.
 */
export async function fetchSenateResults(
  urls: { stations: string; results: string },
  cisObce: string,
): Promise<SenateResult | null> {
  const [archive, results] = await Promise.all([
    download(urls.stations).then((res) => res.arrayBuffer()),
    download(urls.results).then((res) => res.text()),
  ]);
  const stations = firstZipEntry(Buffer.from(archive)).toString("utf8");
  const votes = parseSenateStations(stations, cisObce);
  if (!votes) return null;
  return combineSenate(
    votes,
    parseSenateDistrict(results, votes.districtNumber),
  );
}
