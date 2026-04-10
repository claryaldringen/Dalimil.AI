import type { ChronicleEntry } from "../entities";
import type { EntryStatus } from "../value-objects";

export interface ChronicleEntryRepository {
  findById(id: string): Promise<ChronicleEntry | null>;
  findByMunicipality(
    municipalityId: string,
    filters?: { year?: number; status?: EntryStatus },
  ): Promise<ChronicleEntry[]>;
  create(
    entry: Omit<ChronicleEntry, "id" | "createdAt" | "updatedAt">,
  ): Promise<ChronicleEntry>;
  update(id: string, data: Partial<ChronicleEntry>): Promise<ChronicleEntry>;
  /** Atomically set generatingStatus only if it is not already 'generating'. Returns true if claimed. */
  claimGenerating(id: string): Promise<boolean>;
  delete(id: string): Promise<void>;
  linkSourceEvents(entryId: string, eventIds: string[]): Promise<void>;
  unlinkSourceEvents(entryId: string, eventIds: string[]): Promise<void>;
  getSourceEventIds(entryId: string): Promise<string[]>;
  linkKnowledgeItems(entryId: string, itemIds: string[]): Promise<void>;
  unlinkKnowledgeItems(entryId: string, itemIds: string[]): Promise<void>;
  getKnowledgeItemIds(entryId: string): Promise<string[]>;
}
