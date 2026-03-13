const TIMEOUT_MS = 10_000;

interface AresResponse {
  sidlo?: {
    kodOkresu?: number;
    kodObce?: number;
    nazevOkresu?: string;
  };
}

/**
 * Convert ARES kodOkresu (e.g. 3212) to NUTS LAU1 code (e.g. "CZ020C").
 * Structure: first 2 digits → NUTS3 region prefix, last 2 digits → hex suffix.
 */
const KOD_OKRESU_PREFIX_TO_NUTS3: Record<number, string> = {
  11: "CZ010", // Praha
  32: "CZ020", // Středočeský
  33: "CZ031", // Jihočeský
  34: "CZ032", // Plzeňský
  41: "CZ041", // Karlovarský
  42: "CZ042", // Ústecký
  51: "CZ051", // Liberecký
  52: "CZ052", // Královéhradecký
  53: "CZ053", // Pardubický
  63: "CZ063", // Vysočina
  64: "CZ064", // Jihomoravský
  71: "CZ071", // Olomoucký
  72: "CZ072", // Zlínský
  80: "CZ080", // Moravskoslezský
};

function kodOkresuToNuts(kodOkresu: number): string | null {
  const prefix = Math.floor(kodOkresu / 100);
  const suffix = kodOkresu % 100;
  const nuts3 = KOD_OKRESU_PREFIX_TO_NUTS3[prefix];
  if (!nuts3) return null;
  return nuts3 + suffix.toString(16).toUpperCase();
}

/**
 * Lookup municipality cisObce (kodObce) and nutsOkres from ARES API using ICO.
 * Falls back to volby.cz codebook if ICO is not available.
 */
export async function lookupMunicipalityCode(
  ico: string | null,
  name: string,
  district: string | null,
): Promise<{ cisObce: string; nutsOkres: string } | null> {
  // Primary: lookup via ARES using ICO
  if (ico) {
    const result = await lookupViaAres(ico);
    if (result) return result;
  }

  // Fallback: search volby.cz codebook by name
  return lookupViaVolbyCz(name, district);
}

async function lookupViaAres(
  ico: string,
): Promise<{ cisObce: string; nutsOkres: string } | null> {
  try {
    const url = `https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty/${ico}`;
    const res = await fetch(url, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return null;

    const data = (await res.json()) as AresResponse;
    const kodObce = data?.sidlo?.kodObce;
    const kodOkresu = data?.sidlo?.kodOkresu;

    if (!kodObce || !kodOkresu) return null;

    const nutsOkres = kodOkresuToNuts(kodOkresu);
    if (!nutsOkres) return null;

    return {
      cisObce: String(kodObce),
      nutsOkres,
    };
  } catch {
    return null;
  }
}

async function lookupViaVolbyCz(
  name: string,
  district: string | null,
): Promise<{ cisObce: string; nutsOkres: string } | null> {
  // Strip common ARES prefixes ("Obec Račice" → "Račice")
  const cleanName = name
    .replace(/^(Obec|Město|Městys|Statutární město)\s+/i, "")
    .toLowerCase()
    .trim();

  // Try to find the municipality in volby.cz codebook
  const urls = [
    "https://volby.cz/opendata/kz2024/xml/cisob.xml",
    "https://volby.cz/opendata/ep2024/xml/cisob.xml",
    "https://volby.cz/opendata/ps2021/xml/cisob.xml",
  ];

  for (const url of urls) {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) continue;

      const text = await res.text();

      // Parse simple XML structure: <CISOB_ROW><OBEC_PREZ>...</OBEC_PREZ><NAZEVOBCE>...</NAZEVOBCE></CISOB_ROW>
      const matches: string[] = [];
      const regex =
        /<CISOB_ROW>\s*<OBEC_PREZ>(\d+)<\/OBEC_PREZ>\s*<NAZEVOBCE>([^<]+)<\/NAZEVOBCE>\s*<\/CISOB_ROW>/g;
      let match;
      while ((match = regex.exec(text)) !== null) {
        if (match[2].toLowerCase().trim() === cleanName) {
          matches.push(match[1]);
        }
      }

      if (matches.length === 1) {
        console.log(
          `[lookupMunicipalityCode] Found cisObce=${matches[0]} via volby.cz, but nutsOkres unavailable (ARES lookup needed for election results)`,
        );
        return { cisObce: matches[0], nutsOkres: "" };
      }

      // Multiple matches — can't disambiguate without district info in this format
      if (matches.length > 1 && district) {
        console.log(
          `[lookupMunicipalityCode] ${matches.length} matches for "${name}" in volby.cz, can't disambiguate`,
        );
      }
    } catch {
      continue;
    }
  }

  return null;
}
