import { z } from "zod";

export const createSourceEventSchema = z.object({
  title: z.string().min(1, "Název je povinný").max(200),
  description: z.string().max(2000).optional(),
  category: z.string().max(100).optional(),
  eventDate: z.coerce.date(),
});
export type CreateSourceEventInput = z.infer<typeof createSourceEventSchema>;

export const updateSourceEventSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  description: z.string().max(2000).optional(),
  category: z.string().max(100).optional(),
  eventDate: z.coerce.date().optional(),
});
export type UpdateSourceEventInput = z.infer<typeof updateSourceEventSchema>;
