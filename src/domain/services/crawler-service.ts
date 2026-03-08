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
}
