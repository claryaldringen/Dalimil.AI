import { NextResponse } from "next/server";
import { getContainer } from "@/container";
import { sessionUser } from "@/app/api/_lib/session";
import {
  paymentsOffResponse,
  purchaseErrorResponse,
} from "@/app/api/_lib/purchase";
import { purchaseQr } from "@/application/billing/purchase-chronicle";

/**
 * The QR image of the chronicle's pending purchase, for the payment card.
 * Asked of Účtárna with the app's key by the purchase's stored payment
 * request – the browser never talks to Účtárna, and nothing the page sends
 * names the request. `vs` (the purchase's variable symbol) gives each
 * purchase its own address; another purchase's is 404.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const container = getContainer();
  if (!container.paymentGateway.enabled) return paymentsOffResponse();
  const user = await sessionUser();
  if (!user.ok) return user.response;
  try {
    const qr = await purchaseQr(container, {
      chronicleEntryId: id,
      userId: user.userId,
      variableSymbol: new URL(request.url).searchParams.get("vs"),
    });
    if (!qr) {
      return NextResponse.json({ error: "QR kód nenalezen" }, { status: 404 });
    }
    return new NextResponse(qr.body, {
      headers: {
        "Content-Type": qr.contentType,
        "Cache-Control": "private, max-age=300",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return purchaseErrorResponse(error);
  }
}
