import { generateText } from "ai";
import { z } from "zod";
import { registry } from "./provider-registry";
import { buildNewsFilterPrompt } from "./prompts/filter-news";
import { EVENT_CATEGORIES } from "@/domain/value-objects/event-category";
import type {
  NewsFilterService,
  FilteredNewsItem,
  NewsLevel,
} from "@/domain/services/news-filter-service";

const newsFilterSchema = z.object({
  selectedArticles: z.array(
    z.object({
      originalIndex: z.number(),
      summary: z.string(),
      category: z.enum(EVENT_CATEGORIES),
      relevance: z.number().min(0).max(1),
    }),
  ),
});

function extractJson(text: string): unknown {
  // Try to find JSON in code blocks or raw text
  const codeBlockMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (codeBlockMatch) {
    return JSON.parse(codeBlockMatch[1].trim());
  }
  // Try to find a JSON object directly
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    return JSON.parse(jsonMatch[0]);
  }
  throw new Error("No JSON found in response");
}

export class NewsFilterServiceImpl implements NewsFilterService {
  async filterAndSummarize(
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
  ): Promise<FilteredNewsItem[]> {
    if (articles.length === 0) return [];

    const prompt = buildNewsFilterPrompt(
      articles,
      municipalityName,
      municipalityRegion,
      newsLevel,
    );

    const jsonInstruction = `\n\nOdpověz POUZE platným JSON objektem v tomto formátu (bez dalšího textu):
{"selectedArticles": [{"originalIndex": 1, "summary": "...", "category": "ostatni", "relevance": 0.8}]}
Povolené kategorie: ${EVENT_CATEGORIES.join(", ")}
Pokud žádný článek není dostatečně významný, vrať: {"selectedArticles": []}`;

    const { text } = await generateText({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: registry.languageModel(modelId as any),
      prompt: prompt + jsonInstruction,
      maxOutputTokens: 4096,
    });

    const parsed = newsFilterSchema.parse(extractJson(text));

    return parsed.selectedArticles
      .filter((s) => s.originalIndex >= 1 && s.originalIndex <= articles.length)
      .map((s) => {
        const article = articles[s.originalIndex - 1];
        return {
          title: article.title,
          summary: s.summary,
          category: s.category,
          relevance: s.relevance,
          date: article.pubDate,
          sourceUrl: article.link,
        };
      });
  }
}
