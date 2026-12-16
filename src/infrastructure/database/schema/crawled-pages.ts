import {
  pgTable,
  text,
  timestamp,
  integer,
  boolean,
  jsonb,
} from "drizzle-orm/pg-core";
import { municipalities } from "./municipalities";
import { crawlJobs } from "./crawl-jobs";
import { createId } from "../utils";

export const crawledPages = pgTable("crawled_pages", {
  id: text("id").primaryKey().$defaultFn(createId),
  municipalityId: text("municipality_id")
    .notNull()
    .references(() => municipalities.id),
  crawlJobId: text("crawl_job_id")
    .notNull()
    .references(() => crawlJobs.id),
  url: text("url").notNull(),
  contentHash: text("content_hash"),
  title: text("title"),
  depth: integer("depth").notNull().default(0),
  httpStatus: integer("http_status"),
  contentChanged: boolean("content_changed").notNull().default(true),
  errorMessage: text("error_message"),
  yearMentions: jsonb("year_mentions").$type<Record<string, number>>(),
  crawledAt: timestamp("crawled_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
