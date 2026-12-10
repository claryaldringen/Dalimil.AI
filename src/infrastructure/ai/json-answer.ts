import type { z } from "zod";

/** The message of every failure; the reason is in `cause`. */
const UNREADABLE = "Odpověď modelu se nepodařilo přečíst.";

/**
 * The JSON object a model answered with in plain text, validated by `schema`
 * (its output, transforms applied). A surrounding ```json fence and any text
 * around the outermost {…} are ignored. Throws when there is no object, the
 * JSON is broken or the schema rejects it.
 *
 * Used instead of the provider's structured output where that would change
 * the request before the cached materials (AiServiceImpl).
 */
export function parseJsonAnswer<T>(text: string, schema: z.ZodType<T>): T {
  const unfenced = text
    .trim()
    .replace(/^```(?:json)?[^\S\n]*\n([\s\S]*?)\n?```$/i, "$1");
  const start = unfenced.indexOf("{");
  const end = unfenced.lastIndexOf("}");
  if (start === -1 || end < start) {
    throw new Error(UNREADABLE, {
      cause: new Error(`No JSON object in: ${text.slice(0, 200)}`),
    });
  }
  let value: unknown;
  try {
    value = JSON.parse(unfenced.slice(start, end + 1));
  } catch (cause) {
    throw new Error(UNREADABLE, { cause });
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new Error(UNREADABLE, { cause: parsed.error });
  return parsed.data;
}
