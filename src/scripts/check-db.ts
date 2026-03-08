import { readFileSync } from "fs";
import { resolve } from "path";
import { drizzle } from "drizzle-orm/node-postgres";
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
  const uploads = await db.select().from(schema.uploads);
  console.log("\n=== UPLOADS ===");
  for (const u of uploads) {
    console.log(
      `- ${u.fileName} | status: ${u.status} | items: ${u.itemsCreated} | error: ${u.errorMessage ?? "none"}`,
    );
  }

  console.log("\n=== UPLOAD DETAILS ===");
  for (const u of uploads) {
    console.log(
      `  storagePath: ${u.storagePath} | extractedText length: ${u.extractedText?.length ?? 0}`,
    );
  }

  const items = await db.select().from(schema.knowledgeItems);
  console.log(`\n=== KNOWLEDGE ITEMS (${items.length}) ===`);
  const uploadItems = items.filter((i) => i.sourceType === "upload");
  console.log(`  From uploads: ${uploadItems.length}`);
  const crawlItems = items.filter((i) => i.sourceType === "crawl");
  console.log(`  From crawl: ${crawlItems.length}`);

  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
