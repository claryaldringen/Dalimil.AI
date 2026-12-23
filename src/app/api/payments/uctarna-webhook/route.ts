import { NextResponse } from "next/server";
import { z } from "zod";
import { getContainer } from "@/container";
import {
  learnOfPayment,
  type PaymentNotice,
} from "@/application/billing/sync-purchase";

const noticeSchema = z.object({
  paymentRequest: z.object({
    id: z.string().min(1),
    reference: z.string().min(1),
  }),
});

function noticeOf(rawBody: string): PaymentNotice | null {
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return null;
  }
  const parsed = noticeSchema.safeParse(body);
  if (!parsed.success) return null;
  return {
    reference: parsed.data.paymentRequest.reference,
    paymentRequestId: parsed.data.paymentRequest.id,
  };
}

/**
 * A notice that is not Účtárna's, or cannot be told to be. Logged with the
 * reason only – never what the notice says –, so a missing or wrong secret
 * is noticed: until it is fixed, payments are learnt only when a page asks.
 */
function refused(reason: string) {
  console.error(`[uctarna webhook] refused a notice: ${reason}`);
  return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
}

/**
 * Účtárna's notice that a payment request was paid or refunded. Signed by
 * Účtárna, needs no session; the body only names the purchase, whose state
 * is then read from Účtárna. Anything but 2xx makes Účtárna deliver again.
 */
export async function POST(request: Request) {
  const container = getContainer();
  if (!container.paymentGateway.enabled) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  // The signature covers the body exactly as sent: read before parsing.
  const rawBody = await request.text();
  const signature = request.headers.get("x-uctarna-signature");
  if (!container.paymentGateway.webhookConfigured) {
    return refused(
      "UCTARNA_WEBHOOK_SECRET is not set, so no signature can be checked",
    );
  }
  if (!container.paymentGateway.verifySignature(rawBody, signature)) {
    return refused(
      signature ? "its signature does not match" : "it has no signature",
    );
  }

  const notice = noticeOf(rawBody);
  if (!notice) {
    // Signed by Účtárna, so delivering it again would not make it readable.
    console.warn(
      "[uctarna webhook] ignored a notice without a payment request",
    );
    return NextResponse.json({ ok: true });
  }
  try {
    const outcome = await learnOfPayment(container, notice);
    if (outcome !== "synced") {
      console.warn(`[uctarna webhook] ${outcome}: ${notice.reference}`);
    }
  } catch (error) {
    console.error("[uctarna webhook] could not learn of a payment", error);
    return NextResponse.json(
      { error: "Payment service unavailable" },
      { status: 503 },
    );
  }
  return NextResponse.json({ ok: true });
}
