/**
 * Test chronicle generation against reference kronika_2024.md.
 *
 * Generates a chronicle for 2024 using available knowledge items,
 * compares section structure with the reference, and saves output.
 *
 * Usage: npx tsx src/scripts/test-chronicle-generation.ts
 */
import { readFileSync, writeFileSync } from "fs";
import { resolve } from "path";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import * as schema from "../infrastructure/database/schema";
import { AiServiceImpl } from "../infrastructure/ai/ai-service-impl";
import type { GenerateDraftInput } from "../domain/services/ai-service";

// Load env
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

/** Extract top-level and second-level headings from markdown */
function extractSections(md: string): string[] {
  const lines = md.split("\n");
  const sections: string[] = [];
  for (const line of lines) {
    const match = line.match(/^(#{1,2})\s+(.+)/);
    if (match) {
      const level = match[1].length;
      const title = match[2].trim();
      sections.push(`${"#".repeat(level)} ${title}`);
    }
  }
  return sections;
}

/** Compare two section lists */
function compareSections(
  reference: string[],
  generated: string[],
): {
  matched: string[];
  missing: string[];
  extra: string[];
  orderScore: number;
} {
  const refNorm = reference.map((s) => s.toLowerCase());
  const genNorm = generated.map((s) => s.toLowerCase());

  const matched: string[] = [];
  const missing: string[] = [];

  for (let i = 0; i < reference.length; i++) {
    if (
      genNorm.some((g) =>
        g.includes(refNorm[i].replace(/^#+\s*/, "").slice(0, 15)),
      )
    ) {
      matched.push(reference[i]);
    } else {
      missing.push(reference[i]);
    }
  }

  const extra: string[] = [];
  for (let i = 0; i < generated.length; i++) {
    const genTitle = genNorm[i].replace(/^#+\s*/, "").slice(0, 15);
    if (!refNorm.some((r) => r.includes(genTitle))) {
      extra.push(generated[i]);
    }
  }

  // Order score: how many matched sections are in the right relative order
  let orderScore = 0;
  if (matched.length > 1) {
    let correctOrder = 0;
    for (let i = 1; i < matched.length; i++) {
      const prevIdx = genNorm.findIndex((g) =>
        g.includes(
          matched[i - 1]
            .toLowerCase()
            .replace(/^#+\s*/, "")
            .slice(0, 15),
        ),
      );
      const currIdx = genNorm.findIndex((g) =>
        g.includes(
          matched[i]
            .toLowerCase()
            .replace(/^#+\s*/, "")
            .slice(0, 15),
        ),
      );
      if (prevIdx < currIdx) correctOrder++;
    }
    orderScore = Math.round((correctOrder / (matched.length - 1)) * 100);
  }

  return { matched, missing, extra, orderScore };
}

async function main() {
  // Load reference chronicle
  const referenceMd = readFileSync(
    resolve(process.cwd(), "kronika_2024.md"),
    "utf-8",
  );
  const referenceSections = extractSections(referenceMd);

  console.log("=== REFERENCE SECTIONS ===");
  for (const s of referenceSections) console.log(`  ${s}`);

  // Get municipality
  const [muni] = await db.select().from(schema.municipalities).limit(1);
  if (!muni) {
    console.error("No municipality found");
    process.exit(1);
  }

  const modelId = muni.aiModelId ?? "anthropic:claude-sonnet-4-20250514";
  console.log(`\nMunicipality: ${muni.name} | Model: ${modelId}`);

  // Get knowledge items for 2024
  const allItems = await db
    .select()
    .from(schema.knowledgeItems)
    .where(eq(schema.knowledgeItems.municipalityId, muni.id));

  // Use items that have 2024 dates or no date
  const relevantItems = allItems.filter((i) => {
    if (!i.date) return true;
    return i.date.getFullYear() === 2024;
  });

  console.log(
    `Knowledge items used: ${relevantItems.length} (of ${allItems.length} total)`,
  );

  // Build generation input
  const input: GenerateDraftInput = {
    municipalityName: muni.name,
    year: 2024,
    period: null,
    knowledgeItems: relevantItems.map((item) => ({
      title: item.title,
      content: item.content,
      type: item.type,
      date: item.date,
      category: item.category,
    })),
    styleReference: muni.chronicleStyleText ?? undefined,
  };

  console.log("\nGenerating chronicle...");
  const startTime = Date.now();
  const result = await aiService.generateDraft(modelId, input);
  const duration = ((Date.now() - startTime) / 1000).toFixed(1);

  console.log(
    `\nGeneration complete: ${result.content.length} chars, ${result.tokensUsed} tokens, ${duration}s`,
  );

  // Save generated output
  const outputPath = resolve(process.cwd(), "kronika_2024_generated.md");
  writeFileSync(outputPath, result.content, "utf-8");
  console.log(`Saved to: ${outputPath}`);

  // Compare sections
  const generatedSections = extractSections(result.content);
  console.log("\n=== GENERATED SECTIONS ===");
  for (const s of generatedSections) console.log(`  ${s}`);

  const comparison = compareSections(referenceSections, generatedSections);

  console.log("\n=== COMPARISON ===");
  console.log(
    `Matched: ${comparison.matched.length}/${referenceSections.length}`,
  );
  for (const s of comparison.matched) console.log(`  ✓ ${s}`);

  if (comparison.missing.length > 0) {
    console.log(`\nMissing: ${comparison.missing.length}`);
    for (const s of comparison.missing) console.log(`  ✗ ${s}`);
  }

  if (comparison.extra.length > 0) {
    console.log(`\nExtra (not in reference): ${comparison.extra.length}`);
    for (const s of comparison.extra) console.log(`  + ${s}`);
  }

  console.log(`\nOrder score: ${comparison.orderScore}%`);

  // Character-level similarity (rough)
  const refLength = referenceMd.length;
  const genLength = result.content.length;
  const lengthRatio = Math.round(
    (Math.min(refLength, genLength) / Math.max(refLength, genLength)) * 100,
  );
  console.log(
    `Length: reference=${refLength} chars, generated=${genLength} chars (${lengthRatio}% ratio)`,
  );

  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
