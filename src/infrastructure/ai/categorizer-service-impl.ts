import { generateObject } from "ai";
import { z } from "zod";
import { registry } from "./provider-registry";
import { buildCategorizationPrompt } from "./prompts/categorize-events";
import { EVENT_CATEGORIES } from "@/domain/value-objects/event-category";
import type { CategorizerService } from "@/domain/services/categorizer-service";
import type { EventCategory } from "@/domain/value-objects/event-category";

const BATCH_SIZE = 20;

export class CategorizerServiceImpl implements CategorizerService {
  async categorize(
    modelId: string,
    items: { title: string; description: string | null }[],
  ): Promise<EventCategory[]> {
    if (items.length === 0) return [];

    const results: EventCategory[] = [];

    for (let i = 0; i < items.length; i += BATCH_SIZE) {
      const batch = items.slice(i, i + BATCH_SIZE);
      const prompt = buildCategorizationPrompt(batch);

      const { object } = await generateObject({
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        model: registry.languageModel(modelId as any),
        prompt,
        schema: z.object({
          categories: z.array(z.enum(EVENT_CATEGORIES)),
        }),
      });

      results.push(...object.categories);
    }

    return results;
  }
}
