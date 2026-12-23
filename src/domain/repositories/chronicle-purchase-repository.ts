import type {
  ChroniclePurchase,
  NewChroniclePurchase,
  PurchaseStatus,
} from "../entities/chronicle-purchase";

/** What Účtárna says about a purchase, to be stored. */
export interface PurchaseState {
  status: PurchaseStatus;
  paidAmountHaler: number | null;
  refundedAmountHaler: number;
  test: boolean;
  paidAt: Date | null;
}

export interface ChroniclePurchaseRepository {
  create(row: NewChroniclePurchase): Promise<ChroniclePurchase>;
  findPending(chronicleEntryId: string): Promise<ChroniclePurchase | null>;
  findByReference(reference: string): Promise<ChroniclePurchase | null>;
  listByChronicle(chronicleEntryId: string): Promise<ChroniclePurchase[]>;
  countByChronicle(chronicleEntryId: string): Promise<number>;
  apply(id: string, state: PurchaseState): Promise<ChroniclePurchase>;
  /** Sets `continuedAt` only when it is still null; true when this call did. */
  markContinued(id: string): Promise<boolean>;
}
