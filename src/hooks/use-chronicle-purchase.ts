"use client";

import { useCallback, useEffect, useRef, useState } from "react";
// Types only: nothing of the server's code goes into the page.
import type { AccessState } from "@/application/billing/chronicle-access";
import type { PurchaseView } from "@/application/billing/purchase-chronicle";
import type { PaymentReason, PaymentRequired } from "@/lib/chronicle-chat";

/** How often a card showing how to pay asks whether the money has arrived. */
export const PURCHASE_POLL_MS = 10_000;

/** Shown when paying could not be prepared or checked and the server said nothing better. */
const PURCHASE_FAILED =
  "Platbu se teď nepodařilo připravit ani ověřit. Zkuste to prosím za chvíli.";

/**
 * Orders what the chat asked for against what the server said: every
 * request to the purchase routes and every payment the chat asks for takes
 * the next number, and the later one counts.
 */
let lastStamp = 0;
const nextStamp = () => ++lastStamp;

/** A payment the chat asked for: a message refused (402) or writing that waited. */
export interface PaymentRequest {
  reason: PaymentReason;
  priceHaler: number;
  stamp: number;
}

type Payment = Pick<PaymentRequired, "reason" | "priceHaler">;

/** A payment the chat asks for now: it counts over what the server said before. */
export function paymentRequest(payment: Payment): PaymentRequest {
  return {
    reason: payment.reason,
    priceHaler: payment.priceHaler,
    stamp: nextStamp(),
  };
}

/**
 * A payment the stored conversation ended on: what the server says counts
 * over it (the chronicle may be paid since).
 */
export function pastPaymentRequest(payment: Payment): PaymentRequest {
  return { reason: payment.reason, priceHaler: payment.priceHaler, stamp: 0 };
}

/** What the card asks to be paid. */
export interface PaymentDue {
  reason: PaymentReason;
  priceHaler: number;
}

/** The chronicle as the purchase routes told it; `stamp` of the request that asked. */
interface PurchaseStatus {
  access: AccessState;
  /** The price due; null when nothing is due. */
  priceHaler: number | null;
  purchase: PurchaseView | null;
  stamp: number;
}

/** What a purchase route answered; a purchase's own answer leaves out the price due. */
type Answer = Omit<PurchaseStatus, "stamp" | "priceHaler"> & {
  priceHaler?: number | null;
};

/**
 * Chronicles whose purchase routes answered 404: payments are off (or the
 * chronicle is gone). They are not asked again while the page lives.
 */
const withoutPayments = new Set<string>();

const ACCESS_STATES: readonly unknown[] = [
  "free",
  "needs-payment",
  "paid",
  "exhausted",
] satisfies AccessState[];

function isAccess(value: unknown): value is AccessState {
  return ACCESS_STATES.includes(value);
}

function isPurchaseView(value: unknown): value is PurchaseView {
  const v = value as Partial<PurchaseView> | null;
  return (
    typeof v === "object" &&
    v !== null &&
    typeof v.status === "string" &&
    typeof v.amountHaler === "number" &&
    typeof v.variableSymbol === "string" &&
    isAccess(v.access) &&
    typeof v.continue === "boolean"
  );
}

/** The body of `GET …/purchase`, or null when it is not one. */
function statusOf(body: unknown): Answer | null {
  const b = body as {
    access?: unknown;
    priceHaler?: unknown;
    purchase?: unknown;
  } | null;
  if (!b || !isAccess(b.access)) return null;
  if (b.purchase !== null && !isPurchaseView(b.purchase)) return null;
  return {
    access: b.access,
    priceHaler: typeof b.priceHaler === "number" ? b.priceHaler : null,
    purchase: b.purchase,
  };
}

function errorOf(body: unknown): string {
  const error = (body as { error?: unknown } | null)?.error;
  return typeof error === "string" && error.trim() ? error : PURCHASE_FAILED;
}

function pendingOf(status: PurchaseStatus | null): PurchaseView | null {
  return status?.purchase?.status === "pending" ? status.purchase : null;
}

/**
 * `next`, with the payment data of `previous` when it is the same pending
 * purchase and came without any: the payment service did not answer this
 * time, and the account and card payment are still the same. (The QR is
 * this app's address, there either way.)
 */
function withPaymentData(
  next: PurchaseView | null,
  previous: PurchaseView | null,
): PurchaseView | null {
  if (
    next?.status !== "pending" ||
    previous?.status !== "pending" ||
    previous.variableSymbol !== next.variableSymbol ||
    next.account ||
    next.iban ||
    next.cardUrl
  ) {
    return next;
  }
  const { account, iban, cardUrl } = previous;
  return { ...next, account, iban, cardUrl };
}

/**
 * What the card asks to be paid, if anything: a payment the chat asked for
 * after the server last answered; otherwise the chronicle's state – nothing
 * once it is paid, the price due when nothing runs without paying, and
 * while the free part lasts the payment writing waited for or the one the
 * user began.
 */
function dueOf(
  status: PurchaseStatus | null,
  request: PaymentRequest | null,
): PaymentDue | null {
  const asked = request && {
    reason: request.reason,
    priceHaler: request.priceHaler,
  };
  if (asked && (!status || request.stamp > status.stamp)) return asked;
  if (!status || status.access === "paid") return null;
  const pending = pendingOf(status);
  if (status.access !== "free") {
    const priceHaler = status.priceHaler ?? pending?.amountHaler;
    if (priceHaler === undefined) return asked;
    return {
      reason: status.access === "exhausted" ? "exhausted" : "unpaid",
      priceHaler,
    };
  }
  if (asked) return asked;
  return pending ? { reason: "unpaid", priceHaler: pending.amountHaler } : null;
}

export interface ChroniclePurchase {
  /** What the card asks to be paid; null: no card. */
  due: PaymentDue | null;
  /** The purchase being paid, with how to pay it; null before "Zaplatit". */
  purchase: PurchaseView | null;
  /** Paying is being prepared or checked. */
  working: boolean;
  error: string | null;
  /** Until the bank may be asked again ("Ověřit platbu"). */
  retryInSeconds: number;
  /** The last check found no money yet. */
  notArrived: boolean;
  pay: () => Promise<void>;
  check: () => Promise<void>;
}

/**
 * Paying for a chronicle. Asks the chronicle's state on load, and again
 * when the chat asks for a payment (`request`); while a payment is due and
 * being paid it asks every `PURCHASE_POLL_MS` – not while the tab is hidden.
 * When an answer says the money arrived and the chat should go on
 * (`continue`), `onContinue` gets that purchase – once per purchase in this
 * page, whichever answer brings it, also the first one on load (the money
 * may have come while the page was closed). The server says it until the
 * chat takes the trigger, so a page reloaded before sending it goes on.
 */
export function useChroniclePurchase(
  chronicleId: string,
  {
    request,
    onContinue,
  }: {
    request: PaymentRequest | null;
    onContinue: (purchase: PurchaseView) => void;
  },
): ChroniclePurchase {
  const url = `/api/chronicle/entries/${chronicleId}/purchase`;
  const [off, setOff] = useState(() => withoutPayments.has(chronicleId));
  const [status, setStatus] = useState<PurchaseStatus | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryInSeconds, setRetryInSeconds] = useState(0);
  const [checkedPending, setCheckedPending] = useState(false);
  /** Purchases (by variable symbol) the chat was told to go on after. */
  const continued = useRef(new Set<string>());
  /** The stamp of the latest `GET`. */
  const lastAsked = useRef(0);
  const continueRef = useRef(onContinue);
  useEffect(() => {
    continueRef.current = onContinue;
  });

  const turnOff = useCallback(() => {
    withoutPayments.add(chronicleId);
    setOff(true);
  }, [chronicleId]);

  // An answer is shown unless a later one is shown already, but a `continue`
  // is acted on whichever answer brings it first; later ones repeat it.
  const show = useCallback((answer: Answer, stamp: number) => {
    const purchase = answer.purchase;
    if (purchase?.continue && !continued.current.has(purchase.variableSymbol)) {
      continued.current.add(purchase.variableSymbol);
      continueRef.current(purchase);
    }
    setStatus((previous) => {
      if (previous && previous.stamp > stamp) return previous;
      const priceHaler =
        answer.priceHaler !== undefined
          ? answer.priceHaler
          : answer.access === "paid"
            ? null
            : (previous?.priceHaler ?? purchase?.amountHaler ?? null);
      return {
        access: answer.access,
        priceHaler,
        purchase: withPaymentData(purchase, previous?.purchase ?? null),
        stamp,
      };
    });
  }, []);

  const refresh = useCallback(async () => {
    if (withoutPayments.has(chronicleId)) return;
    const stamp = nextStamp();
    lastAsked.current = stamp;
    const res = await fetch(url).catch(() => null);
    if (!res) return;
    if (res.status === 404) {
      turnOff();
      return;
    }
    if (!res.ok) return;
    const answer = statusOf(await res.json().catch(() => null));
    if (answer) show(answer, stamp);
  }, [chronicleId, url, show, turnOff]);

  const pay = useCallback(async () => {
    setWorking(true);
    setError(null);
    setCheckedPending(false);
    const stamp = nextStamp();
    try {
      const res = await fetch(url, { method: "POST" });
      if (res.status === 404) {
        turnOff();
        return;
      }
      // Paid meanwhile (another member, another tab): the state tells.
      if (res.status === 409) {
        await refresh();
        return;
      }
      const body: unknown = await res.json().catch(() => null);
      if (!res.ok || !isPurchaseView(body)) {
        setError(errorOf(body));
        return;
      }
      show({ access: body.access, purchase: body }, stamp);
    } catch {
      setError(PURCHASE_FAILED);
    } finally {
      setWorking(false);
    }
  }, [url, refresh, show, turnOff]);

  const check = useCallback(async () => {
    setWorking(true);
    setError(null);
    const stamp = nextStamp();
    try {
      const res = await fetch(`${url}/check`, { method: "POST" });
      // Nothing to check (or payments off): the state tells.
      if (res.status === 404) {
        await refresh();
        return;
      }
      const body: unknown = await res.json().catch(() => null);
      if (!res.ok || !isPurchaseView(body)) {
        setError(errorOf(body));
        return;
      }
      show({ access: body.access, purchase: body }, stamp);
      setRetryInSeconds(Math.max(0, Math.ceil(body.retryAfterSeconds ?? 0)));
      setCheckedPending(body.status === "pending");
    } catch {
      setError(PURCHASE_FAILED);
    } finally {
      setWorking(false);
    }
  }, [url, refresh, show]);

  // On load: the chronicle's state, and a payment that arrived meanwhile.
  useEffect(() => {
    if (!withoutPayments.has(chronicleId)) void refresh();
  }, [chronicleId, refresh]);

  // The chat asked for a payment after the last answer: ask what is due.
  useEffect(() => {
    if (request && request.stamp > lastAsked.current) void refresh();
  }, [request, refresh]);

  const countingDown = retryInSeconds > 0;
  useEffect(() => {
    if (!countingDown) return;
    const timer = setInterval(
      () => setRetryInSeconds((s) => Math.max(0, s - 1)),
      1000,
    );
    return () => clearInterval(timer);
  }, [countingDown]);

  const due = off ? null : dueOf(status, request);
  const purchase = due ? pendingOf(status) : null;
  const polling = purchase !== null;

  // Being paid: ask now and then whether the money arrived – not while the
  // tab is hidden, and at once when it shows again.
  useEffect(() => {
    if (!polling) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const start = () => {
      timer ??= setInterval(() => void refresh(), PURCHASE_POLL_MS);
    };
    const stop = () => {
      clearInterval(timer);
      timer = undefined;
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        stop();
        return;
      }
      void refresh();
      start();
    };
    if (document.visibilityState !== "hidden") start();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [polling, refresh]);

  return {
    due,
    purchase,
    working,
    error,
    retryInSeconds,
    notArrived: checkedPending && purchase !== null,
    pay,
    check,
  };
}
