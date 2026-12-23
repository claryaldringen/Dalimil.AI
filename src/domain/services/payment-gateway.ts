/** A payment request as the payment service reports it; money in haléře. */
export interface RemotePayment {
  id: string;
  reference: string;
  status: "pending" | "paid" | "expired" | "cancelled";
  amountHaler: number;
  paidAmountHaler: number | null;
  /** The sum of all refunds; 0 when none. */
  refundedAmountHaler: number;
  variableSymbol: string;
  test: boolean;
  account: string | null;
  iban: string | null;
  spayd: string | null;
  /** Absolute URL of the QR image. */
  qrUrl: string | null;
  /** Null when card payments are off or the amount is too small. */
  cardUrl: string | null;
  pageUrl: string | null;
  /** Only on `check`: how long until the bank may be asked again. */
  retryAfterSeconds?: number;
}

export interface PaymentGateway {
  /** False when the service is not configured; `create` then throws. */
  enabled: boolean;
  create(input: {
    reference: string;
    amountHaler: number;
    description: string;
    expiresAt: Date;
    returnUrl: string;
    metadata: Record<string, string>;
  }): Promise<RemotePayment>;
  /** Null when the service does not know the request. */
  get(id: string): Promise<RemotePayment | null>;
  check(id: string): Promise<RemotePayment>;
  /**
   * The QR image (a PNG) of a payment request, fetched with the service's
   * key (the browser never asks the service itself); null when the service
   * does not know the request.
   */
  qr(id: string): Promise<{ body: ArrayBuffer; contentType: string } | null>;
  /**
   * False when no webhook secret is set: then no signature can be checked
   * and every webhook notice is refused.
   */
  webhookConfigured: boolean;
  verifySignature(rawBody: string, header: string | null): boolean;
}
