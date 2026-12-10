import type { KnowledgeItem } from "../entities";

export interface DocumentProcessorResult {
  documentType: string;
  items: Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">[];
}

export interface DocumentProcessingOptions {
  /**
   * The chronicle year the document is read for: the helper notes only
   * that year, and the items get `metadata.year`. Null before a chronicle
   * has a year.
   */
  year?: number | null;
  onProgress?: (current: number, total: number) => void;
}

export interface DocumentProcessorService {
  processDocument(
    modelId: string,
    text: string,
    fileName: string,
    municipalityId: string,
    uploadId: string,
    uploadedBy: string,
    options?: DocumentProcessingOptions,
  ): Promise<DocumentProcessorResult>;
}
