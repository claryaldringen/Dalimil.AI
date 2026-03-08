export interface CouncilMember {
  name: string;
  role: string | null;
  party: string | null;
  contact: string | null;
}

export interface CouncilExtractionResult {
  members: CouncilMember[];
  rawText: string;
}

export interface CouncilExtractorService {
  extractCouncil(
    modelId: string,
    html: string,
    pageUrl: string,
  ): Promise<CouncilExtractionResult>;
}
