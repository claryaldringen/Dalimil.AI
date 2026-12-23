import {
  boolean,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import type { PurchaseStatus } from "@/domain/entities/chronicle-purchase";
import { createId } from "../utils";

/**
 * Payments for chronicles. Like `ai_usage` a ledger without foreign keys: a
 * payment stays on record after its chronicle or user is deleted.
 */
export const chroniclePurchases = pgTable(
  "chronicle_purchases",
  {
    id: text("id").primaryKey().$defaultFn(createId),
    chronicleEntryId: text("chronicle_entry_id").notNull(),
    userId: text("user_id").notNull(),
    reference: text("reference").notNull(),
    paymentRequestId: text("payment_request_id").notNull(),
    variableSymbol: text("variable_symbol").notNull(),
    amountHaler: integer("amount_haler").notNull(),
    paidAmountHaler: integer("paid_amount_haler"),
    refundedAmountHaler: integer("refunded_amount_haler").notNull().default(0),
    allowanceHaler: integer("allowance_haler").notNull(),
    status: text("status").$type<PurchaseStatus>().notNull(),
    test: boolean("test").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    continuedAt: timestamp("continued_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("chronicle_purchases_reference_idx").on(table.reference),
    index("chronicle_purchases_chronicle_entry_idx").on(table.chronicleEntryId),
  ],
);
