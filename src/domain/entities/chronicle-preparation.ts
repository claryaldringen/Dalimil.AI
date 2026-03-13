export interface SectionCoverageItem {
  id: string;
  name: string;
  status: "complete" | "partial" | "empty";
  itemCount: number;
  structuredData?: unknown;
}

export interface SectionCoverage {
  sections: SectionCoverageItem[];
}

export interface CuratedItem {
  itemId: string;
  cleanedContent: string;
  relevanceNote: string;
}

export interface CuratedSection {
  sectionId: string;
  selectedItems: CuratedItem[];
  missingDataWarnings: string[];
}

export interface CuratedData {
  sections: CuratedSection[];
  curatedAt: string;
  itemsHash: string;
}

export interface ChroniclePreparation {
  id: string;
  municipalityId: string;
  year: number;
  userId: string;
  sectionCoverage: SectionCoverage | null;
  chatHistory: unknown[] | null;
  curatedData: CuratedData | null;
  status: "in_progress" | "ready" | "generating" | "completed";
  createdAt: Date;
  updatedAt: Date;
}
