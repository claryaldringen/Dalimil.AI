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
  // Get municipality and style profile
  const [muni] = await db.select().from(schema.municipalities).limit(1);
  if (!muni) {
    console.error("No municipality found");
    process.exit(1);
  }

  console.log("=== STYLE PROFILE ===");
  console.log(muni.chronicleStyleText?.slice(0, 2000) ?? "NONE");
  console.log("\n");

  // Get document_excerpt items
  const excerpts = await db
    .select()
    .from(schema.knowledgeItems)
    .where(eq(schema.knowledgeItems.type, "document_excerpt"));

  console.log("=== DOCUMENT EXCERPTS ===");
  for (const e of excerpts) {
    console.log(`Title: ${e.title}`);
    console.log(`Content length: ${e.content?.length ?? 0} chars`);
    console.log(`Content preview: ${e.content?.slice(0, 500) ?? "NONE"}`);
    console.log("---");
  }

  // Get 2024-dated items with content
  const allItems = await db
    .select()
    .from(schema.knowledgeItems)
    .where(eq(schema.knowledgeItems.municipalityId, muni.id));

  const items2024 = allItems.filter(
    (i) => i.date && i.date.getFullYear() === 2024,
  );

  console.log("\n=== 2024 ITEMS WITH CONTENT ===");
  for (const i of items2024) {
    console.log(`[${i.date?.toISOString().slice(0, 10)}] ${i.title}`);
    console.log(`  Content: ${i.content?.slice(0, 200) ?? "NONE"}`);
    console.log("");
  }

  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
