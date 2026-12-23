// @vitest-environment node
import { createHmac } from "node:crypto";
import { describe, it, expect, vi } from "vitest";
import { UctarnaGateway } from "../uctarna-gateway";

const URL_ = "https://uctarna.example";
const SECRET = "s3cret";

const body = (over: Record<string, unknown> = {}) => ({
  id: "p1",
  reference: "chronicle-c1-1",
  status: "pending",
  amount: "199.00",
  currency: "CZK",
  variableSymbol: "1300000001",
  payment: {
    account: "123/2010",
    iban: "CZ00",
    spayd: "SPD*1.0*",
    qrUrl: "/api/v1/payment-requests/p1/qr.png",
    pageUrl: "https://uctarna.example/platba/p1",
    cardUrl: "https://uctarna.example/platba/p1/karta",
  },
  ...over,
});

function setup(
  response: { status?: number; json?: unknown } = {},
  config: { url?: string; apiKey?: string; webhookSecret?: string } = {},
) {
  const fetchFn = vi.fn(
    async (..._args: unknown[]) =>
      new Response(JSON.stringify(response.json ?? body()), {
        status: response.status ?? 200,
      }),
  );
  const gateway = new UctarnaGateway(
    {
      url: URL_,
      apiKey: "key",
      webhookSecret: SECRET,
      ...config,
    },
    fetchFn as unknown as typeof fetch,
  );
  return { gateway, fetchFn };
}

const input = {
  reference: "chronicle-c1-1",
  amountHaler: 19900,
  description: "Kronika obce X za rok 2025",
  expiresAt: new Date("2027-01-20T12:00:00Z"),
  returnUrl: "https://app/c1",
  metadata: { chronicleId: "c1" },
};

describe("UctarnaGateway", () => {
  it("posts the payment request with Kč string, bearer key and timeout", async () => {
    const { gateway, fetchFn } = setup({ status: 201 });
    const payment = await gateway.create(input);
    const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${URL_}/api/v1/payment-requests`);
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).Authorization).toBe(
      "Bearer key",
    );
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(init.body as string)).toEqual({
      reference: "chronicle-c1-1",
      amount: "199.00",
      description: "Kronika obce X za rok 2025",
      expiresAt: "2027-01-20T12:00:00.000Z",
      returnUrl: "https://app/c1",
      metadata: { chronicleId: "c1" },
    });
    expect(payment).toMatchObject({
      id: "p1",
      status: "pending",
      amountHaler: 19900,
      paidAmountHaler: null,
      refundedAmountHaler: 0,
      test: false,
      account: "123/2010",
      variableSymbol: "1300000001",
    });
  });

  it("parses a 200 answer for a repeated reference", async () => {
    const { gateway } = setup({ status: 200 });
    await expect(gateway.create(input)).resolves.toMatchObject({ id: "p1" });
  });

  it.each([
    ["a missing id", { id: undefined }],
    ["an unknown status", { status: "refunded" }],
    ["a non-numeric amount", { amount: "abc" }],
  ])("throws on %s", async (_name, over) => {
    const { gateway } = setup({ json: body(over) });
    await expect(gateway.create(input)).rejects.toThrow();
  });

  it("throws on an HTTP error", async () => {
    const { gateway } = setup({ status: 500, json: {} });
    await expect(gateway.create(input)).rejects.toThrow(/500/);
  });

  it("reads test, paid and refunded amounts", async () => {
    const { gateway } = setup({
      json: body({
        status: "paid",
        paidAmount: "199.00",
        refundedAmount: "50.00",
        payer: { method: "card", test: true },
      }),
    });
    await expect(gateway.get("p1")).resolves.toMatchObject({
      status: "paid",
      paidAmountHaler: 19900,
      refundedAmountHaler: 5000,
      test: true,
    });
  });

  it("keeps a null cardUrl and makes a relative qrUrl absolute", async () => {
    const { gateway } = setup({
      json: body({
        payment: { qrUrl: "/qr.png", cardUrl: null, pageUrl: null },
      }),
    });
    const payment = await gateway.get("p1");
    expect(payment?.cardUrl).toBeNull();
    expect(payment?.qrUrl).toBe(`${URL_}/qr.png`);
    expect(payment?.account).toBeNull();
  });

  it("returns null for a 404 and times out every call", async () => {
    const { gateway, fetchFn } = setup({ status: 404, json: {} });
    await expect(gateway.get("p1")).resolves.toBeNull();
    const init = fetchFn.mock.calls[0][1] as RequestInit;
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("checks a payment and returns retryAfterSeconds", async () => {
    const { gateway, fetchFn } = setup({
      json: body({ retryAfterSeconds: 20 }),
    });
    const payment = await gateway.check("p1");
    const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${URL_}/api/v1/payment-requests/p1/check`);
    expect(init.method).toBe("POST");
    expect(payment.retryAfterSeconds).toBe(20);
  });

  describe("qr", () => {
    const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

    function serving(response: Response) {
      const fetchFn = vi.fn(async (..._args: unknown[]) => response);
      const gateway = new UctarnaGateway(
        { url: URL_, apiKey: "key" },
        fetchFn as unknown as typeof fetch,
      );
      return { gateway, fetchFn };
    }

    it("fetches the QR image with the bearer key and a timeout", async () => {
      const { gateway, fetchFn } = serving(
        new Response(PNG, { headers: { "Content-Type": "image/png" } }),
      );
      const qr = await gateway.qr("p1");
      const [url, init] = fetchFn.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`${URL_}/api/v1/payment-requests/p1/qr.png`);
      expect(init.method ?? "GET").toBe("GET");
      expect((init.headers as Record<string, string>).Authorization).toBe(
        "Bearer key",
      );
      expect(init.signal).toBeInstanceOf(AbortSignal);
      expect(qr?.contentType).toBe("image/png");
      expect(new Uint8Array(qr!.body)).toEqual(PNG);
    });

    it("is null when Účtárna does not know the request", async () => {
      const { gateway } = serving(new Response("{}", { status: 404 }));
      await expect(gateway.qr("p1")).resolves.toBeNull();
    });

    it("throws on an HTTP error and on an answer that is not an image", async () => {
      await expect(
        serving(new Response("{}", { status: 502 })).gateway.qr("p1"),
      ).rejects.toThrow("502");
      await expect(
        serving(
          new Response("<html></html>", {
            headers: { "Content-Type": "text/html" },
          }),
        ).gateway.qr("p1"),
      ).rejects.toThrow();
      await expect(
        serving(new Response(PNG)).gateway.qr("p1"),
      ).rejects.toThrow();
    });

    it("serves only a PNG, never another image type", async () => {
      for (const contentType of ["image/svg+xml", "image/gif", "image/"]) {
        await expect(
          serving(
            new Response(PNG, { headers: { "Content-Type": contentType } }),
          ).gateway.qr("p1"),
        ).rejects.toThrow(contentType);
      }
    });
  });

  describe("verifySignature", () => {
    const raw = '{"event":"payment_request.paid"}';
    const sign = (secret: string, text: string) =>
      `sha256=${createHmac("sha256", secret).update(text).digest("hex")}`;

    it("accepts the HMAC of the raw body", () => {
      const { gateway } = setup();
      expect(gateway.verifySignature(raw, sign(SECRET, raw))).toBe(true);
    });

    it("rejects a wrong, missing or differently long signature", () => {
      const { gateway } = setup();
      expect(gateway.verifySignature(raw, sign("other", raw))).toBe(false);
      expect(gateway.verifySignature(raw, null)).toBe(false);
      expect(gateway.verifySignature(raw, "sha256=abc")).toBe(false);
    });

    it("is false without a secret", () => {
      const { gateway } = setup({}, { webhookSecret: undefined });
      expect(gateway.verifySignature(raw, sign(SECRET, raw))).toBe(false);
    });

    it("says whether it has a secret to check signatures with", () => {
      expect(setup().gateway.webhookConfigured).toBe(true);
      for (const webhookSecret of [undefined, ""]) {
        expect(setup({}, { webhookSecret }).gateway.webhookConfigured).toBe(
          false,
        );
      }
    });
  });

  it("is disabled without URL or key and then create throws", async () => {
    for (const config of [{ url: undefined }, { apiKey: undefined }]) {
      const { gateway, fetchFn } = setup({}, config);
      expect(gateway.enabled).toBe(false);
      await expect(gateway.create(input)).rejects.toThrow();
      expect(fetchFn).not.toHaveBeenCalled();
    }
    expect(setup().gateway.enabled).toBe(true);
  });
});
