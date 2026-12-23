import type { ChronicleEntry, ChroniclePurchase } from "@/domain/entities";
import type { AiUsageRepository } from "@/domain/repositories/ai-usage-repository";
import type { PaymentGateway } from "@/domain/services/payment-gateway";
import { NotFoundError } from "@/domain/errors";
import type { PaymentRequired } from "@/lib/chronicle-chat";
import {
  CHRONICLE_PRICE_HALER,
  EXTRA_PART_PRICE_HALER,
  FREE_ALLOWANCE_HALER,
} from "@/lib/pricing";

/**
 * Whether a chronicle may be written and chatted with (design §3):
 * - `free`: not paid, the free allowance lasts – Dalimil talks, but does not write;
 * - `needs-payment`: not paid, the free allowance is spent – nothing runs;
 * - `paid`: paid (or payments do not apply to it) and within its cap;
 * - `exhausted`: paid, and its cap is spent – nothing runs until another part is paid.
 */
export type AccessState = "free" | "needs-payment" | "paid" | "exhausted";

/** A chronicle measured against its cap, with the price of the payment that is due. */
interface Capped {
  /** The free allowance plus the allowances of the purchases that count. */
  allowanceHaler: number;
  /** What the chronicle's model calls have cost so far. */
  spentHaler: number;
  priceHaler: number;
}

/**
 * The chronicle's state; `paid` says a payment covers it. `allowanceHaler`
 * null means no cap – payments are off or the chronicle predates them – and
 * then nothing is measured (`spentHaler` 0). `priceHaler` is null when no
 * payment is due. All amounts in haléře.
 */
export type ChronicleAccess =
  | {
      state: "paid";
      paid: true;
      allowanceHaler: number | null;
      spentHaler: number;
      priceHaler: null;
    }
  | ({ state: "free"; paid: false } & Capped)
  | ({ state: "needs-payment"; paid: false } & Capped)
  | ({ state: "exhausted"; paid: true } & Capped);

type PaidAccess = Extract<ChronicleAccess, { state: "paid" }>;
type FreeAccess = Extract<ChronicleAccess, { state: "free" }>;

export interface ChronicleAccessDeps {
  paymentGateway: Pick<PaymentGateway, "enabled">;
  chronicleEntryRepository: {
    findById(id: string): Promise<Pick<ChronicleEntry, "grandfathered"> | null>;
  };
  chroniclePurchaseRepository: {
    listByChronicle(
      chronicleEntryId: string,
    ): Promise<Pick<ChroniclePurchase, "status" | "test" | "allowanceHaler">[]>;
  };
  aiUsageRepository: Pick<AiUsageRepository, "spentHaler">;
}

const NO_CAP: PaidAccess = {
  state: "paid",
  paid: true,
  allowanceHaler: null,
  spentHaler: 0,
  priceHaler: null,
};

/** A paid purchase counts; a test payment only outside production. */
export function purchaseCounts(
  purchase: Pick<ChroniclePurchase, "status" | "test">,
  nodeEnv: string | undefined = process.env.NODE_ENV,
): boolean {
  return (
    purchase.status === "paid" && (!purchase.test || nodeEnv !== "production")
  );
}

/**
 * What a chronicle may do now. Asked before work starts – a chat turn, a
 * writing tool – never during it: work that has started finishes even when
 * it spends past the cap. With payments off every chronicle is paid with no
 * cap and nothing is looked up.
 */
export async function chronicleAccess(
  deps: ChronicleAccessDeps,
  chronicleEntryId: string,
  nodeEnv: string | undefined = process.env.NODE_ENV,
): Promise<ChronicleAccess> {
  if (!deps.paymentGateway.enabled) return { ...NO_CAP };
  const [entry, purchases, spentHaler] = await Promise.all([
    deps.chronicleEntryRepository.findById(chronicleEntryId),
    deps.chroniclePurchaseRepository.listByChronicle(chronicleEntryId),
    deps.aiUsageRepository.spentHaler(chronicleEntryId),
  ]);
  if (!entry) throw new NotFoundError("ChronicleEntry", chronicleEntryId);
  if (entry.grandfathered) return { ...NO_CAP };

  const paidFor = purchases.filter((p) => purchaseCounts(p, nodeEnv));
  const allowanceHaler = paidFor.reduce(
    (sum, p) => sum + p.allowanceHaler,
    FREE_ALLOWANCE_HALER,
  );
  const within = spentHaler < allowanceHaler;
  if (paidFor.length === 0) {
    const capped = {
      allowanceHaler,
      spentHaler,
      priceHaler: CHRONICLE_PRICE_HALER,
    };
    return within
      ? { state: "free", paid: false, ...capped }
      : { state: "needs-payment", paid: false, ...capped };
  }
  return within
    ? {
        state: "paid",
        paid: true,
        allowanceHaler,
        spentHaler,
        priceHaler: null,
      }
    : {
        state: "exhausted",
        paid: true,
        allowanceHaler,
        spentHaler,
        priceHaler: EXTRA_PART_PRICE_HALER,
      };
}

/** Writing needs a paid chronicle, even while the free allowance lasts. */
export function canWrite(access: ChronicleAccess): access is PaidAccess {
  return access.state === "paid";
}

/** Dalimil talks while the free allowance lasts and on a paid chronicle. */
export function canChat(
  access: ChronicleAccess,
): access is PaidAccess | FreeAccess {
  return access.state === "free" || access.state === "paid";
}

/** What a chronicle that may not write has to pay first, and why. */
export function paymentRequired(
  access: Exclude<ChronicleAccess, PaidAccess>,
): PaymentRequired {
  return {
    paymentRequired: true,
    reason: access.state === "exhausted" ? "exhausted" : "unpaid",
    priceHaler: access.priceHaler,
  };
}
