export interface PlaceInfo {
  /** Best guess of the municipality (obec) at the location. */
  municipalityName: string;
  /** Part of the municipality (část obce, čtvrť), when different. */
  partName: string | null;
  /** District (okres) without the word "okres". */
  district: string | null;
  /** Region (kraj). */
  region: string | null;
  /** Other names at the location that may be the municipality instead. */
  alternativeNames: string[];
}

export interface ReverseGeocodingService {
  findPlace(lat: number, lon: number): Promise<PlaceInfo | null>;
}
