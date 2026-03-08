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
  discoverWebsite(municipalityName: string): Promise<string | null>;
  scrapeData(url: string): Promise<ScrapedMunicipalityData>;
}
