const TIMEOUT_MS = 10_000;

interface AresResponse {
  sidlo?: {
    kodObce?: number;
    nazevOkresu?: string;
    nazevObce?: string;
  };
}

/**
 * NUTS (LAU 1) code of every district by its name, as the election office
 * lists them (volby.cz, cnumnuts.xml). ARES numbers districts by the regions
 * of before 2000 (Svitavy is 3609, in the Pardubice region CZ053), so its
 * number says nothing about the NUTS code; the name does.
 */
const DISTRICT_NUTS: Record<string, string> = {
  Praha: "CZ0100",
  Benešov: "CZ0201",
  Beroun: "CZ0202",
  Kladno: "CZ0203",
  Kolín: "CZ0204",
  "Kutná Hora": "CZ0205",
  Mělník: "CZ0206",
  "Mladá Boleslav": "CZ0207",
  Nymburk: "CZ0208",
  "Praha-východ": "CZ0209",
  "Praha-západ": "CZ020A",
  Příbram: "CZ020B",
  Rakovník: "CZ020C",
  "České Budějovice": "CZ0311",
  "Český Krumlov": "CZ0312",
  "Jindřichův Hradec": "CZ0313",
  Písek: "CZ0314",
  Prachatice: "CZ0315",
  Strakonice: "CZ0316",
  Tábor: "CZ0317",
  Domažlice: "CZ0321",
  Klatovy: "CZ0322",
  "Plzeň-město": "CZ0323",
  "Plzeň-jih": "CZ0324",
  "Plzeň-sever": "CZ0325",
  Rokycany: "CZ0326",
  Tachov: "CZ0327",
  Cheb: "CZ0411",
  "Karlovy Vary": "CZ0412",
  Sokolov: "CZ0413",
  Děčín: "CZ0421",
  Chomutov: "CZ0422",
  Litoměřice: "CZ0423",
  Louny: "CZ0424",
  Most: "CZ0425",
  Teplice: "CZ0426",
  "Ústí nad Labem": "CZ0427",
  "Česká Lípa": "CZ0511",
  "Jablonec nad Nisou": "CZ0512",
  Liberec: "CZ0513",
  Semily: "CZ0514",
  "Hradec Králové": "CZ0521",
  Jičín: "CZ0522",
  Náchod: "CZ0523",
  "Rychnov nad Kněžnou": "CZ0524",
  Trutnov: "CZ0525",
  Chrudim: "CZ0531",
  Pardubice: "CZ0532",
  Svitavy: "CZ0533",
  "Ústí nad Orlicí": "CZ0534",
  "Havlíčkův Brod": "CZ0631",
  Jihlava: "CZ0632",
  Pelhřimov: "CZ0633",
  Třebíč: "CZ0634",
  "Žďár nad Sázavou": "CZ0635",
  Blansko: "CZ0641",
  "Brno-město": "CZ0642",
  "Brno-venkov": "CZ0643",
  Břeclav: "CZ0644",
  Hodonín: "CZ0645",
  Vyškov: "CZ0646",
  Znojmo: "CZ0647",
  Jeseník: "CZ0711",
  Olomouc: "CZ0712",
  Prostějov: "CZ0713",
  Přerov: "CZ0714",
  Šumperk: "CZ0715",
  Kroměříž: "CZ0721",
  "Uherské Hradiště": "CZ0722",
  Vsetín: "CZ0723",
  Zlín: "CZ0724",
  Bruntál: "CZ0801",
  "Frýdek-Místek": "CZ0802",
  Karviná: "CZ0803",
  "Nový Jičín": "CZ0804",
  Opava: "CZ0805",
  "Ostrava-město": "CZ0806",
};

/** Prague has no district in ARES; the election office files it as CZ0100. */
export function districtNuts(
  districtName: string | undefined,
  municipalityName: string | undefined,
): string | null {
  if (districtName) return DISTRICT_NUTS[districtName] ?? null;
  return municipalityName === "Praha" ? DISTRICT_NUTS.Praha : null;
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
    if (!kodObce) return null;

    const nutsOkres = districtNuts(
      data?.sidlo?.nazevOkresu,
      data?.sidlo?.nazevObce,
    );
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
