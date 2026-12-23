import type { ChroniclePurchase } from "@/domain/entities";
import type {
  ChroniclePurchaseRepository,
  PurchaseState,
} from "@/domain/repositories";
import type { PaymentGateway, RemotePayment } from "@/domain/services";

/**
 * What the purchase says once it agrees with its payment request in Účtárna:
 * - paid: `paid` with what arrived (the price itself when Účtárna does not
 *   say); a refund of everything that arrived makes it `refunded`, a smaller
 *   refund is only stored;
 * - expired or cancelled: that status, unless it was paid;
 * - pending: nothing changes – a paid purchase never goes back.
 */
function agreedState(
  purchase: ChroniclePurchase,
  remote: RemotePayment,
): PurchaseState {
  if (remote.status === "paid") {
    const paidAmountHaler = remote.paidAmountHaler ?? purchase.amountHaler;
    const refundedAll =
      paidAmountHaler > 0 && remote.refundedAmountHaler >= paidAmountHaler;
    return {
      status: refundedAll ? "refunded" : "paid",
      paidAmountHaler,
      refundedAmountHaler: remote.refundedAmountHaler,
      test: remote.test,
      paidAt: purchase.paidAt ?? new Date(),
    };
  }
  const wasPaid = purchase.status === "paid" || purchase.status === "refunded";
  return {
    status:
      remote.status === "pending" || wasPaid ? purchase.status : remote.status,
    paidAmountHaler: purchase.paidAmountHaler,
    refundedAmountHaler: purchase.refundedAmountHaler,
    test: purchase.test,
    paidAt: purchase.paidAt,
  };
}

function sameState(purchase: ChroniclePurchase, state: PurchaseState): boolean {
  return (
    purchase.status === state.status &&
    purchase.paidAmountHaler === state.paidAmountHaler &&
    purchase.refundedAmountHaler === state.refundedAmountHaler &&
    purchase.test === state.test &&
    purchase.paidAt?.getTime() === state.paidAt?.getTime()
  );
}

/**
 * Stores what Účtárna says about a purchase's payment request – the only
 * place that changes a purchase's state. Applying the same state again
 * changes nothing.
 */
export async function syncPurchase(
  deps: {
    chroniclePurchaseRepository: Pick<ChroniclePurchaseRepository, "apply">;
  },
  purchase: ChroniclePurchase,
  remote: RemotePayment,
): Promise<ChroniclePurchase> {
  if (remote.id !== purchase.paymentRequestId) {
    throw new Error(
      `Payment request ${remote.id} is not the one of purchase ${purchase.id}.`,
    );
  }
  const state = agreedState(purchase, remote);
  if (sameState(purchase, state)) return purchase;
  return deps.chroniclePurchaseRepository.apply(purchase.id, state);
}

/** What a notice from Účtárna names: our reference and its payment request. */
export interface PaymentNotice {
  reference: string;
  paymentRequestId: string;
}

export type NoticeOutcome =
  | "synced"
  | "unknown-purchase"
  | "unknown-payment-request";

/**
 * Účtárna says a payment request changed (paid, refunded). The notice only
 * names the purchase: its state is read from Účtárna, never taken from the
 * notice. Nothing here tells the chat to continue – only a page asking does.
 */
export async function learnOfPayment(
  deps: {
    paymentGateway: Pick<PaymentGateway, "get">;
    chroniclePurchaseRepository: Pick<
      ChroniclePurchaseRepository,
      "findByReference" | "apply"
    >;
  },
  notice: PaymentNotice,
): Promise<NoticeOutcome> {
  const purchase = await deps.chroniclePurchaseRepository.findByReference(
    notice.reference,
  );
  if (!purchase || purchase.paymentRequestId !== notice.paymentRequestId) {
    return "unknown-purchase";
  }
  const remote = await deps.paymentGateway.get(purchase.paymentRequestId);
  if (!remote) return "unknown-payment-request";
  await syncPurchase(deps, purchase, remote);
  return "synced";
}
