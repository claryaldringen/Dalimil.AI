export interface GenerateDraftInput {
  municipalityName: string;
  year: number;
  period: string | null;
  knowledgeItems: {
    title: string;
    content: string | null;
    type: string;
    date: Date | null;
    category: string | null;
  }[];
  existingContent?: string;
  instructions?: string;
}

export interface GenerateDraftResult {
  content: string;
  tokensUsed: number;
  model: string;
  durationMs: number;
}

export interface AiService {
  generateDraft(
    modelId: string,
    input: GenerateDraftInput,
  ): Promise<GenerateDraftResult>;

  streamDraft(
    modelId: string,
    input: GenerateDraftInput,
  ): AsyncIterable<string>;
}
