export interface AresSearchResult {
  ico: string;
  name: string;
  region: string | null;
  district: string | null;
  address: string | null;
}

export interface AresService {
  searchMunicipalities(query: string): Promise<AresSearchResult[]>;
  /** The municipality with this IČO, or null (unknown or not a municipality). */
  findMunicipalityByIco(ico: string): Promise<AresSearchResult | null>;
}
