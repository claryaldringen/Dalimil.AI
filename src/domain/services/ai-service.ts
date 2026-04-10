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
    tags?: string[];
    metadata?: Record<string, unknown> | null;
  }[];
  styleReference?: string;
  existingContent?: string;
  instructions?: string;
}

export interface GenerateSectionInput {
  municipalityName: string;
  year: number;
  period: string | null;
  sectionName: string;
  sectionDescription: string;
  items: {
    title: string;
    content: string | null;
    type: string;
    date: Date | string | null;
    category: string | null;
  }[];
  municipalityContext?: string | null;
  styleReference?: string;
  instructions?: string;
  /** Per-section exemplars from the source chronicle. */
  sectionExemplars?: { quote: string; purpose: string }[];
  /** Characteristic phrases for this section. */
  sectionTypicalPhrases?: string[];
  /** Length guidance for this section. */
  sectionLengthGuidance?: string;
  /** When true, instruct the model to organize content chronologically by months. */
  organizeByMonths?: boolean;
}

export interface GenerateDraftResult {
  content: string;
  tokensUsed: number;
  model: string;
  durationMs: number;
}

export interface StreamDraftCallbacks {
  onChunk: (text: string) => void;
  onDone: (result: GenerateDraftResult) => void;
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

  streamDraftWithUsage(
    modelId: string,
    input: GenerateDraftInput,
  ): {
    textStream: AsyncIterable<string>;
    finalResult: Promise<GenerateDraftResult>;
  };

  streamSectionDraft(
    modelId: string,
    input: GenerateSectionInput,
  ): {
    textStream: AsyncIterable<string>;
    finalResult: Promise<GenerateDraftResult>;
  };
}
