export interface SourceEvent {
  id: string;
  municipalityId: string;
  title: string;
  description: string | null;
  category: string | null;
  eventDate: Date;
  sourceUrl: string | null;
  contentHash: string | null;
  sourceType: "manual" | "crawl" | "import";
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}
