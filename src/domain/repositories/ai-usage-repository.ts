import type { NewAiUsage, UsagePurpose } from "../entities/ai-usage";

/** Calls and their cost for one chronicle, municipality and purpose. */
export interface UsageReportRow {
  chronicleEntryId: string | null;
  municipalityId: string | null;
  purpose: UsagePurpose;
  calls: number;
  costHaler: number;
}

/** The ledger of model calls; rows are only ever added. */
export interface AiUsageRepository {
  record(row: NewAiUsage): Promise<void>;
  /** What the model calls of a chronicle have cost so far, in haléře. */
  spentHaler(chronicleEntryId: string): Promise<number>;
  /** Calls and cost grouped by chronicle, municipality and purpose; all of them when `since` is null. */
  report(since: Date | null): Promise<UsageReportRow[]>;
}
