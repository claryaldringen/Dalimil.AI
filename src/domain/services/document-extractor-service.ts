export interface DocumentExtractorService {
  extractText(
    file: Buffer,
    mimeType: string,
    modelId?: string,
  ): Promise<{ text: string; method: "parse" | "ocr" | "vision" }>;
  supportsMimeType(mimeType: string): boolean;
}
