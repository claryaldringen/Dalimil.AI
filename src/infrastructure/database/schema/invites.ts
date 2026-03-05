import { pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { municipalities } from "./municipalities";
import { users } from "./users";
import { createId } from "../utils";

export const invites = pgTable("invites", {
  id: text("id").primaryKey().$defaultFn(createId),
  municipalityId: text("municipality_id")
    .notNull()
    .references(() => municipalities.id),
  role: text("role", { enum: ["reader", "chronicler", "mayor"] })
    .notNull()
    .default("reader"),
  token: text("token").notNull().unique(),
  createdBy: text("created_by")
    .notNull()
    .references(() => users.id),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  usedBy: text("used_by"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
