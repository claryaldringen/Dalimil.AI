import type {
  ChroniclePurchase,
  NewChroniclePurchase,
} from "@/domain/entities";
import { DomainError, NotFoundError } from "@/domain/errors";
import type {
  AiUsageRepository,
  ChronicleEntryRepository,
  ChroniclePurchaseRepository,
  MunicipalityMemberRepository,
  MunicipalityRepository,
} from "@/domain/repositories";
import type { PaymentGateway, RemotePayment } from "@/domain/services";
import { plainMunicipalityName } from "@/lib/municipality-name";
import { EXTRA_ALLOWANCE_HALER, PAID_ALLOWANCE_HALER } from "@/lib/pricing";
import { requireChronicleAccess } from "@/application/access/require-member";
import {
  chronicleAccess,
  purchaseCounts,
  type AccessState,
  type ChronicleAccess,
} from "./chronicle-access";
import { syncPurchase } from "./sync-purchase";

/** How long a payment request waits for the money. */
const PAYMENT_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

/** A purchase as the payment card shows it; money in haléře. */
export interface PurchaseView {
  status: ChroniclePurchase["status"];
  amountHaler: number;
  variableSymbol: string;
  /** How to pay; only while the purchase waits and Účtárna answered. */
  account: string | null;
  iban: string | null;
  /**
   * The QR image while the purchase waits: this app's address of this
   * purchase (`purchaseQrPath`), which asks Účtárna with the key – the
   * browser never talks to Účtárna.
   */
  qrUrl: string | null;
  cardUrl: string | null;
  /** After a check: how long until the bank may be asked again. */
  retryAfterSeconds: number | null;
  access: AccessState;
  /**
   * The money arrived and the chat has not gone on after it yet: true in
   * every answer until the chat takes a `payment-received` trigger
   * (`markPaymentContinued`), so a page reloaded or closed before sending
   * it goes on when the chronicle is opened again.
   */
  continue: boolean;
}

/**
 * Where the page loads the QR of a chronicle's pending purchase. Each
 * purchase has its own address (its variable symbol), so the browser never
 * shows an earlier purchase's cached QR for a later one.
 */
export function purchaseQrPath(
  chronicleEntryId: string,
  variableSymbol: string,
): string {
  return `/api/chronicle/entries/${encodeURIComponent(chronicleEntryId)}/purchase/qr?vs=${encodeURIComponent(variableSymbol)}`;
}

export interface PurchaseDeps {
  paymentGateway: Pick<
    PaymentGateway,
    "enabled" | "create" | "get" | "check" | "qr"
  >;
  chronicleEntryRepository: Pick<ChronicleEntryRepository, "findById">;
  municipalityMemberRepository: Pick<MunicipalityMemberRepository, "isMember">;
  municipalityRepository: Pick<MunicipalityRepository, "findById">;
  chroniclePurchaseRepository: Pick<
    ChroniclePurchaseRepository,
    "create" | "findPending" | "findByReference" | "listByChronicle" | "apply"
  >;
  aiUsageRepository: Pick<AiUsageRepository, "spentHaler">;
}

interface ChronicleOfUser {
  chronicleEntryId: string;
  userId: string;
}

export class ChronicleAlreadyPaidError extends DomainError {
  constructor(chronicleEntryId: string) {
    super(`Chronicle ${chronicleEntryId} is paid`, "CHRONICLE_PAID");
    this.name = "ChronicleAlreadyPaidError";
  }
}

function viewOf(
  purchase: ChroniclePurchase,
  remote: RemotePayment | null,
  access: ChronicleAccess,
): PurchaseView {
  const pending = purchase.status === "pending";
  const paying = pending ? remote : null;
  return {
    status: purchase.status,
    amountHaler: purchase.amountHaler,
    variableSymbol: purchase.variableSymbol,
    account: paying?.account ?? null,
    iban: paying?.iban ?? null,
    qrUrl: pending
      ? purchaseQrPath(purchase.chronicleEntryId, purchase.variableSymbol)
      : null,
    cardUrl: paying?.cardUrl ?? null,
    retryAfterSeconds: remote?.retryAfterSeconds ?? null,
    access: access.state,
    // Reading does not spend it: only the chat taking the trigger does.
    continue: purchase.continuedAt === null && purchaseCounts(purchase),
  };
}

/** Stores what Účtárna says and shows the purchase in the chronicle's new state. */
async function settle(
  deps: PurchaseDeps,
  purchase: ChroniclePurchase,
  remote: RemotePayment,
): Promise<PurchaseView> {
  const synced = await syncPurchase(deps, purchase, remote);
  const access = await chronicleAccess(deps, synced.chronicleEntryId);
  return viewOf(synced, remote, access);
}

async function latestPurchase(
  deps: PurchaseDeps,
  chronicleEntryId: string,
): Promise<ChroniclePurchase | null> {
  const purchases =
    await deps.chroniclePurchaseRepository.listByChronicle(chronicleEntryId);
  return purchases.at(-1) ?? null;
}

/**
 * Stores a new purchase. Two requests for the same chronicle at once both
 * get here with the same reference (Účtárna gives both the same payment
 * request); the reference is unique, so the second insert fails and the
 * purchase stored by the first is the one.
 */
async function storePurchase(
  deps: PurchaseDeps,
  row: NewChroniclePurchase,
): Promise<ChroniclePurchase> {
  try {
    return await deps.chroniclePurchaseRepository.create(row);
  } catch (error) {
    const stored = await deps.chroniclePurchaseRepository.findByReference(
      row.reference,
    );
    if (stored) return stored;
    throw error;
  }
}

/**
 * The payment for a chronicle: the pending one when there is one (with
 * Účtárna's current payment data), otherwise a new payment request – the
 * chronicle's price, or the price of another part once a paid part is
 * spent. A paid chronicle has nothing to buy.
 */
export async function purchaseChronicle(
  deps: PurchaseDeps,
  input: ChronicleOfUser & { origin: string },
): Promise<PurchaseView> {
  const entry = await requireChronicleAccess(
    deps,
    input.userId,
    input.chronicleEntryId,
  );
  const access = await chronicleAccess(deps, entry.id);
  if (access.state === "paid") throw new ChronicleAlreadyPaidError(entry.id);

  // The pending purchase and the number of the next one come from one read:
  // a purchase stored by another request in between would otherwise be
  // missed as pending yet counted, and a second payment request made.
  const purchases = await deps.chroniclePurchaseRepository.listByChronicle(
    entry.id,
  );
  const pending = purchases.find((p) => p.status === "pending");
  if (pending) {
    const remote = await deps.paymentGateway.get(pending.paymentRequestId);
    if (!remote) {
      throw new Error(
        `Účtárna does not know payment request ${pending.paymentRequestId}.`,
      );
    }
    return settle(deps, pending, remote);
  }

  const municipality = await deps.municipalityRepository.findById(
    entry.municipalityId,
  );
  if (!municipality) {
    throw new NotFoundError("Municipality", entry.municipalityId);
  }
  // The price the gate asks, so the card and the payment never differ. It
  // is the extra part's price exactly when a counted purchase exists – the
  // chronicle is `exhausted` – and then the allowance is the extra part's too.
  const amountHaler = access.priceHaler;
  // Work that started always finishes, so a chronicle often ends past its
  // cap. The purchase covers that overshoot as well, so the user gets the
  // whole part they pay for. The allowance is fixed here: what work still
  // finishing spends after the purchase is made comes out of the part.
  const overshootHaler = Math.max(0, access.spentHaler - access.allowanceHaler);
  const allowanceHaler =
    (access.state === "exhausted"
      ? EXTRA_ALLOWANCE_HALER
      : PAID_ALLOWANCE_HALER) + overshootHaler;
  const reference = `chronicle-${entry.id}-${purchases.length + 1}`;
  const remote = await deps.paymentGateway.create({
    reference,
    amountHaler,
    description: `Kronika obce ${plainMunicipalityName(municipality.name)} za rok ${entry.year}`,
    expiresAt: new Date(Date.now() + PAYMENT_DAYS * DAY_MS),
    returnUrl: `${input.origin}/chronicle/${entry.id}`,
    metadata: { chronicleEntryId: entry.id, userId: input.userId },
  });
  const purchase = await storePurchase(deps, {
    chronicleEntryId: entry.id,
    userId: input.userId,
    reference,
    paymentRequestId: remote.id,
    variableSymbol: remote.variableSymbol,
    amountHaler,
    paidAmountHaler: null,
    refundedAmountHaler: 0,
    allowanceHaler,
    status: "pending",
    test: false,
  });
  return settle(deps, purchase, remote);
}

/**
 * The purchase in step with what Účtárna says about it now, and that
 * answer. When Účtárna does not answer, the stored purchase is answer
 * enough: nothing fails.
 */
async function askUctarna(
  deps: PurchaseDeps,
  purchase: ChroniclePurchase,
): Promise<{ purchase: ChroniclePurchase; remote: RemotePayment | null }> {
  try {
    const remote = await deps.paymentGateway.get(purchase.paymentRequestId);
    if (remote) {
      return { purchase: await syncPurchase(deps, purchase, remote), remote };
    }
    console.warn(
      `[purchase] Účtárna does not know payment request ${purchase.paymentRequestId}`,
    );
  } catch (error) {
    console.error("[purchase] could not ask Účtárna about a payment", error);
  }
  return { purchase, remote: null };
}

/**
 * What the page asks on load and polls: the chronicle's state, the price
 * due, and its purchase – the pending one, kept in step with Účtárna, or
 * else the latest. Účtárna takes money that arrives after a request
 * expired, so an unpaid chronicle whose latest purchase expired asks about
 * it once more on every call: a late payment it missed the webhook of
 * turns the purchase paid.
 */
export async function purchaseStatus(
  deps: PurchaseDeps,
  input: ChronicleOfUser,
): Promise<{
  access: AccessState;
  priceHaler: number | null;
  purchase: PurchaseView | null;
}> {
  const entry = await requireChronicleAccess(
    deps,
    input.userId,
    input.chronicleEntryId,
  );
  const pending = await deps.chroniclePurchaseRepository.findPending(entry.id);
  if (pending) {
    const { purchase, remote } = await askUctarna(deps, pending);
    const access = await chronicleAccess(deps, entry.id);
    return {
      access: access.state,
      priceHaler: access.priceHaler,
      purchase: viewOf(purchase, remote, access),
    };
  }

  let purchase = await latestPurchase(deps, entry.id);
  let access = await chronicleAccess(deps, entry.id);
  if (purchase?.status === "expired" && access.state !== "paid") {
    const latest = (await askUctarna(deps, purchase)).purchase;
    if (latest.status !== purchase.status) {
      access = await chronicleAccess(deps, entry.id);
    }
    purchase = latest;
  }
  return {
    access: access.state,
    priceHaler: access.priceHaler,
    purchase: purchase && viewOf(purchase, null, access),
  };
}

/**
 * "Ověřit platbu": Účtárna reads the bank now. Without a pending purchase
 * there is nothing to check and the latest purchase is shown as it is;
 * null when the chronicle has none.
 */
export async function checkPurchase(
  deps: PurchaseDeps,
  input: ChronicleOfUser,
): Promise<PurchaseView | null> {
  const entry = await requireChronicleAccess(
    deps,
    input.userId,
    input.chronicleEntryId,
  );
  const pending = await deps.chroniclePurchaseRepository.findPending(entry.id);
  if (pending) {
    const remote = await deps.paymentGateway.check(pending.paymentRequestId);
    return settle(deps, pending, remote);
  }
  const latest = await latestPurchase(deps, entry.id);
  if (!latest) return null;
  return viewOf(latest, null, await chronicleAccess(deps, entry.id));
}

/**
 * The QR image of the chronicle's pending purchase, fetched from Účtárna by
 * the purchase's stored payment request. Null when nothing is being paid,
 * when `variableSymbol` (from the QR's address) names another purchase than
 * the pending one, or when Účtárna has no QR for it.
 */
export async function purchaseQr(
  deps: PurchaseDeps,
  input: ChronicleOfUser & { variableSymbol: string | null },
): Promise<{ body: ArrayBuffer; contentType: string } | null> {
  const entry = await requireChronicleAccess(
    deps,
    input.userId,
    input.chronicleEntryId,
  );
  const pending = await deps.chroniclePurchaseRepository.findPending(entry.id);
  if (!pending || pending.variableSymbol !== input.variableSymbol) return null;
  return deps.paymentGateway.qr(pending.paymentRequestId);
}

/**
 * The chat took a `payment-received` trigger: it goes on after the
 * chronicle's payments, so their views stop saying `continue`. Marks every
 * purchase that counts and was not gone on after yet; how many it marked
 * (none is fine – the turn simply runs).
 */
export async function markPaymentContinued(
  deps: {
    chroniclePurchaseRepository: Pick<
      ChroniclePurchaseRepository,
      "listByChronicle" | "markContinued"
    >;
  },
  chronicleEntryId: string,
): Promise<number> {
  const purchases =
    await deps.chroniclePurchaseRepository.listByChronicle(chronicleEntryId);
  let marked = 0;
  for (const purchase of purchases) {
    if (purchase.continuedAt !== null || !purchaseCounts(purchase)) continue;
    if (await deps.chroniclePurchaseRepository.markContinued(purchase.id)) {
      marked += 1;
    }
  }
  return marked;
}
