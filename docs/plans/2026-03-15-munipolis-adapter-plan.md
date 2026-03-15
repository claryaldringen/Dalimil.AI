# Munipolis Adapter Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Add Munipolis RSS feed as a data source for chronicle generation — fetches municipal announcements, deduplicates by guid, AI-categorizes, and stores as KnowledgeItems.

**Architecture:** Thin adapter (metadata/validation) + RSS service (fetch/parse) + use case (orchestration/dedup/categorize) + cron endpoint + auto-fetch step. Follows existing rss-news pattern exactly.

**Tech Stack:** rss-parser (already installed), Node crypto (SHA256), Next.js route handlers, Drizzle ORM

---

### Task 1: Munipolis RSS Service

**Files:**

- Create: `src/infrastructure/munipolis/munipolis-rss-service.ts`

**Step 1: Create the RSS service**

```typescript
import Parser from "rss-parser";

export interface MunipolisPost {
  title: string;
  content: string;
  date: Date | null;
  url: string;
  guid: string;
}

const TIMEOUT_MS = 10_000;

export class MunipolisRssService {
  private parser: Parser;

  constructor() {
    this.parser = new Parser({
      timeout: TIMEOUT_MS,
      headers: {
        "User-Agent": "DalimilAI/1.0 (obecni-kronika)",
        Accept: "application/rss+xml, application/xml, text/xml",
      },
    });
  }

  async fetchPosts(slug: string, since?: Date): Promise<MunipolisPost[]> {
    const feedUrl = `https://${slug}.munipolis.cz/rss`;
    const feed = await this.parser.parseURL(feedUrl);
    const posts: MunipolisPost[] = [];

    for (const item of feed.items) {
      const pubDate = item.pubDate ? new Date(item.pubDate) : null;
      if (since && pubDate && pubDate < since) continue;

      posts.push({
        title: item.title || "(bez titulku)",
        content: stripHtml(item.content || item.contentSnippet || ""),
        date: pubDate,
        url: item.link || feedUrl,
        guid: item.guid || item.link || "",
      });
    }

    return posts;
  }

  async validateSlug(slug: string): Promise<boolean> {
    try {
      const feedUrl = `https://${slug}.munipolis.cz/rss`;
      const feed = await this.parser.parseURL(feedUrl);
      return feed.items.length > 0;
    } catch {
      return false;
    }
  }
}

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}
```

**Step 2: Verify it compiles**

Run: `npx tsc --noEmit`
Expected: 0 errors

**Step 3: Commit**

```bash
git add src/infrastructure/munipolis/munipolis-rss-service.ts
git commit -m "feat: add Munipolis RSS service for parsing municipal announcements"
```

---

### Task 2: Munipolis Adapter

**Files:**

- Create: `src/infrastructure/adapters/munipolis-adapter.ts`

**Step 1: Create the adapter**

```typescript
import type { SourceAdapter } from "@/domain/services/source-adapter";
import type { KnowledgeItem } from "@/domain/entities";

export class MunipolisAdapter implements SourceAdapter {
  readonly id = "munipolis";
  readonly name = "Munipolis";
  readonly description =
    "Oznámení obce z platformy Munipolis (uzavírky, akce, úřední sdělení)";
  readonly supportsScheduled = true;
  readonly supportsOnDemand = true;
  readonly requiresConfig = true;

  async fetch(
    _municipalityId: string,
    _config: Record<string, unknown>,
    _since?: Date,
  ): Promise<Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">[]> {
    // Orchestrated by fetch-munipolis use case
    return [];
  }

  async validate(config: Record<string, unknown>): Promise<boolean> {
    return typeof config.slug === "string" && config.slug.length > 0;
  }
}
```

**Step 2: Verify it compiles**

Run: `npx tsc --noEmit`
Expected: 0 errors

**Step 3: Commit**

```bash
git add src/infrastructure/adapters/munipolis-adapter.ts
git commit -m "feat: add Munipolis source adapter registration"
```

---

### Task 3: Register in Container

**Files:**

- Modify: `src/container/index.ts`

**Step 1: Add MunipolisRssService to container**

Add import at top:

```typescript
import { MunipolisRssService } from "@/infrastructure/munipolis/munipolis-rss-service";
```

Add to `Container` interface:

```typescript
munipolisRssService: MunipolisRssService;
```

Add to container initialization (next to other services):

```typescript
munipolisRssService: new MunipolisRssService(),
```

**Step 2: Verify it compiles**

Run: `npx tsc --noEmit`
Expected: 0 errors

**Step 3: Commit**

```bash
git add src/container/index.ts
git commit -m "feat: register MunipolisRssService in DI container"
```

---

### Task 4: Fetch Munipolis Use Case

**Files:**

- Create: `src/application/use-cases/fetch-munipolis.ts`

**Step 1: Create the use case**

```typescript
import { createHash } from "crypto";
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type { MunicipalitySourceRepository } from "@/domain/repositories/municipality-source-repository";
import type { MunicipalityRepository } from "@/domain/repositories/municipality-repository";
import type { UserRepository } from "@/domain/repositories/user-repository";
import type { MunipolisRssService } from "@/infrastructure/munipolis/munipolis-rss-service";

function computeMunipolisHash(guid: string): string {
  return createHash("sha256")
    .update("munipolis:" + guid)
    .digest("hex");
}

const CATEGORY_PATTERNS: [RegExp, string][] = [
  [
    /zastupitelstv|usnes[eě]|zápis|zapis|rada.?obce|rada.?města/i,
    "zastupitelstvo",
  ],
  [/uzavírk|uzavirk|silnice|oprav|stavb|komunikac/i, "infrastruktura"],
  [/odpad|svoz|popelnic|sběr|sber|třídění|trideni/i, "zivotni_prostredi"],
  [/kultur|divadl|koncert|výstav|vystav|slavnost|akce|ples/i, "kultura"],
  [/sport|turnaj|závod|zavod|utkán|utkan|fotbal/i, "sport"],
  [/škol|skol|vzdělá|vzdela|školka|skolka/i, "vzdelavani"],
  [/sociáln|socialn|senior|důchod|duchod|pomoc/i, "socialni"],
  [/uredni.?desk|úřední.?desk|vyhlášk|vyhlask|oznámen/i, "uredni_deska"],
  [/vod[ao]|kanalizac|vodovod|čist[ií]/i, "infrastruktura"],
];

function categorize(title: string, content: string): string {
  const combined = (title + " " + content).toLowerCase();
  for (const [pattern, category] of CATEGORY_PATTERNS) {
    if (pattern.test(combined)) return category;
  }
  return "ostatni";
}

interface FetchMunipolisDeps {
  municipalityRepository: MunicipalityRepository;
  municipalitySourceRepository: MunicipalitySourceRepository;
  knowledgeItemRepository: KnowledgeItemRepository;
  userRepository: UserRepository;
  munipolisRssService: MunipolisRssService;
}

interface FetchMunipolisResult {
  totalFetched: number;
  totalCreated: number;
  totalSkippedDuplicate: number;
}

export async function fetchMunipolis(
  deps: FetchMunipolisDeps,
  municipalityId: string,
): Promise<FetchMunipolisResult> {
  // Get or create municipality source
  let source =
    await deps.municipalitySourceRepository.findByMunicipalityAndAdapter(
      municipalityId,
      "munipolis",
    );

  if (!source) {
    // Check if municipality has munipolis slug configured
    const municipality =
      await deps.municipalityRepository.findById(municipalityId);
    const slug = municipality?.munipolisSlug;
    if (!slug) {
      return { totalFetched: 0, totalCreated: 0, totalSkippedDuplicate: 0 };
    }

    source = await deps.municipalitySourceRepository.create({
      municipalityId,
      adapterId: "munipolis",
      enabled: true,
      config: { slug },
      schedule: null,
      lastFetchAt: null,
      lastError: null,
    });
  }

  const slug = source.config.slug as string | undefined;
  if (!slug) {
    return { totalFetched: 0, totalCreated: 0, totalSkippedDuplicate: 0 };
  }

  // Fetch RSS
  const posts = await deps.munipolisRssService.fetchPosts(
    slug,
    source.lastFetchAt ?? undefined,
  );

  // Get system user for createdBy
  const users = await deps.userRepository.findAll();
  const createdBy = users[0]?.id ?? "system";

  let totalCreated = 0;
  let totalSkippedDuplicate = 0;

  for (const post of posts) {
    if (!post.guid) continue;

    const hash = computeMunipolisHash(post.guid);

    // Check duplicate
    const existing = await deps.knowledgeItemRepository.findByContentHash(
      municipalityId,
      hash,
    );
    if (existing) {
      totalSkippedDuplicate++;
      continue;
    }

    const category = categorize(post.title, post.content);

    await deps.knowledgeItemRepository.create({
      municipalityId,
      title: post.title.slice(0, 200),
      content: post.content || null,
      type: "event",
      category,
      sourceType: "api",
      sourceId: source.id,
      sourceUrl: post.url,
      contentHash: hash,
      date: post.date,
      dateEnd: null,
      confidence: 0.9,
      verified: false,
      relevance: 0.7,
      tags: ["munipolis"],
      metadata: { munipolisGuid: post.guid },
      createdBy,
    });
    totalCreated++;
  }

  // Update lastFetchAt
  await deps.municipalitySourceRepository.update(source.id, {
    lastFetchAt: new Date(),
    lastError: null,
  });

  return {
    totalFetched: posts.length,
    totalCreated,
    totalSkippedDuplicate,
  };
}
```

**Step 2: Add `munipolisSlug` field to Municipality entity**

The use case reads `municipality.munipolisSlug` to get the slug. Add this optional field to:

- `src/domain/entities/municipality.ts` — add `munipolisSlug: string | null;` to the interface
- `src/infrastructure/database/schema/municipalities.ts` — add column: `munipolisSlug: text("munipolis_slug"),`
- `src/infrastructure/database/repositories/municipality-repository-impl.ts` — add `munipolisSlug: row.munipolisSlug,` to the `toEntity` mapping

**Step 3: Verify it compiles**

Run: `npx tsc --noEmit`
Expected: 0 errors

**Step 4: Push schema to DB**

Run: `yarn db:push`

**Step 5: Commit**

```bash
git add src/application/use-cases/fetch-munipolis.ts src/domain/entities/municipality.ts src/infrastructure/database/schema/municipalities.ts src/infrastructure/database/repositories/municipality-repository-impl.ts
git commit -m "feat: add fetchMunipolis use case with dedup and regex categorization"
```

---

### Task 5: Auto-Fetch Integration

**Files:**

- Modify: `src/app/api/chronicle/prepare/auto-fetch/route.ts`

**Step 1: Add Munipolis detection in the "init" step**

In the init step, after existing `hasPopulation` check, add:

```typescript
const hasMunipolis = yearItems.some(
  (i) => i.tags?.includes("munipolis") && (i.content?.length ?? 0) > 10,
);
```

And in the `missing` array builder:

```typescript
if (!hasMunipolis && municipality.munipolisSlug) missing.push("munipolis");
```

**Step 2: Add the "munipolis" step handler**

After the last step handler (e.g., `population`), add:

```typescript
if (step === "munipolis") {
  try {
    const { fetchMunipolis } =
      await import("@/application/use-cases/fetch-munipolis");
    const result = await fetchMunipolis(
      {
        municipalityRepository: container.municipalityRepository,
        municipalitySourceRepository: container.municipalitySourceRepository,
        knowledgeItemRepository: container.knowledgeItemRepository,
        userRepository: container.userRepository,
        munipolisRssService: container.munipolisRssService,
      },
      municipalityId,
    );
    return NextResponse.json({ ok: true, created: result.totalCreated });
  } catch (e) {
    return NextResponse.json({
      ok: false,
      error: e instanceof Error ? e.message : String(e),
    });
  }
}
```

**Step 3: Verify it compiles**

Run: `npx tsc --noEmit`
Expected: 0 errors

**Step 4: Commit**

```bash
git add src/app/api/chronicle/prepare/auto-fetch/route.ts
git commit -m "feat: add Munipolis step to chronicle preparation auto-fetch"
```

---

### Task 6: Cron Endpoint

**Files:**

- Create: `src/app/api/cron/munipolis/route.ts`

**Step 1: Create the cron route**

```typescript
import { NextResponse } from "next/server";
import { after } from "next/server";
import { env } from "@/lib/env";
import { getContainer } from "@/container";
import { fetchMunipolis } from "@/application/use-cases/fetch-munipolis";

export async function GET(request: Request) {
  const authHeader = request.headers.get("authorization");
  if (!env.CRON_SECRET || authHeader !== `Bearer ${env.CRON_SECRET}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const container = getContainer();

  // Find all municipalities with Munipolis slug configured
  const municipalities = await container.municipalityRepository.findAll();
  const withMunipolis = municipalities.filter((m) => m.munipolisSlug);

  const results: { id: string; name: string }[] = [];

  for (const municipality of withMunipolis) {
    results.push({ id: municipality.id, name: municipality.name });

    after(async () => {
      try {
        await fetchMunipolis(
          {
            municipalityRepository: container.municipalityRepository,
            municipalitySourceRepository:
              container.municipalitySourceRepository,
            knowledgeItemRepository: container.knowledgeItemRepository,
            userRepository: container.userRepository,
            munipolisRssService: container.munipolisRssService,
          },
          municipality.id,
        );
      } catch (e) {
        console.error(`[cron/munipolis] Failed for ${municipality.name}:`, e);
      }
    });
  }

  return NextResponse.json({
    started: results.length,
    municipalities: results,
  });
}
```

**Step 2: Verify it compiles**

Run: `npx tsc --noEmit`
Expected: 0 errors

**Step 3: Commit**

```bash
git add src/app/api/cron/munipolis/route.ts
git commit -m "feat: add Munipolis cron endpoint for scheduled RSS fetching"
```

---

### Task 7: Data Preparation UI — Show Munipolis Step

**Files:**

- Modify: `src/components/chronicle/steps/data-preparation-step.tsx`

**Step 1: Add Munipolis label to the step display**

Find the mapping of step names to Czech labels (where "wikipedia", "weather", etc. are mapped). Add:

```typescript
munipolis: "Munipolis oznámení",
```

This ensures the auto-fetch progress UI shows "Stahuji: Munipolis oznámení" when the step runs.

**Step 2: Verify it compiles**

Run: `npx tsc --noEmit`
Expected: 0 errors

**Step 3: Commit**

```bash
git add src/components/chronicle/steps/data-preparation-step.tsx
git commit -m "feat: add Munipolis label to data preparation step UI"
```

---

### Task 8: Municipality Settings — Munipolis Slug Field

**Files:**

- Modify: `src/app/(dashboard)/municipality/page.tsx` or the municipality settings form

**Step 1: Add munipolisSlug field to the municipality settings form**

Add an input field for "Munipolis slug" next to existing fields (like `cisObce`, `ico`, website URL). The field should:

- Label: "Munipolis slug"
- Placeholder: "obecracice"
- Helper text: "Slug z URL profilu na Munipolis (např. z https://obecracice.munipolis.cz)"
- Save to `municipality.munipolisSlug`

**Step 2: Update the municipality PATCH API to accept `munipolisSlug`**

In `src/app/api/municipality/route.ts`, add `munipolisSlug` to the update schema and handler.

**Step 3: Verify it compiles**

Run: `npx tsc --noEmit`
Expected: 0 errors

**Step 4: Commit**

```bash
git add src/app/\(dashboard\)/municipality/page.tsx src/app/api/municipality/route.ts
git commit -m "feat: add Munipolis slug field to municipality settings"
```

---

### Task 9: Manual Verification

**Step 1: Set slug in DB**

Open Drizzle Studio (`yarn db:studio`) and set `munipolis_slug` for your test municipality (e.g., `obecracice` or `obecsrbsko`).

**Step 2: Test auto-fetch**

Start the dev server (`yarn dev`). Go to chronicle wizard, select a year, and check that "munipolis" appears in the missing sources list during auto-fetch. Verify items are created.

**Step 3: Test cron**

```bash
curl -H "Authorization: Bearer YOUR_CRON_SECRET" http://localhost:3007/api/cron/munipolis
```

Verify response shows the municipality and items are created.

**Step 4: Check KnowledgeItems**

In the knowledge items list, verify Munipolis items appear with:

- Tag "munipolis"
- Correct categories
- Correct dates
- No duplicates on re-fetch
