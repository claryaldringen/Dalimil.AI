/**
 * Deletes the public data the app used to save as knowledge items (source
 * type "api"): the writer now loads it fresh. Run once per database:
 *
 *   yarn db:remove-public-data
 *
 * Reads DATABASE_URL from .env.local when it is not set.
 */
import { readFileSync } from "fs";
import { resolve } from "path";
import { Client } from "pg";

function loadEnvLocal() {
  if (process.env.DATABASE_URL) return;
  try {
    const content = readFileSync(resolve(process.cwd(), ".env.local"), "utf-8");
    for (const line of content.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq);
      const value = trimmed.slice(eq + 1).replace(/^["']|["']$/g, "");
      if (!process.env[key]) process.env[key] = value;
    }
  } catch {
    // No .env.local: DATABASE_URL must come from the environment.
  }
}

async function main() {
  loadEnvLocal();
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const result = await client.query(
      "DELETE FROM knowledge_items WHERE source_type = 'api'",
    );
    console.log(`deleted ${result.rowCount ?? 0} stored public data items`);
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
