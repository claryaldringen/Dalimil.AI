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
  /** Deletes the municipality with everything under it (all or nothing). */
  delete(id: string): Promise<void>;
}
