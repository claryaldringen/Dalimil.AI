import { NextResponse } from "next/server";
import { getContainer } from "@/container";
import { sessionUser } from "@/app/api/_lib/session";
import {
  paymentsOffResponse,
  purchaseErrorResponse,
} from "@/app/api/_lib/purchase";
import { checkPurchase } from "@/application/billing/purchase-chronicle";

/** "Ověřit platbu": Účtárna reads the bank now. */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const container = getContainer();
  if (!container.paymentGateway.enabled) return paymentsOffResponse();
  const user = await sessionUser();
  if (!user.ok) return user.response;
  try {
    const purchase = await checkPurchase(container, {
      chronicleEntryId: id,
      userId: user.userId,
    });
    if (!purchase) {
      return NextResponse.json({ error: "Platba nenalezena" }, { status: 404 });
    }
    return NextResponse.json(purchase);
  } catch (error) {
    return purchaseErrorResponse(error);
  }
}
