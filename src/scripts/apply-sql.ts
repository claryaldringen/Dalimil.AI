/**
 * Applies a SQL file to the database in DATABASE_URL (read from .env.local
 * when not set). Schema changes go through such files in docs/sql/ instead of
 * drizzle-kit push, which churns on long constraint names.
 *
 *   npx tsx src/scripts/apply-sql.ts docs/sql/<file>.sql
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
  const file = process.argv[2];
  if (!file) throw new Error("Usage: apply-sql.ts <file.sql>");
  loadEnvLocal();
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
  const sql = readFileSync(resolve(process.cwd(), file), "utf-8");
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query(sql);
    console.log(`applied ${file}`);
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
