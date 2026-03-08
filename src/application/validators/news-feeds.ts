import { z } from "zod";

const feedOverrideSchema = z
  .object({
    add: z.array(z.string().url()).optional(),
    remove: z.array(z.string().url()).optional(),
  })
  .optional();

export const rssNewsConfigSchema = z.object({
  feedOverrides: z
    .object({
      svet: feedOverrideSchema,
      republika: feedOverrideSchema,
      kraj: feedOverrideSchema,
    })
    .optional(),
  disabledLevels: z.array(z.enum(["svet", "republika", "kraj"])).optional(),
  maxArticlesPerFetch: z.number().int().min(1).max(200).optional(),
});

export type RssNewsConfig = z.infer<typeof rssNewsConfigSchema>;
