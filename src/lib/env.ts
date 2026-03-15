import { createEnv } from "@t3-oss/env-nextjs";
import { z } from "zod";

export const env = createEnv({
  server: {
    DATABASE_URL: z.string().url(),
    AUTH_SECRET: z.string().min(32),
    ANTHROPIC_API_KEY: z.string().optional(),
    OPENAI_API_KEY: z.string().optional(),
    CRON_SECRET: z.string().optional(),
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
  },
  client: {},
  runtimeEnv: {
    DATABASE_URL: process.env.DATABASE_URL,
    AUTH_SECRET: process.env.AUTH_SECRET,
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    CRON_SECRET: process.env.CRON_SECRET,
    GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
    BANKID_CLIENT_ID: process.env.BANKID_CLIENT_ID,
    BANKID_CLIENT_SECRET: process.env.BANKID_CLIENT_SECRET,
    EIDENTITA_CLIENT_ID: process.env.EIDENTITA_CLIENT_ID,
    EIDENTITA_CLIENT_SECRET: process.env.EIDENTITA_CLIENT_SECRET,
    CHRONICLE_GENERATION_ATTEMPTS: process.env.CHRONICLE_GENERATION_ATTEMPTS,
  },
});
