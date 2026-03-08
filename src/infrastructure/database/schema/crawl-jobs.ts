import { pgTable, text, timestamp, integer } from "drizzle-orm/pg-core";
import { municipalities } from "./municipalities";
import { users } from "./users";
import { createId } from "../utils";

export const crawlJobs = pgTable("crawl_jobs", {
  id: text("id").primaryKey().$defaultFn(createId),
  municipalityId: text("municipality_id")
    .notNull()
    .references(() => municipalities.id),
  status: text("status", {
    enum: ["pending", "running", "completed", "failed"],
  })
    .notNull()
    .default("pending"),
  trigger: text("trigger", {
    enum: ["onboarding", "manual", "scheduled"],
  }).notNull(),
  maxDepth: integer("max_depth").notNull().default(3),
  maxPages: integer("max_pages").notNull().default(200),
  pagesDiscovered: integer("pages_discovered").notNull().default(0),
  pagesCrawled: integer("pages_crawled").notNull().default(0),
  itemsExtracted: integer("items_extracted").notNull().default(0),
  initiatedBy: text("initiated_by").references(() => users.id),
  errorMessage: text("error_message"),
  startedAt: timestamp("started_at", { withTimezone: true }),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});
