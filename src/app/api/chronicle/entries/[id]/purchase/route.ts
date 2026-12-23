import { NextResponse } from "next/server";
import { getContainer } from "@/container";
import { sessionUser } from "@/app/api/_lib/session";
import {
  paymentsOffResponse,
  purchaseErrorResponse,
} from "@/app/api/_lib/purchase";
import {
  purchaseChronicle,
  purchaseStatus,
} from "@/application/billing/purchase-chronicle";

/**
 * The chronicle's state, the price due and its purchase. The page polls it
 * while the payment card is shown; a pending purchase is asked about in
 * Účtárna each time.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const container = getContainer();
  if (!container.paymentGateway.enabled) return paymentsOffResponse();
  const user = await sessionUser();
  if (!user.ok) return user.response;
  try {
    return NextResponse.json(
      await purchaseStatus(container, {
        chronicleEntryId: id,
        userId: user.userId,
      }),
    );
  } catch (error) {
    return purchaseErrorResponse(error);
  }
}

/** Pay for the chronicle: its pending purchase, or a new one. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const container = getContainer();
  if (!container.paymentGateway.enabled) return paymentsOffResponse();
  const user = await sessionUser();
  if (!user.ok) return user.response;
  try {
    return NextResponse.json(
      await purchaseChronicle(container, {
        chronicleEntryId: id,
        userId: user.userId,
        // After a card payment the payer comes back to the chronicle on
        // the address they bought it from.
        origin: new URL(request.url).origin,
      }),
    );
  } catch (error) {
    return purchaseErrorResponse(error);
  }
}
