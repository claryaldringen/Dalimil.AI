export type UploadStatus = "processing" | "completed" | "failed";

/**
 * The document type of an upload that became the municipality's template: an
 * older chronicle, whose materials were removed.
 */
export const OLDER_CHRONICLE_DOCUMENT_TYPE = "older_chronicle";
export type UploadProcessingStep = "extracting" | "analyzing" | "saving";

export interface Upload {
  id: string;
  municipalityId: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  storagePath: string;
  status: UploadStatus;
  documentType: string | null;
  extractedText: string | null;
  itemsCreated: number;
  processingStep: UploadProcessingStep | null;
  processingDetail: string | null;
  errorMessage: string | null;
  uploadedBy: string;
  createdAt: Date;
}
