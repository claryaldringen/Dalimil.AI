export interface AresSearchResult {
  ico: string;
  name: string;
  region: string | null;
  district: string | null;
  address: string | null;
}

export interface AresService {
  searchMunicipalities(query: string): Promise<AresSearchResult[]>;
}
