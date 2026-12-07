import type {
  PlaceInfo,
  ReverseGeocodingService,
} from "@/domain/services/reverse-geocoding-service";

const ENDPOINT = "https://nominatim.openstreetmap.org/reverse";
/** Nominatim's usage policy asks for an identifying User-Agent. */
const USER_AGENT = "Dalimil.AI/1.0 (+https://dalimilai.cz)";
/** Nominatim's usage policy allows at most one request per second. */
const MIN_SPACING_MS = 1000;
const TIMEOUT_MS = 8000;

/** Shared by all instances: the limit applies to the whole app. */
let nextSlot = 0;

async function waitForSlot(): Promise<void> {
  const now = Date.now();
  const start = Math.max(now, nextSlot);
  nextSlot = start + MIN_SPACING_MS;
  if (start > now) {
    await new Promise((resolve) => setTimeout(resolve, start - now));
  }
}

type Address = Partial<
  Record<
    | "hamlet"
    | "village"
    | "suburb"
    | "town"
    | "city"
    | "municipality"
    | "district"
    | "county"
    | "state_district"
    | "region"
    | "state",
    string
  >
>;

/**
 * Maps a Czech Nominatim address. In Czech OSM data the municipality (obec)
 * is the most specific of village / town / city; a larger town may appear
 * next to it (the administrative centre around it), so it is kept only as an
 * alternative.
 */
function toPlace(address: Address): PlaceInfo | null {
  const ordered = [
    address.village,
    address.town,
    address.city,
    address.municipality,
  ].filter((n): n is string => Boolean(n?.trim()));
  const municipalityName = ordered[0];
  if (!municipalityName) return null;

  const part = address.hamlet ?? address.suburb ?? null;
  const district =
    address.district ?? address.county ?? address.state_district ?? null;

  return {
    municipalityName,
    partName: part && part !== municipalityName ? part : null,
    district: district ? district.replace(/^okres\s+/i, "") : null,
    region: address.region ?? address.state ?? null,
    alternativeNames: [...new Set(ordered.slice(1))].filter(
      (n) => n !== municipalityName,
    ),
  };
}

export class NominatimGeocodingService implements ReverseGeocodingService {
  async findPlace(lat: number, lon: number): Promise<PlaceInfo | null> {
    const params = new URLSearchParams({
      lat: String(lat),
      lon: String(lon),
      format: "jsonv2",
      zoom: "14",
      addressdetails: "1",
      "accept-language": "cs",
    });

    await waitForSlot();
    try {
      const response = await fetch(`${ENDPOINT}?${params}`, {
        headers: { "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) return null;
      const data = (await response.json()) as { address?: Address };
      return data.address ? toPlace(data.address) : null;
    } catch {
      return null;
    }
  }
}
