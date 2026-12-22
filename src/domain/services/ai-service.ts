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

/** What every chapter call and the planning call start with (cached). */
export interface WritingPrefix {
  /** What the finished chronicle looks like (buildChronicleGuide). */
  guide: string;
  /** What the user gave for the year, with the shortening note when there is one. */
  materials: string;
  /** The municipality website's extracts for the year, with their note; "" when none. */
  website: string;
  municipalityContext: string | null;
  /** The year's public data, one block per source, downloaded for this writing. */
  publicData: string;
}

export interface WriteChapterInput extends WritingPrefix {
  /** Headings of the current text, e.g. ["# Úvod", "## Volby"]. */
  outline: string[];
  /** The whole chronicle text right now. */
  currentText: string;
  /** Heading of the chapter to write, without "#". */
  chapter: string;
  /** Heading level of the chapter (2 for a subchapter); default 1. */
  level?: number;
  /** The user's wishes, in Czech. */
  instructions?: string;
  /** Which chapter tells which of the year's matters (assignTopics). */
  topics?: ChapterTopic[];
}

/** One matter of the year and the one chapter that tells it whole. */
export interface ChapterTopic {
  /** A few Czech words naming the matter. */
  topic: string;
  /** Heading of its chapter, without "#". */
  chapter: string;
}

export interface AssignTopicsInput extends WritingPrefix {
  /** Headings of the chronicle's chapters ("#"), without "#". */
  chapters: string[];
  /** The whole chronicle text right now. */
  currentText: string;
  /** The user's wishes, in Czech. */
  instructions?: string;
}

export interface TopicAssignment {
  topics: ChapterTopic[];
}

export interface PlanChronicleInput extends WritingPrefix {
  outline: string[];
}

export interface ChroniclePlan {
  extraChapters: { name: string; reason: string; after: string | null }[];
  missing: { chapter: string; questions: string[] }[];
}

export interface ReviewChapterInput extends WritingPrefix {
  /** Heading of the chapter or section, without "#". */
  chapter: string;
  /** Its text as written, Markdown with its heading. */
  chapterText: string;
  /** The whole chronicle with the new text in place. */
  chronicleText: string;
  /** The user's wishes for this writing, in Czech. */
  instructions?: string;
  /** Facts the user told: true by definition. */
  facts?: string[];
  /** The year's matters as given to chapters; this chapter tells its own whole. */
  topics?: ChapterTopic[];
  /**
   * Which reading this is: the editor's ("edit": takes out what a chronicle
   * leaves out) or the reader's ("read": mistakes, and what the chapter's own
   * matters lack). Each is its own call, with its own fixes.
   */
  pass: ReviewPass;
  /**
   * For the reader: what the editor has just taken out of the chapter (the
   * passages as they stood) and the questions the editor asks the user – not
   * to be put back and not to be asked again.
   */
  edited?: { cut: string[]; asked: string[] };
}

export type ReviewPass = "edit" | "read";

export interface ResearchYearInput {
  municipalityName: string;
  district: string | null;
  region: string | null;
  year: number;
  /** Titles of what the chronicler already has for the year. */
  known: string[];
  /** Hosts already read (the municipality's website): not searched again. */
  excludeHosts: string[];
}

/** A fact found on the internet, with the page that states it. */
export interface ResearchedFact {
  title: string;
  content: string;
  category: string;
  /** YYYY-MM-DD, or null when the page gives no day. */
  date: string | null;
  url: string;
}

export interface YearResearch {
  facts: ResearchedFact[];
}

export interface ReviewFix {
  quote: string;
  replacement: string;
  reason: string;
}

export interface ReviewQuestion {
  quote: string;
  question: string;
}

export interface ChapterReview {
  fixes: ReviewFix[];
  questions: ReviewQuestion[];
}

/** A fix of the reader of the whole chronicle: a passage of one chapter. */
export interface ChronicleReadFix extends ReviewFix {
  /** Heading of the chapter the passage is in, without "#". */
  chapter: string;
}

export interface ReadChronicleInput extends WritingPrefix {
  /** The whole chronicle as written. */
  chronicleText: string;
  /** Headings of the chapters it may change, without "#". */
  chapters: string[];
  /** The user's wishes for this writing, in Czech. */
  instructions?: string;
  /** Which chapter was to tell which matter (assignTopics). */
  topics?: ChapterTopic[];
}

export interface ChronicleRead {
  fixes: ChronicleReadFix[];
}

export interface AiService {
  streamSectionDraft(
    modelId: string,
    input: GenerateSectionInput,
  ): {
    textStream: AsyncIterable<string>;
    finalResult: Promise<GenerateDraftResult>;
  };

  /** Writes one chapter from all materials (the materials are cached). */
  streamChapter(
    modelId: string,
    input: WriteChapterInput,
    abortSignal?: AbortSignal,
  ): {
    textStream: AsyncIterable<string>;
    finalResult: Promise<GenerateDraftResult>;
  };

  /** Proposes extra chapters for the year and the missing information. */
  planChronicle(
    modelId: string,
    input: PlanChronicleInput,
    abortSignal?: AbortSignal,
  ): Promise<ChroniclePlan>;

  /** Gives each of the year's matters to the one chapter that tells it. */
  assignTopics(
    modelId: string,
    input: AssignTopicsInput,
    abortSignal?: AbortSignal,
  ): Promise<TopicAssignment>;

  /** A second reader finds fixable mistakes and questions in a new chapter. */
  reviewChapter(
    modelId: string,
    input: ReviewChapterInput,
    abortSignal?: AbortSignal,
  ): Promise<ChapterReview>;

  /**
   * Looks up on the internet what was published about the municipality in
   * the year, outside its own website.
   */
  researchYear(
    modelId: string,
    input: ResearchYearInput,
    abortSignal?: AbortSignal,
  ): Promise<YearResearch>;

  /** Reads the finished chronicle as a whole (what chapters repeat). */
  readChronicle(
    modelId: string,
    input: ReadChronicleInput,
    abortSignal?: AbortSignal,
  ): Promise<ChronicleRead>;
}
