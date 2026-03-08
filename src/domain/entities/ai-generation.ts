export interface AiGeneration {
  id: string;
  municipalityId: string;
  chronicleEntryId: string | null;
  prompt: string;
  response: string;
  tokensUsed: number;
  model: string;
  durationMs: number;
  createdBy: string;
  createdAt: Date;
}
