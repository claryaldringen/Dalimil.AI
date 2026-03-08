export interface StyleProfileExtractProgress {
  step: "analyzing" | "merging";
  detail: string | null;
}

export interface StyleProfileService {
  extractStyleProfile(
    modelId: string,
    text: string,
    onProgress?: (progress: StyleProfileExtractProgress) => void,
  ): Promise<string>;
}
