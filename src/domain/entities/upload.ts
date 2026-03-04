export type UploadStatus = "processing" | "completed" | "failed";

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
  errorMessage: string | null;
  uploadedBy: string;
  createdAt: Date;
}
