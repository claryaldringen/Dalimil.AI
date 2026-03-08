import type { KnowledgeItem } from "../entities";

export interface DocumentProcessorResult {
  documentType: string;
  items: Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">[];
}

export interface DocumentProcessorService {
  processDocument(
    modelId: string,
    text: string,
    fileName: string,
    municipalityId: string,
    uploadId: string,
    uploadedBy: string,
    onProgress?: (current: number, total: number) => void,
  ): Promise<DocumentProcessorResult>;
}
