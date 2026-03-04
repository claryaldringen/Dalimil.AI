import type { KnowledgeItem } from "../entities";

export interface SourceAdapterMeta {
  id: string;
  name: string;
  description: string;
  supportsScheduled: boolean;
  supportsOnDemand: boolean;
  requiresConfig: boolean;
}

export interface SourceAdapter extends SourceAdapterMeta {
  fetch(
    municipalityId: string,
    config: Record<string, unknown>,
    since?: Date,
  ): Promise<Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">[]>;
  validate(config: Record<string, unknown>): Promise<boolean>;
}
