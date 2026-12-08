export interface CrawlPageResult {
  html: string;
  contentHash: string;
  title: string | null;
  links: string[];
  httpStatus: number;
}

export interface CrawlerService {
  fetchPage(url: string, baseUrl: string): Promise<CrawlPageResult | null>;
  computeHash(content: string): string;
  /** A public file (e.g. an older chronicle as PDF); null when refused or too big. */
  fetchFile(url: string): Promise<{ buffer: Buffer; mimeType: string } | null>;
}
