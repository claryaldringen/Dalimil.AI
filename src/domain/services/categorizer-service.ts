import type { EventCategory } from "../value-objects/event-category";

export interface CategorizerService {
  categorize(
    modelId: string,
    items: { title: string; description: string | null }[],
  ): Promise<EventCategory[]>;
}
