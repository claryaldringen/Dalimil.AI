import {
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { municipalities } from "./municipalities";
import { users } from "./users";

/** Who may work on a municipality: one row per user and municipality. */
export const municipalityMembers = pgTable(
  "municipality_members",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    municipalityId: text("municipality_id")
      .notNull()
      .references(() => municipalities.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.municipalityId] }),
    index("municipality_members_municipality_idx").on(table.municipalityId),
  ],
);
