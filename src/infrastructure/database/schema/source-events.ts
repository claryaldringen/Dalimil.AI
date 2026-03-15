import { pgTable, text, timestamp, date, index } from "drizzle-orm/pg-core";
import { municipalities } from "./municipalities";
import { users } from "./users";
import { createId } from "../utils";

export const sourceEvents = pgTable(
  "source_events",
  {
    id: text("id").primaryKey().$defaultFn(createId),
    municipalityId: text("municipality_id")
      .notNull()
      .references(() => municipalities.id),
    title: text("title").notNull(),
    description: text("description"),
    category: text("category"),
    eventDate: date("event_date", { mode: "date" }).notNull(),
    sourceUrl: text("source_url"),
    contentHash: text("content_hash"),
    sourceType: text("source_type", {
      enum: ["manual", "crawl", "import"],
    })
      .notNull()
      .default("manual"),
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
    index("se_municipality_content_hash_idx").on(
      table.municipalityId,
      table.contentHash,
    ),
  ],
);
