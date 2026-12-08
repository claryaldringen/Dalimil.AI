import type { Municipality } from "../entities";

export interface MunicipalityRepository {
  findById(id: string): Promise<Municipality | null>;
  findByIds(ids: string[]): Promise<Municipality[]>;
  create(
    municipality: Omit<Municipality, "id" | "createdAt" | "updatedAt">,
  ): Promise<Municipality>;
  findAll(): Promise<Municipality[]>;
  findAllWithWebsite(): Promise<Municipality[]>;
  update(id: string, data: Partial<Municipality>): Promise<Municipality>;
  /**
   * The user leaves the municipality, in one transaction that keeps others
   * from joining or leaving meanwhile. While others are members only the
   * membership goes ("left"). The last member's leaving deletes the
   * municipality with everything under it ("deleted") – only when they agreed
   * to that; otherwise nothing changes ("last-member").
   */
  leave(
    userId: string,
    id: string,
    options: { deleteIfLast: boolean },
  ): Promise<LeaveOutcome>;
}

export type LeaveOutcome = "left" | "deleted" | "last-member";
