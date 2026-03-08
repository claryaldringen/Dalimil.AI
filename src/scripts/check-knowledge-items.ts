import { readFileSync } from "fs";
import { resolve } from "path";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import * as schema from "../infrastructure/database/schema";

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
  const [muni] = await db.select().from(schema.municipalities).limit(1);
  if (!muni) {
    console.error("No municipality found");
    process.exit(1);
  }

  console.log("Municipality:", muni.name, "| Model:", muni.aiModelId);
  console.log("Has style profile:", muni.chronicleStyleText ? "yes" : "no");
  console.log(
    "Style profile length:",
    muni.chronicleStyleText?.length ?? 0,
    "chars",
  );

  const items = await db
    .select()
    .from(schema.knowledgeItems)
    .where(eq(schema.knowledgeItems.municipalityId, muni.id));

  console.log("\nTotal knowledge items:", items.length);

  // Group by type
  const byType: Record<string, number> = {};
  for (const i of items) {
    byType[i.type] = (byType[i.type] || 0) + 1;
  }
  console.log("By type:", JSON.stringify(byType, null, 2));

  // Group by category
  const byCat: Record<string, number> = {};
  for (const i of items) {
    byCat[i.category || "null"] = (byCat[i.category || "null"] || 0) + 1;
  }
  console.log("By category:", JSON.stringify(byCat, null, 2));

  // Items with dates in 2024
  const items2024 = items.filter(
    (i) => i.date && i.date.getFullYear() === 2024,
  );
  console.log("\nItems with 2024 dates:", items2024.length);

  // Show all items
  console.log("\nAll items:");
  for (const i of items) {
    const dateStr = i.date ? i.date.toISOString().slice(0, 10) : "no-date";
    console.log(`  [${i.type}] ${dateStr} | ${i.title.slice(0, 100)}`);
  }

  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
