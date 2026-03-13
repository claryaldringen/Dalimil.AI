import { pgTable, text, timestamp, integer } from "drizzle-orm/pg-core";
import { municipalities } from "./municipalities";
import { users } from "./users";
import { chroniclePreparations } from "./chronicle-preparations";
import { createId } from "../utils";

export const chronicleEntries = pgTable("chronicle_entries", {
  id: text("id").primaryKey().$defaultFn(createId),
  municipalityId: text("municipality_id")
    .notNull()
    .references(() => municipalities.id),
  title: text("title").notNull(),
  content: text("content"),
  year: integer("year").notNull(),
  period: text("period"),
  status: text("status", {
    enum: ["draft", "review", "approved", "published"],
  })
    .notNull()
    .default("draft"),
  createdBy: text("created_by")
    .notNull()
    .references(() => users.id),
  approvedBy: text("approved_by").references(() => users.id),
  preparationId: text("preparation_id").references(
    () => chroniclePreparations.id,
  ),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  generatingStatus: text("generating_status"),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});
