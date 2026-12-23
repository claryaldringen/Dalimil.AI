/**
 * Marks every chronicle created before now as grandfathered: it stays free,
 * with no spending cap, once payments are switched on. Run once per
 * database, before UCTARNA_URL and UCTARNA_API_KEY are set:
 *
 *   yarn db:grandfather-chronicles
 *
 * Prints how many chronicles it marked; running it again marks only the
 * ones created since. Reads DATABASE_URL from .env.local when it is not set.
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
      "UPDATE chronicle_entries SET grandfathered = true WHERE created_at < now() AND NOT grandfathered",
    );
    console.log(`grandfathered ${result.rowCount ?? 0} chronicles`);
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
