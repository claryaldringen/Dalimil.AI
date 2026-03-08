export interface ExtractedItem {
  title: string;
  description: string | null;
  date: Date | null;
  sourceUrl: string;
  type: string | null;
}

export interface ContentExtractorService {
  extractItems(html: string, pageUrl: string): ExtractedItem[];
  parseCzechDate(text: string): Date | null;
}
