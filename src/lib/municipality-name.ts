/**
 * ARES names municipalities with their legal kind: "Obec Kaliště",
 * "Město Pelhřimov", "Hlavní město Praha". People and maps use the plain name.
 */
const KIND_PREFIX = /^(obec|město|městys|statutární město|hlavní město)\s+/i;

/** "Obec Kaliště" → "Kaliště". */
export function plainMunicipalityName(name: string): string {
  return name.trim().replace(KIND_PREFIX, "").trim();
}

function key(name: string): string {
  return plainMunicipalityName(name)
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ");
}

/** Whether two names mean the same municipality ("Kaliště" = "Obec Kaliště"). */
export function sameMunicipalityName(a: string, b: string): boolean {
  return key(a) === key(b);
}
