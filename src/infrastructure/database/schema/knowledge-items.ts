import {
  pgTable,
  text,
  timestamp,
  date,
  real,
  boolean,
  jsonb,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { municipalities } from "./municipalities";
import { users } from "./users";
import { createId } from "../utils";

export const knowledgeItems = pgTable(
  "knowledge_items",
  {
    id: text("id").primaryKey().$defaultFn(createId),
    municipalityId: text("municipality_id")
      .notNull()
      .references(() => municipalities.id),
    title: text("title").notNull(),
    content: text("content"),
    type: text("type", {
      enum: [
        "event",
        "fact",
        "statistic",
        "document_excerpt",
        "weather",
        "transport",
      ],
    })
      .notNull()
      .default("event"),
    category: text("category"),
    sourceType: text("source_type", {
      enum: ["crawl", "upload", "api", "manual", "question", "external", "web"],
    })
      .notNull()
      .default("manual"),
    sourceId: text("source_id"),
    sourceUrl: text("source_url"),
    contentHash: text("content_hash"),
    date: date("date", { mode: "date" }),
    dateEnd: date("date_end", { mode: "date" }),
    confidence: real("confidence").notNull().default(1.0),
    verified: boolean("verified").notNull().default(false),
    relevance: real("relevance").notNull().default(0.5),
    tags: jsonb("tags").$type<string[]>().notNull().default([]),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex("ki_municipality_content_hash_uniq")
      .on(table.municipalityId, table.contentHash)
      .where(sql`${table.contentHash} IS NOT NULL`),
    index("ki_municipality_date_idx").on(table.municipalityId, table.date),
  ],
);
