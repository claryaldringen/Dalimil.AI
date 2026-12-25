import { createEnv } from "@t3-oss/env-nextjs";
import { z } from "zod";

export const env = createEnv({
  server: {
    DATABASE_URL: z.string().url(),
    AUTH_SECRET: z.string().min(32),
    ANTHROPIC_API_KEY: z.string().optional(),
    OPENAI_API_KEY: z.string().optional(),
    CRON_SECRET: z.string().optional(),
    /** Where uploaded files are kept; outside the app on a server, so a deploy does not lose them. */
    UPLOAD_DIR: z.string().optional(),
    /** Payments are off unless both URL and key are set. */
    UCTARNA_URL: z.string().url().optional(),
    UCTARNA_API_KEY: z.string().optional(),
    UCTARNA_WEBHOOK_SECRET: z.string().optional(),
    /** Shown to users who hit a limit; optional. */
    SUPPORT_EMAIL: z.string().optional(),
    /** "1" in development: models are answered from files (docs/dev/simulated-models.md). */
    SIMULATE_MODELS: z.enum(["0", "1"]).optional(),
    GOOGLE_CLIENT_ID: z.string().optional(),
    GOOGLE_CLIENT_SECRET: z.string().optional(),
    BANKID_CLIENT_ID: z.string().optional(),
    BANKID_CLIENT_SECRET: z.string().optional(),
    EIDENTITA_CLIENT_ID: z.string().optional(),
    EIDENTITA_CLIENT_SECRET: z.string().optional(),
    CHRONICLE_GENERATION_ATTEMPTS: z.coerce
      .number()
      .int()
      .min(1)
      .max(5)
      .default(3),
    AI_CONCURRENCY_ANTHROPIC: z.coerce.number().int().min(1).max(20).default(5),
    AI_CONCURRENCY_OPENAI: z.coerce.number().int().min(1).max(20).default(8),
    AI_CONCURRENCY_DEFAULT: z.coerce.number().int().min(1).max(20).default(3),
  },
  client: {},
  runtimeEnv: {
    DATABASE_URL: process.env.DATABASE_URL,
    AUTH_SECRET: process.env.AUTH_SECRET,
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    CRON_SECRET: process.env.CRON_SECRET,
    UPLOAD_DIR: process.env.UPLOAD_DIR || undefined,
    UCTARNA_URL: process.env.UCTARNA_URL || undefined,
    UCTARNA_API_KEY: process.env.UCTARNA_API_KEY || undefined,
    UCTARNA_WEBHOOK_SECRET: process.env.UCTARNA_WEBHOOK_SECRET || undefined,
    SUPPORT_EMAIL: process.env.SUPPORT_EMAIL,
    SIMULATE_MODELS: process.env.SIMULATE_MODELS,
    GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
    BANKID_CLIENT_ID: process.env.BANKID_CLIENT_ID,
    BANKID_CLIENT_SECRET: process.env.BANKID_CLIENT_SECRET,
    EIDENTITA_CLIENT_ID: process.env.EIDENTITA_CLIENT_ID,
    EIDENTITA_CLIENT_SECRET: process.env.EIDENTITA_CLIENT_SECRET,
    CHRONICLE_GENERATION_ATTEMPTS: process.env.CHRONICLE_GENERATION_ATTEMPTS,
    AI_CONCURRENCY_ANTHROPIC: process.env.AI_CONCURRENCY_ANTHROPIC,
    AI_CONCURRENCY_OPENAI: process.env.AI_CONCURRENCY_OPENAI,
    AI_CONCURRENCY_DEFAULT: process.env.AI_CONCURRENCY_DEFAULT,
  },
});

/**
 * Get concurrency limit for a model based on its provider prefix.
 * Model IDs have format "provider:model-name" (e.g. "anthropic:claude-sonnet-4-20250514").
 */
export function getModelConcurrency(modelId: string): number {
  const provider = modelId.split(":")[0]?.toUpperCase();
  switch (provider) {
    case "ANTHROPIC":
      return env.AI_CONCURRENCY_ANTHROPIC;
    case "OPENAI":
      return env.AI_CONCURRENCY_OPENAI;
    default:
      return env.AI_CONCURRENCY_DEFAULT;
  }
}
