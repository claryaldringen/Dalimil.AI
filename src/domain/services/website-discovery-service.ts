export interface ScrapedNewsItem {
  title: string;
  description: string | null;
  date: Date | null;
}

export interface ScrapedMunicipalityData {
  description: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  officeAddress: string | null;
  news: ScrapedNewsItem[];
}

export interface WebsiteDiscoveryService {
  /** Tries the usual addresses; `onCheck` hears each one as it is tried. */
  discoverWebsite(
    municipalityName: string,
    onCheck?: (url: string, found: boolean) => void,
  ): Promise<string | null>;
  scrapeData(url: string): Promise<ScrapedMunicipalityData>;
}
