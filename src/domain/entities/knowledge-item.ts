export type KnowledgeItemType =
  | "event"
  | "fact"
  | "statistic"
  | "document_excerpt"
  | "weather"
  | "transport";

export type KnowledgeSourceType =
  | "crawl"
  | "upload"
  | "api"
  | "manual"
  | "question"
  | "external"
  /** Found on the internet by Dalimil (web search), with its page. */
  | "web";

export interface KnowledgeItem {
  id: string;
  municipalityId: string;
  title: string;
  content: string | null;
  type: KnowledgeItemType;
  category: string | null;
  sourceType: KnowledgeSourceType;
  sourceId: string | null;
  sourceUrl: string | null;
  contentHash: string | null;
  date: Date | null;
  dateEnd: Date | null;
  confidence: number;
  verified: boolean;
  relevance: number;
  tags: string[];
  metadata: Record<string, unknown>;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}
