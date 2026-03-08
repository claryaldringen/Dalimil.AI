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
  crawledAt: Date;
  createdAt: Date;
}
