import { createHmac, timingSafeEqual } from "node:crypto";
import type { PaymentGateway, RemotePayment } from "@/domain/services";
import { halerToKc, kcToHaler } from "@/lib/money";

export interface UctarnaConfig {
  url?: string;
  apiKey?: string;
  webhookSecret?: string;
}

const STATUSES = ["pending", "paid", "expired", "cancelled"] as const;
const TIMEOUT_MS = 10_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function textOrNull(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/** Payment service Účtárna (bank transfers and cards) behind the payment port. */
export class UctarnaGateway implements PaymentGateway {
  private readonly baseUrl: string | null;

  constructor(
    private config: UctarnaConfig,
    private fetchFn: typeof fetch,
  ) {
    this.baseUrl = config.url ? config.url.replace(/\/+$/, "") : null;
  }

  get enabled(): boolean {
    return Boolean(this.baseUrl && this.config.apiKey);
  }

  async create(input: {
    reference: string;
    amountHaler: number;
    description: string;
    expiresAt: Date;
    returnUrl: string;
    metadata: Record<string, string>;
  }): Promise<RemotePayment> {
    const response = await this.call("/api/v1/payment-requests", {
      method: "POST",
      body: JSON.stringify({
        reference: input.reference,
        amount: halerToKc(input.amountHaler),
        description: input.description,
        expiresAt: input.expiresAt.toISOString(),
        returnUrl: input.returnUrl,
        metadata: input.metadata,
      }),
    });
    if (!response.ok) throw new Error(`Účtárna answered ${response.status}.`);
    return this.parse(await response.json());
  }

  async get(id: string): Promise<RemotePayment | null> {
    const response = await this.call(
      `/api/v1/payment-requests/${encodeURIComponent(id)}`,
    );
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Účtárna answered ${response.status}.`);
    return this.parse(await response.json());
  }

  async check(id: string): Promise<RemotePayment> {
    const response = await this.call(
      `/api/v1/payment-requests/${encodeURIComponent(id)}/check`,
      { method: "POST" },
    );
    if (!response.ok) throw new Error(`Účtárna answered ${response.status}.`);
    return this.parse(await response.json());
  }

  async qr(
    id: string,
  ): Promise<{ body: ArrayBuffer; contentType: string } | null> {
    const response = await this.call(
      `/api/v1/payment-requests/${encodeURIComponent(id)}/qr.png`,
    );
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Účtárna answered ${response.status}.`);
    // Served as is from the app's own address: only a PNG, never an image
    // type that can carry script (SVG).
    const contentType = response.headers.get("Content-Type") ?? "";
    if (contentType.split(";")[0].trim().toLowerCase() !== "image/png") {
      throw new Error(`Účtárna: QR is not a PNG (${contentType}).`);
    }
    return { body: await response.arrayBuffer(), contentType: "image/png" };
  }

  get webhookConfigured(): boolean {
    return Boolean(this.config.webhookSecret);
  }

  verifySignature(rawBody: string, header: string | null): boolean {
    const secret = this.config.webhookSecret;
    if (!secret || !header) return false;
    const expected = Buffer.from(
      `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`,
    );
    const given = Buffer.from(header);
    return expected.length === given.length && timingSafeEqual(expected, given);
  }

  private async call(path: string, init: RequestInit = {}): Promise<Response> {
    if (!this.enabled || !this.baseUrl) {
      throw new Error("Účtárna is not configured.");
    }
    return this.fetchFn(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.config.apiKey}`,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  }

  /** The answer is outside input: nothing is taken from it unchecked. */
  private parse(body: unknown): RemotePayment {
    if (!isRecord(body)) throw new Error("Účtárna: invalid answer.");
    const { id, reference, status, amount, variableSymbol } = body;
    const knownStatus = STATUSES.find((s) => s === status);
    const amountHaler = typeof amount === "string" ? kcToHaler(amount) : null;
    if (
      typeof id !== "string" ||
      id === "" ||
      typeof reference !== "string" ||
      typeof variableSymbol !== "string" ||
      !knownStatus ||
      amountHaler === null
    ) {
      throw new Error("Účtárna: invalid answer.");
    }
    const paidAmountHaler =
      typeof body.paidAmount === "string" ? kcToHaler(body.paidAmount) : null;
    const refundedAmountHaler =
      typeof body.refundedAmount === "string"
        ? kcToHaler(body.refundedAmount)
        : 0;
    if (refundedAmountHaler === null) {
      throw new Error("Účtárna: invalid answer.");
    }
    const payment = isRecord(body.payment) ? body.payment : {};
    const payer = isRecord(body.payer) ? body.payer : {};
    const qrUrl = textOrNull(payment.qrUrl);
    return {
      id,
      reference,
      status: knownStatus,
      amountHaler,
      paidAmountHaler,
      refundedAmountHaler,
      variableSymbol,
      test: payer.test === true,
      account: textOrNull(payment.account),
      iban: textOrNull(payment.iban),
      spayd: textOrNull(payment.spayd),
      qrUrl: qrUrl ? new URL(qrUrl, `${this.baseUrl}/`).toString() : null,
      cardUrl: textOrNull(payment.cardUrl),
      pageUrl: textOrNull(payment.pageUrl),
      ...(typeof body.retryAfterSeconds === "number"
        ? { retryAfterSeconds: body.retryAfterSeconds }
        : {}),
    };
  }
}
