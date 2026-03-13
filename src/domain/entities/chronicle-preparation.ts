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

export interface ChroniclePreparation {
  id: string;
  municipalityId: string;
  year: number;
  userId: string;
  sectionCoverage: SectionCoverage | null;
  chatHistory: unknown[] | null;
  status: "in_progress" | "ready" | "generating" | "completed";
  createdAt: Date;
  updatedAt: Date;
}
