import { vi } from "vitest";
import type { ChroniclePurchase } from "@/domain/entities";
import { FREE_ALLOWANCE_HALER, PAID_ALLOWANCE_HALER } from "@/lib/pricing";
import type { AccessState } from "../chronicle-access";

export function purchase(
  overrides: Partial<ChroniclePurchase> = {},
): ChroniclePurchase {
  return {
    id: "p1",
    chronicleEntryId: "e1",
    userId: "u1",
    reference: "chronicle-e1-1",
    paymentRequestId: "pr1",
    variableSymbol: "1000001",
    amountHaler: 19900,
    paidAmountHaler: 19900,
    refundedAmountHaler: 0,
    allowanceHaler: PAID_ALLOWANCE_HALER,
    status: "paid",
    test: false,
    createdAt: new Date(),
    paidAt: new Date(),
    continuedAt: null,
    ...overrides,
  };
}

/** What the gate reads when payments are off: no other lookup is needed. */
export const PAYMENTS_OFF = { paymentGateway: { enabled: false } };

/**
 * Payments on, and a chronicle in `state`: unpaid, or with one paid
 * purchase; nothing spent, or everything it may spend.
 */
export function billingIn(state: AccessState) {
  const paid = state === "paid" || state === "exhausted";
  const cap = FREE_ALLOWANCE_HALER + (paid ? PAID_ALLOWANCE_HALER : 0);
  const spent = state === "free" || state === "paid" ? 0 : cap;
  return {
    paymentGateway: { enabled: true },
    chroniclePurchaseRepository: {
      listByChronicle: vi.fn(async () => (paid ? [purchase()] : [])),
    },
    aiUsageRepository: { spentHaler: vi.fn(async () => spent) },
  };
}
