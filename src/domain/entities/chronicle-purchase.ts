export type PurchaseStatus =
  | "pending"
  | "paid"
  | "expired"
  | "cancelled"
  | "refunded";

/** One payment for a chronicle (or for a further part of it), as Účtárna reports it. */
export interface ChroniclePurchase {
  id: string;
  chronicleEntryId: string;
  /** Who paid; any member of the municipality benefits from it. */
  userId: string;
  /** Our reference in Účtárna, `chronicle-<id>-<n>`; unique. */
  reference: string;
  /** The payment request's id in Účtárna. */
  paymentRequestId: string;
  variableSymbol: string;
  amountHaler: number;
  /** What actually arrived; null until paid. */
  paidAmountHaler: number | null;
  refundedAmountHaler: number;
  /** The model spending this purchase adds to the chronicle's cap. */
  allowanceHaler: number;
  status: PurchaseStatus;
  /** A test payment gives an allowance only outside production. */
  test: boolean;
  createdAt: Date;
  paidAt: Date | null;
  /** When the chat was told the money arrived; set once. */
  continuedAt: Date | null;
}

export type NewChroniclePurchase = Omit<
  ChroniclePurchase,
  "id" | "createdAt" | "paidAt" | "continuedAt"
>;
