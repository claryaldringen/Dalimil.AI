import { index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import type { UsagePurpose } from "@/domain/entities/ai-usage";
import { createId } from "../utils";

/**
 * Every model call the app made, with its tokens and cost (written by the
 * usage middleware of the provider registry). A ledger, only ever appended
 * to: the ids carry no foreign keys, so a row keeps counting after its user,
 * municipality or chronicle is deleted and deleting them never fails on it.
 */
export const aiUsage = pgTable(
  "ai_usage",
  {
    id: text("id").primaryKey().$defaultFn(createId),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    userId: text("user_id"),
    municipalityId: text("municipality_id"),
    chronicleEntryId: text("chronicle_entry_id"),
    purpose: text("purpose").$type<UsagePurpose>().notNull(),
    modelId: text("model_id").notNull(),
    inputTokens: integer("input_tokens").notNull(),
    outputTokens: integer("output_tokens").notNull(),
    cacheReadTokens: integer("cache_read_tokens").notNull(),
    cacheWriteTokens: integer("cache_write_tokens").notNull(),
    webSearches: integer("web_searches").notNull(),
    webFetches: integer("web_fetches").notNull(),
    costHaler: integer("cost_haler").notNull(),
  },
  (table) => [
    index("ai_usage_chronicle_entry_idx").on(table.chronicleEntryId),
    index("ai_usage_created_at_idx").on(table.createdAt),
  ],
);
