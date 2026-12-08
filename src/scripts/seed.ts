import { readFileSync } from "fs";
import { resolve } from "path";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import bcrypt from "bcryptjs";
import * as schema from "../infrastructure/database/schema";

// Load .env.local if DATABASE_URL is not set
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
    // .env.local not found
  }
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("DATABASE_URL environment variable is not set");
}

const db = drizzle(databaseUrl, { schema });

async function seed() {
  const email = "test@example.com";
  const password = "password123";

  // Check if user already exists
  const [existing] = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.email, email))
    .limit(1);

  if (existing) {
    console.log(`User ${email} already exists, skipping.`);
    process.exit(0);
  }

  // Create municipality
  let [municipality] = await db.select().from(schema.municipalities).limit(1);
  if (!municipality) {
    [municipality] = await db
      .insert(schema.municipalities)
      .values({ name: "Testovací obec" })
      .returning();
    console.log(`Created municipality: ${municipality.name}`);
  } else {
    console.log(`Using existing municipality: ${municipality.name}`);
  }

  // Create user
  const hashedPassword = await bcrypt.hash(password, 12);
  const [user] = await db
    .insert(schema.users)
    .values({
      name: "Test User",
      email,
      hashedPassword,
      onboardingCompleted: true,
    })
    .returning();
  await db
    .insert(schema.municipalityMembers)
    .values({ userId: user.id, municipalityId: municipality.id })
    .onConflictDoNothing();

  console.log(`Created user: ${email} / ${password}`);
  process.exit(0);
}

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
