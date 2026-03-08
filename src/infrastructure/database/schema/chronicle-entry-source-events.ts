import { pgTable, text, primaryKey } from "drizzle-orm/pg-core";
import { chronicleEntries } from "./chronicle-entries";
import { sourceEvents } from "./source-events";

export const chronicleEntrySourceEvents = pgTable(
  "chronicle_entry_source_events",
  {
    chronicleEntryId: text("chronicle_entry_id")
      .notNull()
      .references(() => chronicleEntries.id, { onDelete: "cascade" }),
    sourceEventId: text("source_event_id")
      .notNull()
      .references(() => sourceEvents.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.chronicleEntryId, table.sourceEventId] }),
  ],
);
