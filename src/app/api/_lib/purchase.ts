import { NextResponse } from "next/server";
import { NotFoundError } from "@/domain/errors";
import { ChronicleAlreadyPaidError } from "@/application/billing/purchase-chronicle";

/** Payments are off: the purchase routes are not there. */
export function paymentsOffResponse(): NextResponse {
  return NextResponse.json({ error: "Platby nejsou zapnuté" }, { status: 404 });
}

/** What a purchase route answers when buying or checking failed. */
export function purchaseErrorResponse(error: unknown): NextResponse {
  if (error instanceof NotFoundError) {
    return NextResponse.json({ error: "Kronika nenalezena" }, { status: 404 });
  }
  if (error instanceof ChronicleAlreadyPaidError) {
    return NextResponse.json(
      { error: "Kronika je už zaplacená." },
      { status: 409 },
    );
  }
  console.error("[purchase] failed", error);
  return NextResponse.json(
    {
      error:
        "Platbu se teď nepodařilo připravit ani ověřit. Zkuste to prosím za chvíli.",
    },
    { status: 503 },
  );
}
