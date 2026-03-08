import { generateObject } from "ai";
import { z } from "zod";
import { registry } from "./provider-registry";
import { buildCouncilExtractionPrompt } from "./prompts/extract-council";
import type {
  CouncilExtractorService,
  CouncilExtractionResult,
} from "@/domain/services/council-extractor-service";

const MAX_TEXT_LENGTH = 8000;

const councilSchema = z.object({
  members: z.array(
    z.object({
      name: z.string(),
      role: z.string().nullable(),
      party: z.string().nullable(),
      contact: z.string().nullable(),
    }),
  ),
  rawText: z.string(),
});

export class CouncilExtractorServiceImpl implements CouncilExtractorService {
  async extractCouncil(
    modelId: string,
    html: string,
    pageUrl: string,
  ): Promise<CouncilExtractionResult> {
    const cleanText = this.preprocessHtml(html);
    const prompt = buildCouncilExtractionPrompt(cleanText, pageUrl);

    const { object } = await generateObject({
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      model: registry.languageModel(modelId as any),
      prompt,
      schema: councilSchema,
    });

    return object;
  }

  private preprocessHtml(html: string): string {
    let text = html;

    // Remove script, style, nav, header, footer tags and their content
    text = text.replace(
      /<(script|style|nav|header|footer)\b[^>]*>[\s\S]*?<\/\1>/gi,
      "",
    );

    // Remove all HTML tags
    text = text.replace(/<[^>]+>/g, " ");

    // Decode common HTML entities
    text = text
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"');

    // Collapse whitespace
    text = text.replace(/\s+/g, " ").trim();

    // Truncate to max length
    if (text.length > MAX_TEXT_LENGTH) {
      text = text.slice(0, MAX_TEXT_LENGTH);
    }

    return text;
  }
}
