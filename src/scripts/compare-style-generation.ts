/**
 * Compare chronicle generation with and without a style profile.
 *
 * Usage: npx tsx src/scripts/compare-style-generation.ts
 *
 * Generates two draft entries (with and without the style profile)
 * using a few sample knowledge items, then prints both for comparison.
 */
import { readFileSync } from "fs";
import { resolve } from "path";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq, desc } from "drizzle-orm";
import * as schema from "../infrastructure/database/schema";
import { AiServiceImpl } from "../infrastructure/ai/ai-service-impl";
import type { GenerateDraftInput } from "../domain/services/ai-service";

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
const aiService = new AiServiceImpl();

async function main() {
  // Get municipality
  const [municipality] = await db.select().from(schema.municipalities).limit(1);
  if (!municipality) {
    console.error("No municipality found");
    process.exit(1);
  }

  const modelId =
    municipality.aiModelId ?? "anthropic:claude-sonnet-4-20250514";

  if (!municipality.chronicleStyleText) {
    console.error("No style profile found. Upload a style reference first.");
    process.exit(1);
  }

  // Get a few recent knowledge items for the test
  const items = await db
    .select()
    .from(schema.knowledgeItems)
    .where(eq(schema.knowledgeItems.municipalityId, municipality.id))
    .orderBy(desc(schema.knowledgeItems.createdAt))
    .limit(5);

  if (items.length === 0) {
    console.error("No knowledge items found.");
    process.exit(1);
  }

  const baseInput: Omit<GenerateDraftInput, "styleReference"> = {
    municipalityName: municipality.name,
    year: new Date().getFullYear(),
    period: null,
    knowledgeItems: items.map((item) => ({
      title: item.title,
      content: item.content,
      type: item.type,
      date: item.date,
      category: item.category,
    })),
  };

  console.log(`Municipality: ${municipality.name}`);
  console.log(`Model: ${modelId}`);
  console.log(`Knowledge items: ${items.length}`);
  console.log("=".repeat(80));

  // Generate WITHOUT style profile
  console.log("\n📝 Generating WITHOUT style profile...\n");
  const withoutStyle = await aiService.generateDraft(modelId, {
    ...baseInput,
  });
  console.log(withoutStyle.content);
  console.log(
    `\n(${withoutStyle.tokensUsed} tokens, ${withoutStyle.durationMs}ms)`,
  );

  console.log("\n" + "=".repeat(80));

  // Generate WITH style profile
  console.log("\n🎨 Generating WITH style profile...\n");
  const withStyle = await aiService.generateDraft(modelId, {
    ...baseInput,
    styleReference: municipality.chronicleStyleText,
  });
  console.log(withStyle.content);
  console.log(`\n(${withStyle.tokensUsed} tokens, ${withStyle.durationMs}ms)`);

  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
