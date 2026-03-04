import { pgTable, text, timestamp, boolean, jsonb } from "drizzle-orm/pg-core";
import { municipalities } from "./municipalities";
import { createId } from "../utils";

export const municipalitySources = pgTable("municipality_sources", {
  id: text("id").primaryKey().$defaultFn(createId),
  municipalityId: text("municipality_id")
    .notNull()
    .references(() => municipalities.id),
  adapterId: text("adapter_id").notNull(),
  enabled: boolean("enabled").notNull().default(true),
  config: jsonb("config")
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  schedule: text("schedule"),
  lastFetchAt: timestamp("last_fetch_at", { withTimezone: true }),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});
