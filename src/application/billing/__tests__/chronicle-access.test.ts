import { describe, it, expect, vi } from "vitest";
import type { ChroniclePurchase } from "@/domain/entities";
import { NotFoundError } from "@/domain/errors";
import {
  CHRONICLE_PRICE_HALER,
  EXTRA_ALLOWANCE_HALER,
  EXTRA_PART_PRICE_HALER,
  FREE_ALLOWANCE_HALER,
  PAID_ALLOWANCE_HALER,
} from "@/lib/pricing";
import {
  canChat,
  canWrite,
  chronicleAccess,
  paymentRequired,
  type AccessState,
} from "../chronicle-access";
import { billingIn, purchase } from "./fake-billing";

const CAP = FREE_ALLOWANCE_HALER + PAID_ALLOWANCE_HALER;

function deps(
  init: {
    enabled?: boolean;
    grandfathered?: boolean;
    purchases?: ChroniclePurchase[];
    spentHaler?: number;
    found?: boolean;
  } = {},
) {
  return {
    paymentGateway: { enabled: init.enabled ?? true },
    chronicleEntryRepository: {
      findById: vi.fn(async (id: string) =>
        init.found === false
          ? null
          : { id, grandfathered: init.grandfathered ?? false },
      ),
    },
    chroniclePurchaseRepository: {
      listByChronicle: vi.fn(async () => init.purchases ?? []),
    },
    aiUsageRepository: { spentHaler: vi.fn(async () => init.spentHaler ?? 0) },
  };
}

const access = (d: ReturnType<typeof deps>, nodeEnv = "production") =>
  chronicleAccess(d, "e1", nodeEnv);

describe("chronicleAccess", () => {
  it("lets every chronicle write with no cap while payments are off", async () => {
    const d = deps({ enabled: false, spentHaler: 10 * CAP });
    expect(await access(d)).toEqual({
      state: "paid",
      paid: true,
      allowanceHaler: null,
      spentHaler: 0,
      priceHaler: null,
    });
    // Nothing is looked up: tests and local work need no billing data.
    expect(d.chronicleEntryRepository.findById).not.toHaveBeenCalled();
    expect(d.aiUsageRepository.spentHaler).not.toHaveBeenCalled();
    expect(
      d.chroniclePurchaseRepository.listByChronicle,
    ).not.toHaveBeenCalled();
  });

  it("lets a chronicle from before payments write with no cap", async () => {
    const d = deps({ grandfathered: true, spentHaler: 10 * CAP });
    expect(await access(d)).toMatchObject({
      state: "paid",
      paid: true,
      allowanceHaler: null,
      priceHaler: null,
    });
  });

  it("is free until the free allowance is spent", async () => {
    const d = deps({ spentHaler: FREE_ALLOWANCE_HALER - 1 });
    expect(await access(d)).toEqual({
      state: "free",
      paid: false,
      allowanceHaler: FREE_ALLOWANCE_HALER,
      spentHaler: FREE_ALLOWANCE_HALER - 1,
      priceHaler: CHRONICLE_PRICE_HALER,
    });
    expect(d.aiUsageRepository.spentHaler).toHaveBeenCalledWith("e1");
    expect(d.chroniclePurchaseRepository.listByChronicle).toHaveBeenCalledWith(
      "e1",
    );
  });

  it("needs a payment once exactly the free allowance is spent", async () => {
    expect(await access(deps({ spentHaler: FREE_ALLOWANCE_HALER }))).toEqual({
      state: "needs-payment",
      paid: false,
      allowanceHaler: FREE_ALLOWANCE_HALER,
      spentHaler: FREE_ALLOWANCE_HALER,
      priceHaler: CHRONICLE_PRICE_HALER,
    });
    expect(
      (await access(deps({ spentHaler: FREE_ALLOWANCE_HALER + 500 }))).state,
    ).toBe("needs-payment");
  });

  it("is paid below the free and paid allowances together", async () => {
    const d = deps({ purchases: [purchase()], spentHaler: CAP - 1 });
    expect(await access(d)).toEqual({
      state: "paid",
      paid: true,
      allowanceHaler: CAP,
      spentHaler: CAP - 1,
      priceHaler: null,
    });
  });

  it("is exhausted once exactly the paid cap is spent", async () => {
    const d = deps({ purchases: [purchase()], spentHaler: CAP });
    expect(await access(d)).toEqual({
      state: "exhausted",
      paid: true,
      allowanceHaler: CAP,
      spentHaler: CAP,
      priceHaler: EXTRA_PART_PRICE_HALER,
    });
  });

  it("says what was really spent past the cap, so a purchase can cover it", async () => {
    expect(
      await access(deps({ spentHaler: FREE_ALLOWANCE_HALER + 900 })),
    ).toMatchObject({
      state: "needs-payment",
      allowanceHaler: FREE_ALLOWANCE_HALER,
      spentHaler: FREE_ALLOWANCE_HALER + 900,
    });
    expect(
      await access(deps({ purchases: [purchase()], spentHaler: CAP + 2500 })),
    ).toMatchObject({
      state: "exhausted",
      allowanceHaler: CAP,
      spentHaler: CAP + 2500,
    });
  });

  it("adds up the allowances of every paid purchase", async () => {
    const purchases = [
      purchase(),
      purchase({ id: "p2", allowanceHaler: EXTRA_ALLOWANCE_HALER }),
    ];
    const below = await access(deps({ purchases, spentHaler: CAP }));
    expect(below).toMatchObject({
      state: "paid",
      allowanceHaler: CAP + EXTRA_ALLOWANCE_HALER,
    });
    const at = await access(
      deps({ purchases, spentHaler: CAP + EXTRA_ALLOWANCE_HALER }),
    );
    expect(at.state).toBe("exhausted");
  });

  it("does not count a refunded purchase", async () => {
    const refunded = [
      purchase({ status: "refunded", refundedAmountHaler: 19900 }),
    ];
    expect((await access(deps({ purchases: refunded }))).state).toBe("free");
    expect(
      (await access(deps({ purchases: refunded, spentHaler: CAP - 1 }))).state,
    ).toBe("needs-payment");
  });

  it("does not count a purchase that was never paid", async () => {
    for (const status of ["pending", "expired", "cancelled"] as const) {
      const d = deps({
        purchases: [purchase({ status, paidAmountHaler: null, paidAt: null })],
        spentHaler: FREE_ALLOWANCE_HALER,
      });
      expect((await access(d)).state).toBe("needs-payment");
    }
  });

  it("counts a test payment only outside production", async () => {
    const d = () =>
      deps({ purchases: [purchase({ test: true })], spentHaler: 2000 });
    expect((await access(d(), "production")).state).toBe("needs-payment");
    expect((await access(d(), "development")).state).toBe("paid");
    expect((await access(d(), "test")).state).toBe("paid");
  });

  it("counts a real payment in production beside a test one", async () => {
    const d = deps({
      purchases: [purchase({ id: "p0", test: true }), purchase()],
      spentHaler: CAP - 1,
    });
    expect(await access(d, "production")).toMatchObject({
      state: "paid",
      allowanceHaler: CAP,
    });
  });

  it("does not know a chronicle that does not exist", async () => {
    await expect(access(deps({ found: false }))).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it("reads the environment it runs in by default", async () => {
    // Vitest runs with NODE_ENV "test": a test payment counts.
    const d = deps({ purchases: [purchase({ test: true })], spentHaler: 2000 });
    expect((await chronicleAccess(d, "e1")).state).toBe("paid");
  });
});

describe("what a chronicle may do", () => {
  const states: AccessState[] = ["free", "needs-payment", "paid", "exhausted"];
  const of = (state: AccessState) =>
    chronicleAccess(
      {
        ...billingIn(state),
        chronicleEntryRepository: {
          findById: async () => ({ grandfathered: false }),
        },
      },
      "e1",
      "production",
    );

  it("produces every state from the shared fakes", async () => {
    for (const state of states) expect((await of(state)).state).toBe(state);
  });

  it("writes only when paid", async () => {
    const allowed = [];
    for (const state of states)
      if (canWrite(await of(state))) allowed.push(state);
    expect(allowed).toEqual(["paid"]);
  });

  it("talks while free or paid", async () => {
    const allowed = [];
    for (const state of states)
      if (canChat(await of(state))) allowed.push(state);
    expect(allowed).toEqual(["free", "paid"]);
  });

  it("asks for the chronicle's price, or for another part once it is spent", async () => {
    const due = [];
    for (const state of states) {
      const a = await of(state);
      if (!canWrite(a)) due.push(paymentRequired(a));
    }
    expect(due).toEqual([
      {
        paymentRequired: true,
        reason: "unpaid",
        priceHaler: CHRONICLE_PRICE_HALER,
      },
      {
        paymentRequired: true,
        reason: "unpaid",
        priceHaler: CHRONICLE_PRICE_HALER,
      },
      {
        paymentRequired: true,
        reason: "exhausted",
        priceHaler: EXTRA_PART_PRICE_HALER,
      },
    ]);
  });
});
