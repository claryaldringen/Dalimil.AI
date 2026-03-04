import { pgTable, text, primaryKey } from "drizzle-orm/pg-core";
import { chronicleEntries } from "./chronicle-entries";
import { knowledgeItems } from "./knowledge-items";

export const chronicleEntryKnowledgeItems = pgTable(
  "chronicle_entry_knowledge_items",
  {
    chronicleEntryId: text("chronicle_entry_id")
      .notNull()
      .references(() => chronicleEntries.id, { onDelete: "cascade" }),
    knowledgeItemId: text("knowledge_item_id")
      .notNull()
      .references(() => knowledgeItems.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.chronicleEntryId, table.knowledgeItemId] }),
  ],
);
