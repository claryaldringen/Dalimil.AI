import { z } from "zod";
import { KNOWLEDGE_ITEM_TYPES } from "@/domain/value-objects/knowledge-item-type";

export const createKnowledgeItemSchema = z.object({
  title: z.string().min(1, "Název je povinný").max(200),
  content: z.string().max(10000).optional(),
  type: z.enum(KNOWLEDGE_ITEM_TYPES),
  category: z.string().max(50).optional(),
  date: z.string().date().optional(),
  dateEnd: z.string().date().optional(),
});

export type CreateKnowledgeItemInput = z.infer<
  typeof createKnowledgeItemSchema
>;
