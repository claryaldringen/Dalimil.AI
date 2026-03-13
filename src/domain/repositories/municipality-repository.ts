import type { Municipality } from "../entities";

export interface MunicipalityRepository {
  findById(id: string): Promise<Municipality | null>;
  create(
    municipality: Omit<Municipality, "id" | "createdAt" | "updatedAt">,
  ): Promise<Municipality>;
  findAll(): Promise<Municipality[]>;
  findAllWithWebsite(): Promise<Municipality[]>;
  update(id: string, data: Partial<Municipality>): Promise<Municipality>;
}
