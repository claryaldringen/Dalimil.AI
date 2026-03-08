import type { KnowledgeItem, KnowledgeItemType } from "../entities";
import type { DateRange } from "../value-objects";

export interface KnowledgeItemRepository {
  findById(id: string): Promise<KnowledgeItem | null>;
  findByMunicipality(
    municipalityId: string,
    filters?: {
      dateRange?: DateRange;
      includeUndated?: boolean;
      category?: string;
      type?: KnowledgeItemType;
      sourceType?: string;
      verified?: boolean;
    },
  ): Promise<KnowledgeItem[]>;
  findByContentHash(
    municipalityId: string,
    contentHash: string,
  ): Promise<KnowledgeItem | null>;
  create(
    item: Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">,
  ): Promise<KnowledgeItem>;
  createMany(
    items: Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">[],
  ): Promise<KnowledgeItem[]>;
  update(id: string, data: Partial<KnowledgeItem>): Promise<KnowledgeItem>;
  delete(id: string): Promise<void>;
}
