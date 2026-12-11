/** What the ČHMÚ readers (weather, water levels) write alike. */

export const MONTH_NAMES = [
  "leden",
  "únor",
  "březen",
  "duben",
  "květen",
  "červen",
  "červenec",
  "srpen",
  "září",
  "říjen",
  "listopad",
  "prosinec",
];

/** Kilometres between two points (haversine). */
export function distanceKm(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number },
): number {
  const toRad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toRad;
  const dLon = (b.lon - a.lon) * toRad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * toRad) * Math.cos(b.lat * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/**
 * ", 3,9 km od obce" – how far a station is from the municipality, when
 * both are placed; nothing otherwise.
 */
export function distanceFromMunicipality(
  station: { lat?: number; lon?: number },
  place: { lat?: number; lon?: number },
): string {
  if (
    station.lat == null ||
    station.lon == null ||
    place.lat == null ||
    place.lon == null
  ) {
    return "";
  }
  const km = distanceKm(
    { lat: place.lat, lon: place.lon },
    { lat: station.lat, lon: station.lon },
  );
  return `, ${km.toFixed(1).replace(".", ",")} km od obce`;
}
