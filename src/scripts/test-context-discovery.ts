import { readFileSync } from "fs";
import { resolve } from "path";
import { fetchWikipediaArticle } from "../infrastructure/wikipedia/wikipedia-client";
import { ContextDiscoveryServiceImpl } from "../infrastructure/ai/context-discovery-service-impl";
import { usageRecorded } from "../infrastructure/ai/usage-middleware";
import { withUsageScope } from "../lib/usage-scope";

// Load .env.local
if (!process.env.ANTHROPIC_API_KEY && !process.env.OPENAI_API_KEY) {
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

const TEST_MUNICIPALITIES = [
  { name: "Jeseník", region: "Olomoucký kraj", district: "Jeseník" },
  { name: "Lhota", region: "Středočeský kraj", district: "Praha-západ" },
  { name: "Neexistující Obec XYZ123", region: null, district: null },
];

async function testWikipediaClient() {
  console.log("=== Test 1: Wikipedia Client ===\n");

  for (const muni of TEST_MUNICIPALITIES) {
    console.log(`--- ${muni.name} (${muni.district ?? "bez okresu"}) ---`);
    const article = await fetchWikipediaArticle(
      muni.name,
      muni.region,
      muni.district,
    );

    if (article) {
      console.log(`  Title: ${article.title}`);
      console.log(`  URL: ${article.url}`);
      console.log(`  Extract length: ${article.extract.length} chars`);
      console.log(`  First 200 chars: ${article.extract.slice(0, 200)}...`);
    } else {
      console.log(
        "  No article found (expected for non-existent municipality)",
      );
    }
    console.log();
  }
}

async function testFullDiscovery() {
  console.log("=== Test 2: Full AI Context Discovery ===\n");

  const modelId = process.argv[2] ?? "anthropic:claude-haiku-4-5-20251001";
  console.log(`Using model: ${modelId}\n`);

  const service = new ContextDiscoveryServiceImpl();

  const muni = TEST_MUNICIPALITIES[0]; // Jeseník
  console.log(`--- Discovering context for: ${muni.name} ---`);

  // A test of no municipality of the app.
  const context = await withUsageScope({ purpose: "website" }, () =>
    service.discoverContext(
      modelId,
      muni.name,
      muni.region,
      muni.district,
      (progress) => {
        console.log(`  [${progress.step}] ${progress.detail}`);
      },
    ),
  );

  console.log("\nResult:");
  console.log(JSON.stringify(context, null, 2));
}

async function main() {
  const mode = process.argv[3] ?? "all";

  if (mode === "wiki" || mode === "all") {
    await testWikipediaClient();
  }

  if (mode === "ai" || mode === "all") {
    await testFullDiscovery();
  }
}

main().catch(async (err) => {
  console.error("Test failed:", err);
  // The usage of the calls made so far is written after them.
  await usageRecorded();
  process.exit(1);
});
