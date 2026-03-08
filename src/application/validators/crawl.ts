import { z } from "zod";

export const startCrawlSchema = z.object({
  maxDepth: z.number().int().min(1).max(5).default(3),
  maxPages: z.number().int().min(10).max(500).default(200),
});

export type StartCrawlInput = z.infer<typeof startCrawlSchema>;
