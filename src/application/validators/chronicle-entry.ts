import { z } from "zod";

export const createEntrySchema = z.object({
  title: z.string().min(1, "Název je povinný").max(200),
  content: z.string().optional(),
  year: z
    .number()
    .int()
    .min(1900)
    .max(new Date().getFullYear() + 1),
  period: z.string().max(100).optional(),
  sourceEventIds: z.array(z.string()).optional(),
});
export type CreateEntryInput = z.infer<typeof createEntrySchema>;

export const updateEntrySchema = z.object({
  title: z.string().min(1).max(200).optional(),
  content: z.string().optional(),
  year: z
    .number()
    .int()
    .min(1900)
    .max(new Date().getFullYear() + 1)
    .optional(),
  period: z.string().max(100).optional(),
  status: z.enum(["draft", "review", "approved", "published"]).optional(),
  generatingStatus: z.enum(["generating", "failed"]).nullable().optional(),
});
export type UpdateEntryInput = z.infer<typeof updateEntrySchema>;

export const generateDraftSchema = z
  .object({
    chronicleEntryId: z.string().optional(),
    year: z
      .number()
      .int()
      .min(1900)
      .max(new Date().getFullYear() + 1),
    period: z.string().max(100).optional(),
    knowledgeItemIds: z.array(z.string()).optional(),
    preparationId: z.string().optional(),
    instructions: z.string().max(1000).optional(),
    sectionIds: z.array(z.string()).optional(),
    uvodSubsections: z
      .array(z.enum(["world", "national", "regional", "elections"]))
      .optional(),
  })
  .refine(
    (data) =>
      (data.knowledgeItemIds && data.knowledgeItemIds.length > 0) ||
      data.preparationId,
    { message: "Vyberte položky nebo dokončete přípravu dat" },
  );
export type GenerateDraftInput = z.infer<typeof generateDraftSchema>;
