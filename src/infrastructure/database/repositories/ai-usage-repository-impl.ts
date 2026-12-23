import { count, eq, gte, sum } from "drizzle-orm";
import type { NewAiUsage } from "@/domain/entities";
import type { AiUsageRepository, UsageReportRow } from "@/domain/repositories";
import type { Database } from "../client";
import { aiUsage } from "../schema";

export class AiUsageRepositoryImpl implements AiUsageRepository {
  constructor(private db: Database) {}

  async record(row: NewAiUsage): Promise<void> {
    await this.db.insert(aiUsage).values(row);
  }

  async spentHaler(chronicleEntryId: string): Promise<number> {
    const [row] = await this.db
      .select({ total: sum(aiUsage.costHaler) })
      .from(aiUsage)
      .where(eq(aiUsage.chronicleEntryId, chronicleEntryId));
    // Postgres sums integers into a bigint, which arrives as a string.
    return Number(row?.total ?? 0);
  }

  async report(since: Date | null): Promise<UsageReportRow[]> {
    const rows = await this.db
      .select({
        chronicleEntryId: aiUsage.chronicleEntryId,
        municipalityId: aiUsage.municipalityId,
        purpose: aiUsage.purpose,
        calls: count(),
        costHaler: sum(aiUsage.costHaler),
      })
      .from(aiUsage)
      .where(since ? gte(aiUsage.createdAt, since) : undefined)
      .groupBy(
        aiUsage.chronicleEntryId,
        aiUsage.municipalityId,
        aiUsage.purpose,
      );
    return rows.map((row) => ({
      ...row,
      calls: Number(row.calls),
      costHaler: Number(row.costHaler ?? 0),
    }));
  }
}
