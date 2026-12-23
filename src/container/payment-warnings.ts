import type { PaymentGateway } from "@/domain/services/payment-gateway";

let warned = false;

/**
 * Says once per process what is wrong with payments that are switched on.
 * Nothing while payments are off – in tests, `yarn dev` and the eval script.
 */
export function warnAboutPaymentSetup(
  gateway: Pick<PaymentGateway, "enabled" | "webhookConfigured">,
): void {
  if (warned || !gateway.enabled) return;
  warned = true;
  if (!gateway.webhookConfigured) {
    console.warn(
      "[payments] UCTARNA_WEBHOOK_SECRET is not set: every Účtárna webhook is refused, and a payment is learnt only when a page asks for it.",
    );
  }
}
