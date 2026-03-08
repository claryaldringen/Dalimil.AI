export interface FilteredNewsItem {
  title: string;
  summary: string;
  category: string;
  relevance: number;
  date: Date | null;
  sourceUrl: string;
}

export type NewsLevel = "svet" | "republika" | "kraj";

export interface NewsFilterService {
  filterAndSummarize(
    modelId: string,
    articles: {
      title: string;
      content: string | null;
      link: string;
      pubDate: Date | null;
    }[],
    municipalityName: string,
    municipalityRegion: string | null,
    newsLevel: NewsLevel,
  ): Promise<FilteredNewsItem[]>;
}
