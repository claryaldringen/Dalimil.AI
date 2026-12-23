import type { PaymentGateway } from "@/domain/services/payment-gateway";
import { PRICES_ARE_PLACEHOLDERS } from "@/lib/pricing";

let warned = false;

/**
 * Says once per process what is wrong with payments that are switched on:
 * a webhook nobody can verify, and prices that are still placeholders.
 * Nothing while payments are off – in tests, `yarn dev` and the eval script.
 */
export function warnAboutPaymentSetup(
  gateway: Pick<PaymentGateway, "enabled" | "webhookConfigured">,
  pricesArePlaceholders: boolean = PRICES_ARE_PLACEHOLDERS,
): void {
  if (warned || !gateway.enabled) return;
  warned = true;
  if (!gateway.webhookConfigured) {
    console.warn(
      "[payments] UCTARNA_WEBHOOK_SECRET is not set: every Účtárna webhook is refused, and a payment is learnt only when a page asks for it.",
    );
  }
  if (pricesArePlaceholders) {
    console.warn(
      "[payments] the prices in src/lib/pricing.ts are still placeholders (PRICES_ARE_PLACEHOLDERS): set them from yarn usage:report before taking money.",
    );
  }
}
