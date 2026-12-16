/** A document (PDF, Word, …) a page links to. */
export interface WebsiteDocumentLink {
  url: string;
  /** The link's text, or the file name when the link has none. */
  label: string;
  /** A page of the website itself, read like a document. */
  page?: true;
}

export interface CrawlPageResult {
  html: string;
  contentHash: string;
  title: string | null;
  links: string[];
  /** Documents the page links to, on this website or elsewhere. */
  documents: WebsiteDocumentLink[];
  httpStatus: number;
}

export interface CrawlerService {
  fetchPage(url: string, baseUrl: string): Promise<CrawlPageResult | null>;
  computeHash(content: string): string;
  /** A public file (e.g. an older chronicle as PDF); null when refused or too big. */
  fetchFile(url: string): Promise<{ buffer: Buffer; mimeType: string } | null>;
}
