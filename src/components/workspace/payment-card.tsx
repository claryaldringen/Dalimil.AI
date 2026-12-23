"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { PurchaseView } from "@/application/billing/purchase-chronicle";
import { paymentRequiredText } from "@/lib/chronicle-chat";
import { formatKc } from "@/lib/money";
import {
  useChroniclePurchase,
  type PaymentRequest,
} from "@/hooks/use-chronicle-purchase";

/**
 * Paying for a chronicle, in the chat under the conversation (no dialog).
 * Shown while a payment is due: the chat asked for one (`request` – a
 * refused message or writing that waited), nothing runs without one, or the
 * user began paying. "Zaplatit" asks for the payment; the card then shows
 * how to pay and asks now and then whether the money arrived. Once it has,
 * the card goes away, and `onContinue` lets Dalimil go on with what the user
 * asked for – once per payment, also one that arrived while the page was
 * closed. Renders nothing while no payment is due (and with payments off).
 */
export function PaymentCard({
  chronicleId,
  request = null,
  onContinue,
}: {
  chronicleId: string;
  request?: PaymentRequest | null;
  onContinue: (purchase: PurchaseView) => void;
}) {
  const {
    due,
    purchase,
    working,
    error,
    retryInSeconds,
    notArrived,
    pay,
    check,
  } = useChroniclePurchase(chronicleId, { request, onContinue });
  /** A QR image the browser could not load: the details stay without it. */
  const [brokenQr, setBrokenQr] = useState<string | null>(null);
  // The card comes after the conversation's last word (or once the state is
  // loaded) and grows with how to pay: keep it in sight.
  const card = useRef<HTMLElement>(null);
  const shown = due !== null;
  const paying = purchase !== null;
  useEffect(() => {
    if (shown) card.current?.scrollIntoView?.({ block: "nearest" });
  }, [shown, paying]);
  if (!due) return null;

  const qrUrl =
    purchase?.qrUrl && purchase.qrUrl !== brokenQr ? purchase.qrUrl : null;

  return (
    <section
      ref={card}
      aria-label="Platba za kroniku"
      className="bg-background max-w-md rounded-xl border px-4 py-3.5 shadow-xs"
    >
      <p className="font-serif text-lg leading-snug font-semibold">
        {paymentRequiredText(due)}
      </p>
      {purchase ? (
        <>
          <div className="mt-3 flex flex-wrap items-start gap-4">
            {qrUrl && (
              // eslint-disable-next-line @next/next/no-img-element -- a private API image: the image optimizer would fetch it without the session
              <img
                src={qrUrl}
                alt="QR kód pro platbu převodem"
                width={128}
                height={128}
                className="size-32 rounded-md border"
                onError={() => setBrokenQr(qrUrl)}
              />
            )}
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
              {purchase.account && (
                <>
                  <dt className="text-muted-foreground">Číslo účtu</dt>
                  <dd className="font-medium">{purchase.account}</dd>
                </>
              )}
              <dt className="text-muted-foreground">Variabilní symbol</dt>
              <dd className="font-medium">{purchase.variableSymbol}</dd>
              <dt className="text-muted-foreground">Částka</dt>
              <dd className="font-medium">{formatKc(purchase.amountHaler)}</dd>
            </dl>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {purchase.cardUrl && (
              <Button size="sm" asChild>
                <a href={purchase.cardUrl}>Zaplatit kartou</a>
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              disabled={working || retryInSeconds > 0}
              onClick={() => void check()}
            >
              Ověřit platbu
              {retryInSeconds > 0 && ` (${retryInSeconds} s)`}
            </Button>
          </div>
          {notArrived && (
            <p className="text-muted-foreground mt-2 text-sm">
              Platba zatím nedorazila.
            </p>
          )}
        </>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" disabled={working} onClick={() => void pay()}>
            Zaplatit
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-amber-800">
          {error}
        </p>
      )}
    </section>
  );
}
