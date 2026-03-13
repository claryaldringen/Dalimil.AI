import { pgTable, text, timestamp, integer, jsonb } from "drizzle-orm/pg-core";
import { municipalities } from "./municipalities";
import { users } from "./users";
import { createId } from "../utils";

export const chroniclePreparations = pgTable("chronicle_preparations", {
  id: text("id").primaryKey().$defaultFn(createId),
  municipalityId: text("municipality_id")
    .notNull()
    .references(() => municipalities.id),
  year: integer("year").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id),
  sectionCoverage: jsonb("section_coverage").$type<{
    sections: Array<{
      id: string;
      name: string;
      status: "complete" | "partial" | "empty";
      itemCount: number;
      structuredData?: unknown;
    }>;
  }>(),
  chatHistory: jsonb("chat_history").$type<unknown[]>(),
  curatedData: jsonb("curated_data").$type<{
    sections: Array<{
      sectionId: string;
      selectedItems: Array<{
        itemId: string;
        cleanedContent: string;
        relevanceNote: string;
      }>;
      missingDataWarnings: string[];
    }>;
    curatedAt: string;
    itemsHash: string;
  }>(),
  status: text("status", {
    enum: ["in_progress", "ready", "generating", "completed"],
  })
    .notNull()
    .default("in_progress"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});
