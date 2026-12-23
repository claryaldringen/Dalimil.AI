/**
 * Marks the chronicles created before payments were switched on as
 * grandfathered: they stay free, with no spending cap. Run once per
 * database, after this code is deployed and before UCTARNA_URL,
 * UCTARNA_API_KEY and UCTARNA_WEBHOOK_SECRET are set:
 *
 *   yarn db:grandfather-chronicles --before 2026-12-23T18:00:00+01:00 [--force]
 *
 * `--before` is required: an ISO timestamp with its zone, the moment
 * payments are switched on. Only chronicles created before it are marked,
 * so a later run never frees a chronicle created once payments were on. It
 * refuses to run once `chronicle_purchases` has any row (payments are on)
 * unless `--force` is given. Prints how many chronicles it is about to
 * mark, then how many it marked. Reads DATABASE_URL from .env.local when it
 * is not set.
 */
import { readFileSync } from "fs";
import { resolve } from "path";

export interface GrandfatherOptions {
  before: Date;
  force: boolean;
}

/** What the script needs of the database: one statement at a time. */
export interface GrandfatherDatabase {
  query(
    text: string,
    values?: unknown[],
  ): Promise<{ rows: { count?: number }[]; rowCount: number | null }>;
}

// An ISO date and time with seconds optional and its zone required.
const ISO_TIMESTAMP =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

/** `--before <ISO timestamp>` (required) and `--force`. */
export function grandfatherOptions(argv: string[]): GrandfatherOptions {
  const i = argv.indexOf("--before");
  const value = i === -1 ? undefined : argv[i + 1];
  const before =
    value && ISO_TIMESTAMP.test(value) ? new Date(value) : undefined;
  if (!before || Number.isNaN(before.getTime())) {
    throw new Error(
      `--before needs the moment payments are switched on, as an ISO timestamp with its zone (e.g. 2026-12-23T18:00:00+01:00)${value ? `, not "${value}"` : ""}`,
    );
  }
  return { before, force: argv.includes("--force") };
}

/**
 * Marks the chronicles created before `options.before` that are not marked
 * yet; how many it marked. Refuses once there are purchases, unless forced.
 */
export async function grandfatherChronicles(
  db: GrandfatherDatabase,
  options: GrandfatherOptions,
  log: (line: string) => void = console.log,
): Promise<number> {
  const purchases = await db.query(
    "SELECT count(*)::int AS count FROM chronicle_purchases",
  );
  const purchaseCount = purchases.rows[0]?.count ?? 0;
  if (purchaseCount > 0 && !options.force) {
    throw new Error(
      `chronicle_purchases has ${purchaseCount} rows: payments are on, and grandfathering now could free chronicles created since. Run again with --force if --before is right.`,
    );
  }
  const values = [options.before];
  const unmarked = await db.query(
    "SELECT count(*)::int AS count FROM chronicle_entries WHERE created_at < $1 AND NOT grandfathered",
    values,
  );
  log(
    `${unmarked.rows[0]?.count ?? 0} chronicles created before ${options.before.toISOString()} are not grandfathered yet; marking them.`,
  );
  const marked = await db.query(
    "UPDATE chronicle_entries SET grandfathered = true WHERE created_at < $1 AND NOT grandfathered",
    values,
  );
  log(`grandfathered ${marked.rowCount ?? 0} chronicles`);
  return marked.rowCount ?? 0;
}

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
  // Refused before anything connects.
  const options = grandfatherOptions(process.argv.slice(2));
  loadEnvLocal();
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
  const { Client } = await import("pg");
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await grandfatherChronicles(client, options);
  } finally {
    await client.end();
  }
}

// Run as a script, never when a test imports it.
if (process.argv[1]?.endsWith("grandfather-chronicles.ts")) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
