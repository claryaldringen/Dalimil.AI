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

        // Strip common ARES prefixes ("Obec Račice" → "Račice")
        const nameLower = name
          .replace(/^(Obec|Město|Městys|Statutární město)\s+/i, "")
          .toLowerCase()
          .trim();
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

        // Can't disambiguate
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
