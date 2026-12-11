import type {
  KnowledgeItem,
  KnowledgeItemType,
  KnowledgeSourceType,
} from "../entities";
import type { DateRange } from "../value-objects";

export interface KnowledgeItemRepository {
  findById(id: string): Promise<KnowledgeItem | null>;
  /** How many items the municipality has: of the given origins, or all. */
  countByMunicipality(
    municipalityId: string,
    sourceTypes?: readonly KnowledgeSourceType[],
  ): Promise<number>;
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
  /** Deletes the given items; ids of another municipality are left alone. */
  deleteMany(municipalityId: string, ids: string[]): Promise<void>;
  /** Deletes the items that came from one source (e.g. an upload). */
  deleteBySource(
    municipalityId: string,
    sourceType: KnowledgeSourceType,
    sourceId: string,
  ): Promise<void>;
}
