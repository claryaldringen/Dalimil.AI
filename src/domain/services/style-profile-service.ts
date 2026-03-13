export interface StyleProfileExtractProgress {
  step: "analyzing" | "merging" | "sections";
  detail: string | null;
}

export interface StyleProfileService {
  extractStyleProfile(
    modelId: string,
    text: string,
    onProgress?: (progress: StyleProfileExtractProgress) => void,
    /** HTML from DOCX for heading-based section tree extraction. */
    html?: string | null,
    /** Original PDF buffer for outline-based section tree extraction. */
    pdfBuffer?: Buffer | null,
  ): Promise<string>;
}
