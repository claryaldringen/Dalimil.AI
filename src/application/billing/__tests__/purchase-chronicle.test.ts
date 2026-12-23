import { describe, it, expect, vi, afterEach } from "vitest";
import type { ChroniclePurchase } from "@/domain/entities";
import { DomainError, NotFoundError } from "@/domain/errors";
import type { RemotePayment } from "@/domain/services";
import {
  CHRONICLE_PRICE_HALER,
  EXTRA_ALLOWANCE_HALER,
  EXTRA_PART_PRICE_HALER,
  FREE_ALLOWANCE_HALER,
  PAID_ALLOWANCE_HALER,
} from "@/lib/pricing";
import {
  checkPurchase,
  markPaymentContinued,
  purchaseChronicle,
  purchaseStatus,
} from "../purchase-chronicle";
import { chronicleAccess } from "../chronicle-access";
import { learnOfPayment } from "../sync-purchase";
import { purchase, purchaseWorld } from "./fake-billing";

type World = ReturnType<typeof purchaseWorld>;

const buy = (world: World, userId = "u1", chronicleEntryId = "e1") =>
  purchaseChronicle(world, {
    chronicleEntryId,
    userId,
    origin: "https://dalimilai.cz",
  });
const status = (world: World, userId = "u1", chronicleEntryId = "e1") =>
  purchaseStatus(world, { chronicleEntryId, userId });
const check = (world: World, userId = "u1", chronicleEntryId = "e1") =>
  checkPurchase(world, { chronicleEntryId, userId });

/** Resolves once `count` callers wait on it: they all got this far. */
function barrier(count: number) {
  let release!: () => void;
  const all = new Promise<void>((resolve) => (release = resolve));
  let waiting = 0;
  return () => {
    waiting += 1;
    if (waiting === count) release();
    return all;
  };
}

/** Účtárna's payment request of a stored purchase, in `status`. */
function requestOf(
  stored: ChroniclePurchase,
  status: RemotePayment["status"],
): RemotePayment {
  return {
    id: stored.paymentRequestId,
    reference: stored.reference,
    status,
    amountHaler: stored.amountHaler,
    paidAmountHaler: null,
    refundedAmountHaler: 0,
    variableSymbol: stored.variableSymbol,
    test: false,
    account: null,
    iban: null,
    spayd: null,
    qrUrl: null,
    cardUrl: null,
    pageUrl: null,
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("purchaseChronicle", () => {
  it("asks Účtárna for the payment of a chronicle", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-23T10:00:00Z") });
    const world = purchaseWorld();

    const view = await buy(world);

    expect(world.paymentGateway.create).toHaveBeenCalledWith({
      reference: "chronicle-e1-1",
      amountHaler: CHRONICLE_PRICE_HALER,
      description: "Kronika obce Kaliště za rok 2024",
      expiresAt: new Date("2027-01-06T10:00:00Z"),
      returnUrl: "https://dalimilai.cz/chronicle/e1",
      metadata: { chronicleEntryId: "e1", userId: "u1" },
    });
    expect(world.chroniclePurchaseRepository.rows).toEqual([
      expect.objectContaining({
        chronicleEntryId: "e1",
        userId: "u1",
        reference: "chronicle-e1-1",
        paymentRequestId: "pr1",
        variableSymbol: "1100000001",
        amountHaler: CHRONICLE_PRICE_HALER,
        allowanceHaler: PAID_ALLOWANCE_HALER,
        status: "pending",
        test: false,
      }),
    ]);
    expect(view).toEqual({
      status: "pending",
      amountHaler: CHRONICLE_PRICE_HALER,
      variableSymbol: "1100000001",
      account: "2000000000/2010",
      iban: "CZ6520100000002000000000",
      // Through the app: the browser never talks to Účtárna.
      qrUrl: "/api/chronicle/entries/e1/purchase/qr?vs=1100000001",
      cardUrl: "https://uctarna.test/platba/pr1/karta",
      retryAfterSeconds: null,
      access: "free",
      continue: false,
    });
  });

  it("gives the pending purchase again, with Účtárna's current payment data", async () => {
    const world = purchaseWorld();
    const first = await buy(world);
    world.paymentGateway.requests[0].cardUrl = null;

    const again = await buy(world);

    expect(world.paymentGateway.create).toHaveBeenCalledTimes(1);
    expect(world.paymentGateway.get).toHaveBeenCalledWith("pr1");
    expect(world.chroniclePurchaseRepository.rows).toHaveLength(1);
    expect(again).toEqual({ ...first, cardUrl: null });
  });

  it("makes one purchase of two simultaneous requests", async () => {
    const world = purchaseWorld();
    // Účtárna answers neither request before both asked it, so both have
    // looked for a pending purchase and found none.
    const bothAsked = barrier(2);
    const create = world.paymentGateway.create.getMockImplementation()!;
    world.paymentGateway.create.mockImplementation(async (input) => {
      await bothAsked();
      return create(input);
    });

    const [a, b] = await Promise.all([buy(world), buy(world)]);

    expect(world.paymentGateway.create).toHaveBeenCalledTimes(2);
    expect(
      world.paymentGateway.create.mock.calls.map(([input]) => input.reference),
    ).toEqual(["chronicle-e1-1", "chronicle-e1-1"]);
    // Both tried to store it; the unique reference let one in.
    expect(world.chroniclePurchaseRepository.create).toHaveBeenCalledTimes(2);
    expect(world.chroniclePurchaseRepository.rows).toHaveLength(1);
    expect(a).toEqual(b);
    expect(a.variableSymbol).toBe("1100000001");
  });

  it("makes one purchase when the other request stores its purchase while this one looks for a pending one", async () => {
    const world = purchaseWorld();
    const repo = world.chroniclePurchaseRepository;
    let accessChecked = false;
    let holding = true;
    let held!: () => void;
    const lookedUp = new Promise<void>((resolve) => (held = resolve));
    let release!: () => void;
    const released = new Promise<void>((resolve) => (release = resolve));
    // The gate (the only caller of spentHaler) runs first; the next read of
    // the purchases is the look for a pending purchase. That read sees the
    // purchases as they are now, and everything after it waits.
    world.aiUsageRepository.spentHaler.mockImplementation(async () => {
      accessChecked = true;
      return 0;
    });
    function holdAfterLookup<A extends unknown[], R>(
      read: (...args: A) => Promise<R>,
    ) {
      return async (...args: A) => {
        const lookup = holding && accessChecked;
        const seen = await read(...args);
        if (lookup) {
          holding = false;
          held();
          await released;
        }
        return seen;
      };
    }
    repo.findPending.mockImplementation(
      holdAfterLookup(repo.findPending.getMockImplementation()!),
    );
    repo.listByChronicle.mockImplementation(
      holdAfterLookup(repo.listByChronicle.getMockImplementation()!),
    );

    // B looks and finds nothing pending; A then buys and stores its purchase;
    // only then does B go on (and count the purchases, if it does).
    const b = buy(world);
    await lookedUp;
    const a = await buy(world);
    release();

    expect(await b).toEqual(a);
    expect(repo.rows).toHaveLength(1);
    expect(world.paymentGateway.requests).toHaveLength(1);
  });

  it("asks the price of another part once the paid part is spent", async () => {
    const world = purchaseWorld({
      purchases: [purchase({ continuedAt: new Date() })],
      spentHaler: FREE_ALLOWANCE_HALER + PAID_ALLOWANCE_HALER,
    });

    const view = await buy(world);

    expect(world.paymentGateway.create).toHaveBeenCalledWith(
      expect.objectContaining({
        reference: "chronicle-e1-2",
        amountHaler: EXTRA_PART_PRICE_HALER,
      }),
    );
    expect(world.chroniclePurchaseRepository.rows[1]).toMatchObject({
      reference: "chronicle-e1-2",
      amountHaler: EXTRA_PART_PRICE_HALER,
      allowanceHaler: EXTRA_ALLOWANCE_HALER,
      status: "pending",
    });
    expect(view).toMatchObject({
      amountHaler: EXTRA_PART_PRICE_HALER,
      access: "exhausted",
    });
  });

  describe("after work that ran past the cap", () => {
    const CAP = FREE_ALLOWANCE_HALER + PAID_ALLOWANCE_HALER;
    /** What the chronicle may still spend, once its purchase is paid. */
    async function leftAfterPaying(world: World) {
      world.paymentGateway.pay(world.paymentGateway.requests.at(-1)!.id);
      await status(world);
      const access = await chronicleAccess(world, "e1");
      return {
        state: access.state,
        left: (access.allowanceHaler ?? 0) - access.spentHaler,
      };
    }

    it("gives a paid chronicle 25 Kč over its cap the whole extra part", async () => {
      const world = purchaseWorld({
        purchases: [purchase({ continuedAt: new Date() })],
        spentHaler: CAP + 2500,
      });

      await buy(world);

      expect(world.chroniclePurchaseRepository.rows[1]).toMatchObject({
        amountHaler: EXTRA_PART_PRICE_HALER,
        allowanceHaler: EXTRA_ALLOWANCE_HALER + 2500,
      });
      expect(await leftAfterPaying(world)).toEqual({
        state: "paid",
        left: EXTRA_ALLOWANCE_HALER,
      });
    });

    it("gives a chronicle whose free turns ran past more than a paid part the whole paid part", async () => {
      const overshoot = PAID_ALLOWANCE_HALER + 100;
      const world = purchaseWorld({
        spentHaler: FREE_ALLOWANCE_HALER + overshoot,
      });

      await buy(world);

      expect(world.chroniclePurchaseRepository.rows[0]).toMatchObject({
        amountHaler: CHRONICLE_PRICE_HALER,
        allowanceHaler: PAID_ALLOWANCE_HALER + overshoot,
      });
      expect(await leftAfterPaying(world)).toEqual({
        state: "paid",
        left: PAID_ALLOWANCE_HALER,
      });
    });

    it("adds nothing when exactly the cap was spent", async () => {
      const unpaid = purchaseWorld({ spentHaler: FREE_ALLOWANCE_HALER });
      await buy(unpaid);
      expect(unpaid.chroniclePurchaseRepository.rows[0].allowanceHaler).toBe(
        PAID_ALLOWANCE_HALER,
      );
      expect(await leftAfterPaying(unpaid)).toEqual({
        state: "paid",
        left: PAID_ALLOWANCE_HALER,
      });

      const spent = purchaseWorld({
        purchases: [purchase({ continuedAt: new Date() })],
        spentHaler: CAP,
      });
      await buy(spent);
      expect(spent.chroniclePurchaseRepository.rows[1].allowanceHaler).toBe(
        EXTRA_ALLOWANCE_HALER,
      );
      expect(await leftAfterPaying(spent)).toEqual({
        state: "paid",
        left: EXTRA_ALLOWANCE_HALER,
      });
    });

    it("keeps the allowance a pending purchase was made with when work spends more meanwhile", async () => {
      const world = purchaseWorld({
        purchases: [purchase({ continuedAt: new Date() })],
        spentHaler: CAP + 2500,
      });
      await buy(world);
      // Work that started before the cap was spent is still finishing.
      world.aiUsageRepository.spentHaler.mockResolvedValue(CAP + 2800);

      await buy(world);

      expect(world.chroniclePurchaseRepository.rows).toHaveLength(2);
      expect(world.chroniclePurchaseRepository.rows[1].allowanceHaler).toBe(
        EXTRA_ALLOWANCE_HALER + 2500,
      );
      // What was spent after the payment was asked for comes out of the part.
      expect(await leftAfterPaying(world)).toEqual({
        state: "paid",
        left: EXTRA_ALLOWANCE_HALER - 300,
      });
    });
  });

  it("asks the full price again after a payment that never came", async () => {
    const world = purchaseWorld({
      purchases: [purchase({ status: "expired", paidAmountHaler: null })],
    });
    await buy(world);
    expect(world.paymentGateway.create).toHaveBeenCalledWith(
      expect.objectContaining({
        reference: "chronicle-e1-2",
        amountHaler: CHRONICLE_PRICE_HALER,
      }),
    );
  });

  it("asks the full price after a test payment in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const world = purchaseWorld({ purchases: [purchase({ test: true })] });
    await buy(world);
    expect(world.paymentGateway.create).toHaveBeenCalledWith(
      expect.objectContaining({ amountHaler: CHRONICLE_PRICE_HALER }),
    );
  });

  it("sells nothing for a chronicle that is paid", async () => {
    const world = purchaseWorld({ purchases: [purchase()] });
    const refused = buy(world);
    await expect(refused).rejects.toBeInstanceOf(DomainError);
    await expect(refused).rejects.not.toBeInstanceOf(NotFoundError);
    expect(world.paymentGateway.create).not.toHaveBeenCalled();
    expect(world.chroniclePurchaseRepository.rows).toHaveLength(1);
  });

  it("sells nothing to someone outside the municipality", async () => {
    const world = purchaseWorld();
    await expect(buy(world, "u2")).rejects.toBeInstanceOf(NotFoundError);
    await expect(buy(world, "u1", "e2")).rejects.toBeInstanceOf(NotFoundError);
    expect(world.paymentGateway.create).not.toHaveBeenCalled();
  });

  it("learns of a payment while giving the pending purchase", async () => {
    const world = purchaseWorld();
    await buy(world);
    world.paymentGateway.pay("pr1");

    const view = await buy(world);

    expect(view).toMatchObject({
      status: "paid",
      access: "paid",
      continue: true,
      // Nothing more to pay.
      account: null,
      qrUrl: null,
      cardUrl: null,
    });
  });

  it("shows the QR through the app while the purchase waits, and none after", async () => {
    const world = purchaseWorld();
    const pending = await buy(world);
    expect(pending.qrUrl).toBe(
      "/api/chronicle/entries/e1/purchase/qr?vs=1100000001",
    );
    expect(JSON.stringify(pending)).not.toContain("uctarna.test/api");

    world.paymentGateway.pay("pr1");
    expect((await status(world)).purchase?.qrUrl).toBeNull();

    // The paid part spent: the next part's purchase has a QR address of its
    // own, so the page never shows the first purchase's QR for it.
    world.aiUsageRepository.spentHaler.mockResolvedValue(
      FREE_ALLOWANCE_HALER + PAID_ALLOWANCE_HALER,
    );
    const next = await buy(world);
    expect(next.variableSymbol).toBe("1100000002");
    expect(next.qrUrl).toBe(
      "/api/chronicle/entries/e1/purchase/qr?vs=1100000002",
    );
  });

  it("fails when Účtárna does not answer", async () => {
    const world = purchaseWorld();
    world.paymentGateway.create.mockRejectedValueOnce(
      new Error("Účtárna answered 502."),
    );
    await expect(buy(world)).rejects.toThrow("502");
    expect(world.chroniclePurchaseRepository.rows).toHaveLength(0);
  });
});

describe("purchaseStatus", () => {
  it("says the price while nothing was bought", async () => {
    const world = purchaseWorld();
    expect(await status(world)).toEqual({
      access: "free",
      priceHaler: CHRONICLE_PRICE_HALER,
      purchase: null,
    });
    expect(world.paymentGateway.get).not.toHaveBeenCalled();
  });

  it("asks Účtárna about the pending purchase and says the money arrived until the chat went on", async () => {
    const world = purchaseWorld();
    await buy(world);
    world.paymentGateway.pay("pr1");

    const first = await status(world);
    expect(world.paymentGateway.get).toHaveBeenCalledWith("pr1");
    expect(first).toMatchObject({
      access: "paid",
      priceHaler: null,
      purchase: { status: "paid", access: "paid", continue: true },
    });

    // Reading does not spend it: the next poll or a reloaded page still
    // goes on, until a payment-received turn is taken.
    const second = await status(world);
    expect(second.purchase).toMatchObject({ status: "paid", continue: true });
    expect(
      world.chroniclePurchaseRepository.markContinued,
    ).not.toHaveBeenCalled();
  });

  it("answers with the stored purchase when Účtárna does not answer", async () => {
    const world = purchaseWorld();
    await buy(world);
    world.paymentGateway.get.mockRejectedValueOnce(
      new Error("Účtárna answered 502."),
    );
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    const answer = await status(world);

    expect(answer).toEqual({
      access: "free",
      priceHaler: CHRONICLE_PRICE_HALER,
      purchase: {
        status: "pending",
        amountHaler: CHRONICLE_PRICE_HALER,
        variableSymbol: "1100000001",
        account: null,
        iban: null,
        // The app asks Účtárna for the QR itself, when the page loads it.
        qrUrl: "/api/chronicle/entries/e1/purchase/qr?vs=1100000001",
        cardUrl: null,
        retryAfterSeconds: null,
        access: "free",
        continue: false,
      },
    });
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it("shows the latest purchase when none is pending", async () => {
    const expired = purchase({
      id: "p2",
      reference: "chronicle-e1-2",
      paymentRequestId: "pr2",
      variableSymbol: "1000002",
      status: "expired",
      amountHaler: EXTRA_PART_PRICE_HALER,
      paidAmountHaler: null,
      paidAt: null,
    });
    const world = purchaseWorld({
      purchases: [purchase({ id: "p1", continuedAt: new Date() }), expired],
      spentHaler: FREE_ALLOWANCE_HALER + PAID_ALLOWANCE_HALER,
    });
    world.paymentGateway.requests.push(requestOf(expired, "expired"));

    expect(await status(world)).toMatchObject({
      access: "exhausted",
      priceHaler: EXTRA_PART_PRICE_HALER,
      purchase: { status: "expired", continue: false, account: null },
    });
    // An expired request may still be paid late: Účtárna is asked, once.
    expect(world.paymentGateway.get.mock.calls).toEqual([["pr2"]]);
    expect(world.chroniclePurchaseRepository.apply).not.toHaveBeenCalled();
  });

  it("learns of a late payment of an expired request", async () => {
    const world = purchaseWorld();
    await buy(world);
    world.paymentGateway.requests[0].status = "expired";
    expect((await status(world)).purchase?.status).toBe("expired");
    world.paymentGateway.get.mockClear();

    // The money arrives after the request expired; Účtárna takes it anyway.
    world.paymentGateway.pay("pr1");
    const answer = await status(world);

    expect(world.paymentGateway.get.mock.calls).toEqual([["pr1"]]);
    expect(answer).toMatchObject({
      access: "paid",
      priceHaler: null,
      purchase: { status: "paid", access: "paid", continue: true },
    });
    expect(world.chroniclePurchaseRepository.rows[0].status).toBe("paid");
  });

  it("answers with the expired purchase when Účtárna does not answer about it", async () => {
    const world = purchaseWorld();
    await buy(world);
    world.paymentGateway.requests[0].status = "expired";
    await status(world);
    world.paymentGateway.get.mockRejectedValueOnce(
      new Error("Účtárna answered 502."),
    );
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(await status(world)).toMatchObject({
      access: "free",
      priceHaler: CHRONICLE_PRICE_HALER,
      purchase: { status: "expired", continue: false },
    });
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it("asks Účtárna nothing about a purchase that did not expire, or for a paid chronicle", async () => {
    const cancelled = purchaseWorld({
      purchases: [
        purchase({ status: "cancelled", paidAmountHaler: null, paidAt: null }),
      ],
    });
    expect((await status(cancelled)).purchase?.status).toBe("cancelled");
    expect(cancelled.paymentGateway.get).not.toHaveBeenCalled();

    const paid = purchaseWorld({
      purchases: [
        purchase({
          id: "p1",
          paymentRequestId: "pr0",
          continuedAt: new Date(),
        }),
        purchase({
          id: "p2",
          reference: "chronicle-e1-2",
          status: "expired",
          paidAmountHaler: null,
          paidAt: null,
        }),
      ],
    });
    expect(await status(paid)).toMatchObject({
      access: "paid",
      purchase: { status: "expired" },
    });
    expect(paid.paymentGateway.get).not.toHaveBeenCalled();
  });

  it("does not continue a chronicle on a test payment in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const world = purchaseWorld();
    await buy(world);
    world.paymentGateway.pay("pr1", { test: true });

    expect(await status(world)).toMatchObject({
      access: "free",
      priceHaler: CHRONICLE_PRICE_HALER,
      purchase: { status: "paid", continue: false },
    });
  });

  it("tells nothing to someone outside the municipality", async () => {
    const world = purchaseWorld();
    await expect(status(world, "u2")).rejects.toBeInstanceOf(NotFoundError);
    await expect(status(world, "u1", "e2")).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});

describe("checkPurchase", () => {
  it("has Účtárna read the bank now and says when it may be asked again", async () => {
    const world = purchaseWorld();
    await buy(world);

    const view = await check(world);

    expect(world.paymentGateway.check).toHaveBeenCalledWith("pr1");
    expect(view).toMatchObject({
      status: "pending",
      retryAfterSeconds: 31,
      account: "2000000000/2010",
      continue: false,
    });
  });

  it("learns of the payment it finds", async () => {
    const world = purchaseWorld();
    await buy(world);
    world.paymentGateway.pay("pr1");
    expect(await check(world)).toMatchObject({
      status: "paid",
      access: "paid",
      continue: true,
    });
  });

  it("gives the latest purchase without asking Účtárna when none is pending", async () => {
    const world = purchaseWorld();
    expect(await check(world)).toBeNull();

    await buy(world);
    world.paymentGateway.pay("pr1");
    // The webhook stored the payment; the page has not learnt of it yet.
    await learnOfPayment(world, {
      reference: "chronicle-e1-1",
      paymentRequestId: "pr1",
    });

    expect(await check(world)).toMatchObject({
      status: "paid",
      continue: true,
    });
    expect(world.paymentGateway.check).not.toHaveBeenCalled();
  });

  it("checks nothing for someone outside the municipality", async () => {
    const world = purchaseWorld();
    await buy(world);
    await expect(check(world, "u2")).rejects.toBeInstanceOf(NotFoundError);
    expect(world.paymentGateway.check).not.toHaveBeenCalled();
  });
});

describe("continuing after a payment", () => {
  it("says to go on in every answer until the chat went on after the payment", async () => {
    const world = purchaseWorld();
    await buy(world);
    world.paymentGateway.pay("pr1");
    // The webhook stores the payment but does not continue the chat.
    await learnOfPayment(world, {
      reference: "chronicle-e1-1",
      paymentRequestId: "pr1",
    });

    // Polls, checks, another tab, a reloaded page: all may go on.
    const views = await Promise.all([
      status(world),
      status(world),
      check(world),
      check(world),
    ]);
    expect(
      [
        views[0].purchase!.continue,
        views[1].purchase!.continue,
        views[2]!.continue,
        views[3]!.continue,
      ].every(Boolean),
    ).toBe(true);
    expect(world.chroniclePurchaseRepository.rows[0].continuedAt).toBeNull();

    // The chat took a payment-received trigger: no answer goes on any more.
    expect(await markPaymentContinued(world, "e1")).toBe(1);
    expect(
      world.chroniclePurchaseRepository.rows[0].continuedAt,
    ).not.toBeNull();
    expect((await status(world)).purchase!.continue).toBe(false);
    expect((await check(world))!.continue).toBe(false);
    // Nothing left to mark: the trigger's turn simply runs.
    expect(await markPaymentContinued(world, "e1")).toBe(0);
  });

  it("goes on after a pending purchase found paid, until the chat went on", async () => {
    const world = purchaseWorld();
    await buy(world);
    world.paymentGateway.pay("pr1");

    const [a, b, c] = await Promise.all([
      status(world),
      check(world),
      status(world),
    ]);
    expect([a.purchase!.continue, b!.continue, c.purchase!.continue]).toEqual([
      true,
      true,
      true,
    ]);
    expect(world.chroniclePurchaseRepository.rows[0].status).toBe("paid");
  });

  it("marks only payments that count", async () => {
    const world = purchaseWorld({
      purchases: [
        purchase({ id: "p1", status: "pending", paidAt: null }),
        purchase({ id: "p2", reference: "chronicle-e1-2", status: "refunded" }),
      ],
    });
    expect(await markPaymentContinued(world, "e1")).toBe(0);
    expect(
      world.chroniclePurchaseRepository.rows.map((r) => r.continuedAt),
    ).toEqual([null, null]);
  });
});
