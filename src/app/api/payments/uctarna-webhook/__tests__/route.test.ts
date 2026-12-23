// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createHmac } from "node:crypto";
import {
  purchase,
  purchaseWorld,
} from "@/application/billing/__tests__/fake-billing";
import { UctarnaGateway } from "@/infrastructure/payments/uctarna-gateway";

const SECRET = "webhook-secret";
// The real signature check, so the test proves which bytes are signed.
const uctarna = new UctarnaGateway(
  { url: "https://uctarna.test", apiKey: "key", webhookSecret: SECRET },
  vi.fn(),
);

function payingWorld() {
  const w = purchaseWorld({
    purchases: [
      purchase({ status: "pending", paidAmountHaler: null, paidAt: null }),
    ],
  });
  w.paymentGateway.verifySignature.mockImplementation((raw, header) =>
    uctarna.verifySignature(raw, header),
  );
  w.paymentGateway.requests.push({
    id: "pr1",
    reference: "chronicle-e1-1",
    status: "pending",
    amountHaler: 19900,
    paidAmountHaler: null,
    refundedAmountHaler: 0,
    variableSymbol: "1000001",
    test: false,
    account: null,
    iban: null,
    spayd: null,
    qrUrl: null,
    cardUrl: null,
    pageUrl: null,
  });
  return w;
}

let world = payingWorld();
vi.mock("@/container", () => ({ getContainer: () => world }));
const auth = vi.hoisted(() => vi.fn());
vi.mock("@/infrastructure/auth/auth", () => ({ auth }));

const { POST } = await import("../route");

const sign = (body: string) =>
  `sha256=${createHmac("sha256", SECRET).update(body).digest("hex")}`;

/** Účtárna's notice; the spacing is kept as sent, so it must be signed as is. */
const notice = (paymentRequest: object, event = "payment_request.paid") =>
  `{"event": "${event}",  "paymentRequest": ${JSON.stringify(paymentRequest)}}`;

const PAID_NOTICE = notice({
  id: "pr1",
  reference: "chronicle-e1-1",
  status: "paid",
  amount: "199.00",
  paidAmount: "199.00",
});

function deliver(body: string, signature: string | null = sign(body)) {
  return POST(
    new Request("https://dalimilai.cz/api/payments/uctarna-webhook", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(signature ? { "X-Uctarna-Signature": signature } : {}),
      },
      body,
    }),
  );
}

const stored = () => world.chroniclePurchaseRepository.rows[0];

let warn: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  world = payingWorld();
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  error = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  warn.mockRestore();
  error.mockRestore();
});

describe("POST /api/payments/uctarna-webhook", () => {
  it("stores a payment Účtárna confirms, without a session", async () => {
    world.paymentGateway.pay("pr1");
    const res = await deliver(PAID_NOTICE);
    expect(res.status).toBe(200);
    expect(world.paymentGateway.get).toHaveBeenCalledWith("pr1");
    expect(stored()).toMatchObject({
      status: "paid",
      paidAmountHaler: 19900,
      // Only a page asking continues the chat.
      continuedAt: null,
    });
    expect(auth).not.toHaveBeenCalled();
  });

  it("refuses a notice with a bad or missing signature and asks Účtárna nothing", async () => {
    for (const signature of [sign("{}"), "sha256=00", null]) {
      const res = await deliver(PAID_NOTICE, signature);
      expect(res.status).toBe(401);
    }
    // The signature covers the body as sent, not as parsed and written again.
    const reserialised = sign(JSON.stringify(JSON.parse(PAID_NOTICE)));
    expect((await deliver(PAID_NOTICE, reserialised)).status).toBe(401);
    expect(world.paymentGateway.get).not.toHaveBeenCalled();
    expect(
      world.chroniclePurchaseRepository.findByReference,
    ).not.toHaveBeenCalled();
  });

  it("logs every refused notice and why, without what it says", async () => {
    for (const signature of [sign("{}"), "sha256=00", null]) {
      await deliver(PAID_NOTICE, signature);
    }
    expect(error.mock.calls.map((call: unknown[]) => call[0])).toEqual([
      "[uctarna webhook] refused a notice: its signature does not match",
      "[uctarna webhook] refused a notice: its signature does not match",
      "[uctarna webhook] refused a notice: it has no signature",
    ]);
    for (const call of error.mock.calls) {
      expect(call).toHaveLength(1);
      expect(String(call[0])).not.toContain("chronicle-e1-1");
    }
  });

  it("refuses every notice and says so when no webhook secret is set", async () => {
    // Účtárna configured with URL and key, but without the webhook secret.
    const unsigned = new UctarnaGateway(
      { url: "https://uctarna.test", apiKey: "key" },
      vi.fn(),
    );
    world.paymentGateway.webhookConfigured = unsigned.webhookConfigured;
    world.paymentGateway.verifySignature.mockImplementation((raw, header) =>
      unsigned.verifySignature(raw, header),
    );
    world.paymentGateway.pay("pr1");

    const res = await deliver(PAID_NOTICE);

    expect(res.status).toBe(401);
    expect(error).toHaveBeenCalledWith(
      "[uctarna webhook] refused a notice: UCTARNA_WEBHOOK_SECRET is not set, so no signature can be checked",
    );
    expect(world.paymentGateway.get).not.toHaveBeenCalled();
    expect(stored().status).toBe("pending");
  });

  it("does not take a payment from the body while Účtárna says pending", async () => {
    const res = await deliver(PAID_NOTICE);
    expect(res.status).toBe(200);
    expect(world.paymentGateway.get).toHaveBeenCalledWith("pr1");
    expect(stored()).toMatchObject({ status: "pending", paidAt: null });
    expect(world.chroniclePurchaseRepository.apply).not.toHaveBeenCalled();
  });

  it("stores a refund Účtárna confirms", async () => {
    world.paymentGateway.pay("pr1");
    await deliver(PAID_NOTICE);
    world.paymentGateway.refund("pr1", 19900);
    const res = await deliver(
      notice(
        { id: "pr1", reference: "chronicle-e1-1", refundedAmount: "199.00" },
        "payment_request.refunded",
      ),
    );
    expect(res.status).toBe(200);
    expect(stored()).toMatchObject({
      status: "refunded",
      refundedAmountHaler: 19900,
    });
  });

  it("answers 200 to a notice of a purchase it does not know, and logs it", async () => {
    const res = await deliver(
      notice({ id: "pr7", reference: "chronicle-e7-1", status: "paid" }),
    );
    expect(res.status).toBe(200);
    expect(world.paymentGateway.get).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("chronicle-e7-1"),
    );
  });

  it("answers 200 to a signed notice it cannot read, and logs it", async () => {
    for (const body of [
      "not json",
      "[]",
      notice({ reference: "chronicle-e1-1" }),
      '{"event":"payment_request.paid"}',
    ]) {
      const res = await deliver(body);
      expect(res.status).toBe(200);
    }
    expect(warn).toHaveBeenCalledTimes(4);
    expect(
      world.chroniclePurchaseRepository.findByReference,
    ).not.toHaveBeenCalled();
    expect(world.paymentGateway.get).not.toHaveBeenCalled();
  });

  it("answers 503 when Účtárna does not answer, so it delivers again", async () => {
    world.paymentGateway.get.mockRejectedValueOnce(
      new Error("Účtárna answered 502."),
    );
    const res = await deliver(PAID_NOTICE);
    expect(res.status).toBe(503);
    expect(stored().status).toBe("pending");
    expect(error).toHaveBeenCalled();

    // The next delivery, after Účtárna is back.
    world.paymentGateway.pay("pr1");
    expect((await deliver(PAID_NOTICE)).status).toBe(200);
    expect(stored().status).toBe("paid");
  });

  it("is not there while payments are off", async () => {
    world.paymentGateway.enabled = false;
    const res = await deliver(PAID_NOTICE);
    expect(res.status).toBe(404);
    expect(world.paymentGateway.verifySignature).not.toHaveBeenCalled();
    expect(world.paymentGateway.get).not.toHaveBeenCalled();
  });
});
