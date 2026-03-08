import { pgTable, text, timestamp, integer } from "drizzle-orm/pg-core";
import { municipalities } from "./municipalities";
import { chronicleEntries } from "./chronicle-entries";
import { users } from "./users";
import { createId } from "../utils";

export const aiGenerations = pgTable("ai_generations", {
  id: text("id").primaryKey().$defaultFn(createId),
  municipalityId: text("municipality_id")
    .notNull()
    .references(() => municipalities.id),
  chronicleEntryId: text("chronicle_entry_id").references(
    () => chronicleEntries.id,
    { onDelete: "set null" },
  ),
  prompt: text("prompt").notNull(),
  response: text("response").notNull(),
  tokensUsed: integer("tokens_used").notNull(),
  model: text("model").notNull(),
  durationMs: integer("duration_ms").notNull(),
  createdBy: text("created_by")
    .notNull()
    .references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
