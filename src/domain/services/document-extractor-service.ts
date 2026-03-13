export interface DocumentExtractorService {
  extractText(
    file: Buffer,
    mimeType: string,
    modelId?: string,
  ): Promise<{ text: string; method: "parse" | "ocr" | "vision" }>;

  /**
   * Extract HTML from a document, preserving heading structure.
   * Returns null if the format doesn't support structured extraction.
   */
  extractHtml(file: Buffer, mimeType: string): Promise<string | null>;

  supportsMimeType(mimeType: string): boolean;
}
