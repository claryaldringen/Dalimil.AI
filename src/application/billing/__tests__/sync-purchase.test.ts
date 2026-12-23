import { describe, it, expect, vi, afterEach } from "vitest";
import type { RemotePayment } from "@/domain/services";
import { FREE_ALLOWANCE_HALER, PAID_ALLOWANCE_HALER } from "@/lib/pricing";
import { chronicleAccess } from "../chronicle-access";
import { learnOfPayment, syncPurchase } from "../sync-purchase";
import { memoryPurchases, purchase, purchaseWorld } from "./fake-billing";

/** A purchase waiting for its money, as stored right after it was created. */
const waiting = () =>
  purchase({
    status: "pending",
    paidAmountHaler: null,
    paidAt: null,
  });

/** What Účtárna says about the purchase's payment request "pr1". */
function remote(change: Partial<RemotePayment> = {}): RemotePayment {
  return {
    id: "pr1",
    reference: "chronicle-e1-1",
    status: "pending",
    amountHaler: 19900,
    paidAmountHaler: null,
    refundedAmountHaler: 0,
    variableSymbol: "1000001",
    test: false,
    account: "2000000000/2010",
    iban: "CZ6520100000002000000000",
    spayd: null,
    qrUrl: null,
    cardUrl: null,
    pageUrl: null,
    ...change,
  };
}

const paid = (change: Partial<RemotePayment> = {}) =>
  remote({ status: "paid", paidAmountHaler: 19900, ...change });

function store(initial = waiting()) {
  const repo = memoryPurchases([initial]);
  return { repo, deps: { chroniclePurchaseRepository: repo } };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("syncPurchase", () => {
  it("marks a paid purchase paid, once", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-23T10:00:00Z") });
    const { repo, deps } = store();

    const first = await syncPurchase(deps, waiting(), paid());
    expect(first).toMatchObject({
      status: "paid",
      paidAmountHaler: 19900,
      refundedAmountHaler: 0,
      test: false,
      paidAt: new Date("2026-12-23T10:00:00Z"),
    });

    // Účtárna says the same again later (a webhook, then the page asking).
    vi.setSystemTime(new Date("2026-12-23T11:00:00Z"));
    const second = await syncPurchase(deps, first, paid());
    expect(second).toEqual(first);
    expect(repo.apply).toHaveBeenCalledTimes(1);
    expect(repo.rows[0].paidAt).toEqual(new Date("2026-12-23T10:00:00Z"));
  });

  it("stores the price as paid when Účtárna does not say how much arrived", async () => {
    const { deps } = store();
    const synced = await syncPurchase(
      deps,
      waiting(),
      paid({ paidAmountHaler: null }),
    );
    expect(synced).toMatchObject({ status: "paid", paidAmountHaler: 19900 });
  });

  it("stores a different amount matched by hand, and the purchase still counts in full", async () => {
    const { deps } = store();
    const synced = await syncPurchase(
      deps,
      waiting(),
      paid({ paidAmountHaler: 15000 }),
    );
    expect(synced).toMatchObject({
      status: "paid",
      paidAmountHaler: 15000,
      allowanceHaler: PAID_ALLOWANCE_HALER,
    });
  });

  it("marks a test payment", async () => {
    const { deps } = store();
    const synced = await syncPurchase(deps, waiting(), paid({ test: true }));
    expect(synced).toMatchObject({ status: "paid", test: true });
  });

  it("does nothing while the payment request waits", async () => {
    const { repo, deps } = store();
    const stored = waiting();
    const synced = await syncPurchase(deps, stored, remote());
    expect(synced).toEqual(stored);
    expect(repo.apply).not.toHaveBeenCalled();
  });

  it("takes over an expired or cancelled payment request", async () => {
    const expired = await syncPurchase(
      store().deps,
      waiting(),
      remote({ status: "expired" }),
    );
    expect(expired.status).toBe("expired");
    const cancelled = await syncPurchase(
      store().deps,
      waiting(),
      remote({ status: "cancelled" }),
    );
    expect(cancelled.status).toBe("cancelled");
  });

  it("marks an expired purchase paid when the money arrives late", async () => {
    const expired = purchase({
      status: "expired",
      paidAmountHaler: null,
      paidAt: null,
    });
    const { repo, deps } = store(expired);
    const synced = await syncPurchase(deps, expired, paid());
    expect(synced).toMatchObject({ status: "paid", paidAmountHaler: 19900 });
    expect(synced.paidAt).toBeInstanceOf(Date);
    expect(repo.rows[0].status).toBe("paid");
  });

  it("never takes a paid purchase back to pending, expired or cancelled", async () => {
    for (const status of ["pending", "expired", "cancelled"] as const) {
      const { repo, deps } = store(purchase());
      const synced = await syncPurchase(deps, purchase(), remote({ status }));
      expect(synced.status).toBe("paid");
      expect(synced.paidAmountHaler).toBe(19900);
      expect(repo.apply).not.toHaveBeenCalled();
    }
  });

  it("marks a purchase refunded when the whole paid amount came back, and the chronicle needs a payment again", async () => {
    const world = purchaseWorld({
      purchases: [purchase()],
      spentHaler: FREE_ALLOWANCE_HALER,
    });
    expect((await chronicleAccess(world, "e1", "production")).state).toBe(
      "paid",
    );

    const synced = await syncPurchase(
      world,
      purchase(),
      paid({ refundedAmountHaler: 19900 }),
    );
    expect(synced).toMatchObject({
      status: "refunded",
      paidAmountHaler: 19900,
      refundedAmountHaler: 19900,
    });
    expect((await chronicleAccess(world, "e1", "production")).state).toBe(
      "needs-payment",
    );

    // A later expiry of the request does not undo the refund.
    const later = await syncPurchase(
      world,
      synced,
      remote({ status: "expired" }),
    );
    expect(later.status).toBe("refunded");
  });

  it("only stores a partial refund", async () => {
    const world = purchaseWorld({
      purchases: [purchase()],
      spentHaler: FREE_ALLOWANCE_HALER,
    });
    const synced = await syncPurchase(
      world,
      purchase(),
      paid({ refundedAmountHaler: 5000 }),
    );
    expect(synced).toMatchObject({
      status: "paid",
      refundedAmountHaler: 5000,
    });
    expect((await chronicleAccess(world, "e1", "production")).state).toBe(
      "paid",
    );
  });

  it("refuses the state of another payment request", async () => {
    const { repo, deps } = store();
    await expect(
      syncPurchase(deps, waiting(), paid({ id: "pr2" })),
    ).rejects.toThrow();
    expect(repo.apply).not.toHaveBeenCalled();
  });
});

describe("learnOfPayment", () => {
  function world() {
    const w = purchaseWorld({ purchases: [waiting()] });
    w.paymentGateway.requests.push(remote());
    return w;
  }

  it("reads the payment's state from Účtárna and stores it", async () => {
    const w = world();
    w.paymentGateway.pay("pr1");
    await expect(
      learnOfPayment(w, {
        reference: "chronicle-e1-1",
        paymentRequestId: "pr1",
      }),
    ).resolves.toBe("synced");
    expect(w.paymentGateway.get).toHaveBeenCalledWith("pr1");
    expect(w.chroniclePurchaseRepository.rows[0]).toMatchObject({
      status: "paid",
      // Only a page asking learns of the payment, so its chat continues.
      continuedAt: null,
    });
  });

  it("ignores a notice of a purchase it does not know", async () => {
    const w = world();
    await expect(
      learnOfPayment(w, {
        reference: "chronicle-e9-1",
        paymentRequestId: "pr1",
      }),
    ).resolves.toBe("unknown-purchase");
    await expect(
      learnOfPayment(w, {
        reference: "chronicle-e1-1",
        paymentRequestId: "pr9",
      }),
    ).resolves.toBe("unknown-purchase");
    expect(w.paymentGateway.get).not.toHaveBeenCalled();
  });

  it("changes nothing when Účtárna does not know the payment request", async () => {
    const w = world();
    w.paymentGateway.requests.length = 0;
    await expect(
      learnOfPayment(w, {
        reference: "chronicle-e1-1",
        paymentRequestId: "pr1",
      }),
    ).resolves.toBe("unknown-payment-request");
    expect(w.chroniclePurchaseRepository.apply).not.toHaveBeenCalled();
  });
});
