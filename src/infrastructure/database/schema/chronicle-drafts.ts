import { pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { municipalities } from "./municipalities";
import { users } from "./users";

/**
 * The new-chronicle conversation in progress: the municipality settled so far
 * (one draft per user; the conversation itself is in setup_messages).
 */
export const chronicleDrafts = pgTable("chronicle_drafts", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  municipalityId: text("municipality_id").references(() => municipalities.id, {
    onDelete: "set null",
  }),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});
