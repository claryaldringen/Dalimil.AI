export interface CrawlJob {
  id: string;
  municipalityId: string;
  status: "pending" | "running" | "completed" | "failed";
  trigger: "onboarding" | "manual" | "scheduled";
  maxDepth: number;
  maxPages: number;
  pagesDiscovered: number;
  pagesCrawled: number;
  itemsExtracted: number;
  initiatedBy: string | null;
  errorMessage: string | null;
  startedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}
