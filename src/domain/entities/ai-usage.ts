/** What a model call was for; the usage report sums cost by it. */
export type UsagePurpose =
  | "chat"
  | "setup-chat"
  | "write"
  | "review"
  | "read-whole"
  | "assign-topics"
  | "plan"
  | "research"
  | "document"
  | "website"
  | "template"
  | "other";

/** One model call the app made: who it was for, its tokens and what it cost. */
export interface AiUsage {
  id: string;
  createdAt: Date;
  /** Who caused the call; null for work of the system (the weekly crawl). */
  userId: string | null;
  municipalityId: string | null;
  chronicleEntryId: string | null;
  purpose: UsagePurpose;
  /** The app's model id, e.g. `anthropic:claude-sonnet-5-5`. */
  modelId: string;
  /** Input tokens without the cached ones. */
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  webSearches: number;
  webFetches: number;
  /** The model cost of the call without margin, in haléře; 0 for a simulated model. */
  costHaler: number;
}

export type NewAiUsage = Omit<AiUsage, "id" | "createdAt">;
