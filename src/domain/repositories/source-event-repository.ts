import type { SourceEvent } from "../entities";
import type { DateRange } from "../value-objects";

export interface SourceEventRepository {
  findById(id: string): Promise<SourceEvent | null>;
  findByMunicipality(
    municipalityId: string,
    filters?: { dateRange?: DateRange; category?: string },
  ): Promise<SourceEvent[]>;
  findByContentHash(
    municipalityId: string,
    contentHash: string,
  ): Promise<SourceEvent | null>;
  create(
    event: Omit<SourceEvent, "id" | "createdAt" | "updatedAt">,
  ): Promise<SourceEvent>;
  createMany(
    events: Omit<SourceEvent, "id" | "createdAt" | "updatedAt">[],
  ): Promise<SourceEvent[]>;
  update(id: string, data: Partial<SourceEvent>): Promise<SourceEvent>;
  delete(id: string): Promise<void>;
}
