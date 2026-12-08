import {
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { apiTokens } from "./api-tokens";
import { chronicleEntries } from "./chronicle-entries";
import { createId } from "../utils";

export const externalLinks = pgTable(
  "external_links",
  {
    id: text("id").primaryKey().$defaultFn(createId),
    tokenId: text("token_id")
      .notNull()
      .references(() => apiTokens.id, { onDelete: "cascade" }),
    entryId: text("entry_id")
      .notNull()
      .references(() => chronicleEntries.id, { onDelete: "cascade" }),
    sessionId: text("session_id"),
    cursorMessageId: text("cursor_message_id"),
    lastActivityAt: timestamp("last_activity_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("external_links_token_session_idx").on(
      table.tokenId,
      table.sessionId,
    ),
    index("external_links_token_entry_idx").on(table.tokenId, table.entryId),
  ],
);
