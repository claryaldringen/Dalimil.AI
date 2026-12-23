import { readFileSync } from "fs";
import { resolve } from "path";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import { generateText } from "ai";
import { PDFParse } from "pdf-parse";
import * as schema from "../infrastructure/database/schema";
import { registry } from "../infrastructure/ai/provider-registry";
import { usageRecorded } from "../infrastructure/ai/usage-middleware";
import { buildStyleProfilePrompt } from "../infrastructure/ai/prompts/extract-style-profile";
import { resolveWritingModelId } from "../lib/ai-models";
import { withUsageScope } from "../lib/usage-scope";

if (!process.env.DATABASE_URL) {
  try {
    const envPath = resolve(process.cwd(), ".env.local");
    const envContent = readFileSync(envPath, "utf-8");
    for (const line of envContent.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIndex = trimmed.indexOf("=");
      if (eqIndex === -1) continue;
      const key = trimmed.slice(0, eqIndex);
      const value = trimmed.slice(eqIndex + 1);
      if (!process.env[key]) {
        process.env[key] = value;
      }
    }
  } catch {
    // ignore
  }
}

const db = drizzle(process.env.DATABASE_URL!, { schema });

async function main() {
  // Get municipality and its model
  const [municipality] = await db.select().from(schema.municipalities).limit(1);
  if (!municipality) {
    console.error("No municipality found");
    process.exit(1);
  }

  const modelId = resolveWritingModelId(municipality.aiModelId);

  // Extract text from the uploaded PDF
  const file = readFileSync(
    ".uploads/63b257fc-3616-49d6-a3cd-9e6c70103f20.pdf",
  );
  const parser = new PDFParse({ data: new Uint8Array(file) });
  const result = await parser.getText();
  await parser.destroy();

  console.log(`Extracted ${result.text.length} chars from PDF`);
  console.log(`Using model: ${modelId}`);
  console.log("Extracting style profile...");

  const truncatedText =
    result.text.length > 20000 ? result.text.slice(0, 20000) : result.text;

  const aiResult = await withUsageScope(
    {
      userId: null,
      municipalityId: municipality.id,
      chronicleEntryId: null,
      purpose: "template",
    },
    () =>
      generateText({
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        model: registry.languageModel(modelId as any),
        prompt: buildStyleProfilePrompt(truncatedText),
      }),
  );

  const styleProfile = aiResult.text;
  console.log(`\nStyle profile (${styleProfile.length} chars):\n`);
  console.log(styleProfile);

  // Save to DB
  await db
    .update(schema.municipalities)
    .set({ chronicleStyleText: styleProfile })
    .where(eq(schema.municipalities.id, municipality.id));

  console.log(`\nSaved style profile for "${municipality.name}"`);
  // The call's usage row is written after it.
  await usageRecorded();
  process.exit(0);
}

main().catch(async (err) => {
  console.error(err);
  await usageRecorded();
  process.exit(1);
});
