export interface CrawledPage {
  id: string;
  municipalityId: string;
  crawlJobId: string;
  url: string;
  contentHash: string | null;
  title: string | null;
  depth: number;
  httpStatus: number | null;
  contentChanged: boolean;
  errorMessage: string | null;
  /**
   * How many times the page's text names each year ("2023" → 4); null for a
   * page read before this was kept, or not read at all.
   */
  yearMentions: Record<string, number> | null;
  crawledAt: Date;
  createdAt: Date;
}
