# Phase 1: Knowledge Pipeline Foundation

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Replace `SourceEvent` with `KnowledgeItem` as the universal data unit and introduce the `SourceAdapter` plugin interface, laying the foundation for multi-source data collection.

**Architecture:** Additive migration — create new `knowledge_items` table alongside existing `source_events`, migrate all references, then drop the old table. Introduce `SourceAdapter` interface and refactor the existing web crawler as the first adapter implementation. Add `municipality_sources` for per-municipality adapter configuration.

**Tech Stack:** Drizzle ORM (PostgreSQL), Zod validation, Vitest, Next.js 16 App Router

**Relevant docs:**

- Design: `docs/plans/2026-03-04-knowledge-pipeline-design.md`
- Existing schema patterns: `src/infrastructure/database/schema/source-events.ts`
- Existing repo patterns: `src/infrastructure/database/repositories/source-event-repository-impl.ts`
- DI container: `src/container/index.ts`
- Test patterns: `src/application/validators/auth.test.ts`, `src/domain/value-objects/role.test.ts`

---

### Task 1: KnowledgeItem DB Schema

**Files:**

- Create: `src/infrastructure/database/schema/knowledge-items.ts`
- Modify: `src/infrastructure/database/schema/index.ts`

**Step 1: Write the schema file**

```typescript
// src/infrastructure/database/schema/knowledge-items.ts
import {
  pgTable,
  text,
  timestamp,
  date,
  real,
  boolean,
  jsonb,
} from "drizzle-orm/pg-core";
import { municipalities } from "./municipalities";
import { users } from "./users";
import { createId } from "../utils";

export const knowledgeItems = pgTable("knowledge_items", {
  id: text("id").primaryKey().$defaultFn(createId),
  municipalityId: text("municipality_id")
    .notNull()
    .references(() => municipalities.id),
  title: text("title").notNull(),
  content: text("content"),
  type: text("type", {
    enum: [
      "event",
      "fact",
      "statistic",
      "document_excerpt",
      "weather",
      "transport",
    ],
  })
    .notNull()
    .default("event"),
  category: text("category"),
  sourceType: text("source_type", {
    enum: ["crawl", "upload", "api", "manual", "question"],
  })
    .notNull()
    .default("manual"),
  sourceId: text("source_id"),
  sourceUrl: text("source_url"),
  contentHash: text("content_hash"),
  date: date("date", { mode: "date" }),
  dateEnd: date("date_end", { mode: "date" }),
  confidence: real("confidence").notNull().default(1.0),
  verified: boolean("verified").notNull().default(false),
  relevance: real("relevance").notNull().default(0.5),
  tags: jsonb("tags").$type<string[]>().notNull().default([]),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}),
  createdBy: text("created_by")
    .notNull()
    .references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});
```

**Step 2: Add export to schema index**

Add to `src/infrastructure/database/schema/index.ts`:

```typescript
export { knowledgeItems } from "./knowledge-items";
```

**Step 3: Run TypeScript check**

Run: `npx tsc --noEmit`
Expected: No errors

**Step 4: Commit**

```bash
git add src/infrastructure/database/schema/knowledge-items.ts src/infrastructure/database/schema/index.ts
git commit -m "feat: add knowledge_items DB schema"
```

---

### Task 2: MunicipalitySources DB Schema

**Files:**

- Create: `src/infrastructure/database/schema/municipality-sources.ts`
- Modify: `src/infrastructure/database/schema/index.ts`

**Step 1: Write the schema file**

```typescript
// src/infrastructure/database/schema/municipality-sources.ts
import { pgTable, text, timestamp, boolean, jsonb } from "drizzle-orm/pg-core";
import { municipalities } from "./municipalities";
import { createId } from "../utils";

export const municipalitySources = pgTable("municipality_sources", {
  id: text("id").primaryKey().$defaultFn(createId),
  municipalityId: text("municipality_id")
    .notNull()
    .references(() => municipalities.id),
  adapterId: text("adapter_id").notNull(),
  enabled: boolean("enabled").notNull().default(true),
  config: jsonb("config").$type<Record<string, unknown>>().default({}),
  schedule: text("schedule"),
  lastFetchAt: timestamp("last_fetch_at", { withTimezone: true }),
  lastError: text("last_error"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});
```

**Step 2: Add export to schema index**

Add to `src/infrastructure/database/schema/index.ts`:

```typescript
export { municipalitySources } from "./municipality-sources";
```

**Step 3: Run TypeScript check**

Run: `npx tsc --noEmit`
Expected: No errors

**Step 4: Commit**

```bash
git add src/infrastructure/database/schema/municipality-sources.ts src/infrastructure/database/schema/index.ts
git commit -m "feat: add municipality_sources DB schema"
```

---

### Task 3: Domain Entities — KnowledgeItem + MunicipalitySource

**Files:**

- Create: `src/domain/entities/knowledge-item.ts`
- Create: `src/domain/entities/municipality-source.ts`
- Modify: `src/domain/entities/index.ts`

**Step 1: Write KnowledgeItem entity**

```typescript
// src/domain/entities/knowledge-item.ts
export type KnowledgeItemType =
  | "event"
  | "fact"
  | "statistic"
  | "document_excerpt"
  | "weather"
  | "transport";

export type KnowledgeSourceType =
  | "crawl"
  | "upload"
  | "api"
  | "manual"
  | "question";

export interface KnowledgeItem {
  id: string;
  municipalityId: string;
  title: string;
  content: string | null;
  type: KnowledgeItemType;
  category: string | null;
  sourceType: KnowledgeSourceType;
  sourceId: string | null;
  sourceUrl: string | null;
  contentHash: string | null;
  date: Date | null;
  dateEnd: Date | null;
  confidence: number;
  verified: boolean;
  relevance: number;
  tags: string[];
  metadata: Record<string, unknown>;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}
```

**Step 2: Write MunicipalitySource entity**

```typescript
// src/domain/entities/municipality-source.ts
export interface MunicipalitySource {
  id: string;
  municipalityId: string;
  adapterId: string;
  enabled: boolean;
  config: Record<string, unknown>;
  schedule: string | null;
  lastFetchAt: Date | null;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
}
```

**Step 3: Update entities index**

Replace the full content of `src/domain/entities/index.ts`:

```typescript
export type { Municipality } from "./municipality";
export type { User } from "./user";
export type { SourceEvent } from "./source-event";
export type { ChronicleEntry } from "./chronicle-entry";
export type { AiGeneration } from "./ai-generation";
export type { CrawlJob } from "./crawl-job";
export type { CrawledPage } from "./crawled-page";
export type {
  KnowledgeItem,
  KnowledgeItemType,
  KnowledgeSourceType,
} from "./knowledge-item";
export type { MunicipalitySource } from "./municipality-source";
```

**Step 4: Run TypeScript check**

Run: `npx tsc --noEmit`
Expected: No errors

**Step 5: Commit**

```bash
git add src/domain/entities/knowledge-item.ts src/domain/entities/municipality-source.ts src/domain/entities/index.ts
git commit -m "feat: add KnowledgeItem and MunicipalitySource domain entities"
```

---

### Task 4: Value Objects — KnowledgeItem types

**Files:**

- Create: `src/domain/value-objects/knowledge-item-type.ts`
- Modify: `src/domain/value-objects/index.ts`

**Step 1: Write the failing test**

Create `src/domain/value-objects/knowledge-item-type.test.ts`:

```typescript
import { describe, it, expect } from "vitest";
import {
  KNOWLEDGE_ITEM_TYPES,
  KNOWLEDGE_SOURCE_TYPES,
  KNOWLEDGE_ITEM_TYPE_LABELS,
} from "./knowledge-item-type";

describe("KnowledgeItemType", () => {
  it("should have 6 item types", () => {
    expect(KNOWLEDGE_ITEM_TYPES).toHaveLength(6);
  });

  it("should have 5 source types", () => {
    expect(KNOWLEDGE_SOURCE_TYPES).toHaveLength(5);
  });

  it("should have Czech labels for all item types", () => {
    for (const type of KNOWLEDGE_ITEM_TYPES) {
      expect(KNOWLEDGE_ITEM_TYPE_LABELS[type]).toBeDefined();
      expect(typeof KNOWLEDGE_ITEM_TYPE_LABELS[type]).toBe("string");
    }
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npx vitest run src/domain/value-objects/knowledge-item-type.test.ts`
Expected: FAIL — module not found

**Step 3: Write the implementation**

```typescript
// src/domain/value-objects/knowledge-item-type.ts
export const KNOWLEDGE_ITEM_TYPES = [
  "event",
  "fact",
  "statistic",
  "document_excerpt",
  "weather",
  "transport",
] as const;

export const KNOWLEDGE_SOURCE_TYPES = [
  "crawl",
  "upload",
  "api",
  "manual",
  "question",
] as const;

export const KNOWLEDGE_ITEM_TYPE_LABELS: Record<
  (typeof KNOWLEDGE_ITEM_TYPES)[number],
  string
> = {
  event: "Událost",
  fact: "Fakt",
  statistic: "Statistika",
  document_excerpt: "Výňatek z dokumentu",
  weather: "Počasí",
  transport: "Doprava",
};

export const KNOWLEDGE_SOURCE_TYPE_LABELS: Record<
  (typeof KNOWLEDGE_SOURCE_TYPES)[number],
  string
> = {
  crawl: "Web crawl",
  upload: "Nahraný dokument",
  api: "Automatický zdroj",
  manual: "Ruční zadání",
  question: "Odpověď kronikáře",
};
```

**Step 4: Update value-objects index**

Add to `src/domain/value-objects/index.ts`:

```typescript
export {
  KNOWLEDGE_ITEM_TYPES,
  KNOWLEDGE_SOURCE_TYPES,
  KNOWLEDGE_ITEM_TYPE_LABELS,
  KNOWLEDGE_SOURCE_TYPE_LABELS,
} from "./knowledge-item-type";
```

**Step 5: Run test to verify it passes**

Run: `npx vitest run src/domain/value-objects/knowledge-item-type.test.ts`
Expected: PASS

**Step 6: Run all tests**

Run: `yarn test`
Expected: All tests pass

**Step 7: Commit**

```bash
git add src/domain/value-objects/knowledge-item-type.ts src/domain/value-objects/knowledge-item-type.test.ts src/domain/value-objects/index.ts
git commit -m "feat: add knowledge item type value objects with Czech labels"
```

---

### Task 5: Domain Repository Interfaces

**Files:**

- Create: `src/domain/repositories/knowledge-item-repository.ts`
- Create: `src/domain/repositories/municipality-source-repository.ts`
- Modify: `src/domain/repositories/index.ts`

**Step 1: Write KnowledgeItemRepository interface**

```typescript
// src/domain/repositories/knowledge-item-repository.ts
import type { KnowledgeItem, KnowledgeItemType } from "../entities";
import type { DateRange } from "../value-objects";

export interface KnowledgeItemRepository {
  findById(id: string): Promise<KnowledgeItem | null>;
  findByMunicipality(
    municipalityId: string,
    filters?: {
      dateRange?: DateRange;
      category?: string;
      type?: KnowledgeItemType;
      sourceType?: string;
      verified?: boolean;
    },
  ): Promise<KnowledgeItem[]>;
  findByContentHash(
    municipalityId: string,
    contentHash: string,
  ): Promise<KnowledgeItem | null>;
  create(
    item: Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">,
  ): Promise<KnowledgeItem>;
  createMany(
    items: Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">[],
  ): Promise<KnowledgeItem[]>;
  update(id: string, data: Partial<KnowledgeItem>): Promise<KnowledgeItem>;
  delete(id: string): Promise<void>;
}
```

**Step 2: Write MunicipalitySourceRepository interface**

```typescript
// src/domain/repositories/municipality-source-repository.ts
import type { MunicipalitySource } from "../entities";

export interface MunicipalitySourceRepository {
  findById(id: string): Promise<MunicipalitySource | null>;
  findByMunicipality(municipalityId: string): Promise<MunicipalitySource[]>;
  findByMunicipalityAndAdapter(
    municipalityId: string,
    adapterId: string,
  ): Promise<MunicipalitySource | null>;
  findAllEnabled(): Promise<MunicipalitySource[]>;
  create(
    data: Omit<MunicipalitySource, "id" | "createdAt" | "updatedAt">,
  ): Promise<MunicipalitySource>;
  update(
    id: string,
    data: Partial<MunicipalitySource>,
  ): Promise<MunicipalitySource>;
  delete(id: string): Promise<void>;
}
```

**Step 3: Update repositories index**

Add to `src/domain/repositories/index.ts`:

```typescript
export type { KnowledgeItemRepository } from "./knowledge-item-repository";
export type { MunicipalitySourceRepository } from "./municipality-source-repository";
```

**Step 4: Run TypeScript check**

Run: `npx tsc --noEmit`
Expected: No errors

**Step 5: Commit**

```bash
git add src/domain/repositories/knowledge-item-repository.ts src/domain/repositories/municipality-source-repository.ts src/domain/repositories/index.ts
git commit -m "feat: add KnowledgeItem and MunicipalitySource repository interfaces"
```

---

### Task 6: SourceAdapter Domain Service Interface

**Files:**

- Create: `src/domain/services/source-adapter.ts`
- Modify: `src/domain/services/index.ts`

**Step 1: Write the SourceAdapter interface**

```typescript
// src/domain/services/source-adapter.ts
import type { KnowledgeItem } from "../entities";

export interface SourceAdapterMeta {
  id: string;
  name: string;
  description: string;
  supportsScheduled: boolean;
  supportsOnDemand: boolean;
  requiresConfig: boolean;
}

export interface SourceAdapter extends SourceAdapterMeta {
  fetch(
    municipalityId: string,
    config: Record<string, unknown>,
    since?: Date,
  ): Promise<Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">[]>;
  validate(config: Record<string, unknown>): Promise<boolean>;
}
```

**Step 2: Update services index**

Add to `src/domain/services/index.ts`:

```typescript
export type { SourceAdapter, SourceAdapterMeta } from "./source-adapter";
```

**Step 3: Run TypeScript check**

Run: `npx tsc --noEmit`
Expected: No errors

**Step 4: Commit**

```bash
git add src/domain/services/source-adapter.ts src/domain/services/index.ts
git commit -m "feat: add SourceAdapter domain service interface"
```

---

### Task 7: Infrastructure — KnowledgeItemRepository Implementation

**Files:**

- Create: `src/infrastructure/database/repositories/knowledge-item-repository-impl.ts`

**Step 1: Write the implementation**

```typescript
// src/infrastructure/database/repositories/knowledge-item-repository-impl.ts
import { eq, and, gte, lte, isNotNull } from "drizzle-orm";
import type { KnowledgeItem, KnowledgeItemType } from "@/domain/entities";
import type { KnowledgeItemRepository } from "@/domain/repositories";
import type { DateRange } from "@/domain/value-objects";
import type { Database } from "../client";
import { knowledgeItems } from "../schema";

export class KnowledgeItemRepositoryImpl implements KnowledgeItemRepository {
  constructor(private db: Database) {}

  async findById(id: string): Promise<KnowledgeItem | null> {
    const [item] = await this.db
      .select()
      .from(knowledgeItems)
      .where(eq(knowledgeItems.id, id))
      .limit(1);
    return (item as KnowledgeItem | undefined) ?? null;
  }

  async findByMunicipality(
    municipalityId: string,
    filters?: {
      dateRange?: DateRange;
      category?: string;
      type?: KnowledgeItemType;
      sourceType?: string;
      verified?: boolean;
    },
  ): Promise<KnowledgeItem[]> {
    const conditions = [eq(knowledgeItems.municipalityId, municipalityId)];
    if (filters?.dateRange) {
      conditions.push(gte(knowledgeItems.date, filters.dateRange.from));
      conditions.push(lte(knowledgeItems.date, filters.dateRange.to));
    }
    if (filters?.category) {
      conditions.push(eq(knowledgeItems.category, filters.category));
    }
    if (filters?.type) {
      conditions.push(eq(knowledgeItems.type, filters.type));
    }
    if (filters?.sourceType) {
      conditions.push(
        eq(
          knowledgeItems.sourceType,
          filters.sourceType as KnowledgeItem["sourceType"],
        ),
      );
    }
    if (filters?.verified !== undefined) {
      conditions.push(eq(knowledgeItems.verified, filters.verified));
    }

    return this.db
      .select()
      .from(knowledgeItems)
      .where(and(...conditions)) as Promise<KnowledgeItem[]>;
  }

  async findByContentHash(
    municipalityId: string,
    contentHash: string,
  ): Promise<KnowledgeItem | null> {
    const [item] = await this.db
      .select()
      .from(knowledgeItems)
      .where(
        and(
          eq(knowledgeItems.municipalityId, municipalityId),
          isNotNull(knowledgeItems.contentHash),
          eq(knowledgeItems.contentHash, contentHash),
        ),
      )
      .limit(1);
    return (item as KnowledgeItem | undefined) ?? null;
  }

  async create(
    data: Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">,
  ): Promise<KnowledgeItem> {
    const [item] = await this.db
      .insert(knowledgeItems)
      .values(data)
      .returning();
    return item as KnowledgeItem;
  }

  async createMany(
    items: Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">[],
  ): Promise<KnowledgeItem[]> {
    if (items.length === 0) return [];
    return this.db.insert(knowledgeItems).values(items).returning() as Promise<
      KnowledgeItem[]
    >;
  }

  async update(
    id: string,
    data: Partial<KnowledgeItem>,
  ): Promise<KnowledgeItem> {
    const [item] = await this.db
      .update(knowledgeItems)
      .set(data)
      .where(eq(knowledgeItems.id, id))
      .returning();
    return item as KnowledgeItem;
  }

  async delete(id: string): Promise<void> {
    await this.db.delete(knowledgeItems).where(eq(knowledgeItems.id, id));
  }
}
```

**Step 2: Run TypeScript check**

Run: `npx tsc --noEmit`
Expected: No errors

**Step 3: Commit**

```bash
git add src/infrastructure/database/repositories/knowledge-item-repository-impl.ts
git commit -m "feat: add KnowledgeItemRepository Drizzle implementation"
```

---

### Task 8: Infrastructure — MunicipalitySourceRepository Implementation

**Files:**

- Create: `src/infrastructure/database/repositories/municipality-source-repository-impl.ts`

**Step 1: Write the implementation**

```typescript
// src/infrastructure/database/repositories/municipality-source-repository-impl.ts
import { eq, and } from "drizzle-orm";
import type { MunicipalitySource } from "@/domain/entities";
import type { MunicipalitySourceRepository } from "@/domain/repositories";
import type { Database } from "../client";
import { municipalitySources } from "../schema";

export class MunicipalitySourceRepositoryImpl implements MunicipalitySourceRepository {
  constructor(private db: Database) {}

  async findById(id: string): Promise<MunicipalitySource | null> {
    const [source] = await this.db
      .select()
      .from(municipalitySources)
      .where(eq(municipalitySources.id, id))
      .limit(1);
    return source ?? null;
  }

  async findByMunicipality(
    municipalityId: string,
  ): Promise<MunicipalitySource[]> {
    return this.db
      .select()
      .from(municipalitySources)
      .where(eq(municipalitySources.municipalityId, municipalityId));
  }

  async findByMunicipalityAndAdapter(
    municipalityId: string,
    adapterId: string,
  ): Promise<MunicipalitySource | null> {
    const [source] = await this.db
      .select()
      .from(municipalitySources)
      .where(
        and(
          eq(municipalitySources.municipalityId, municipalityId),
          eq(municipalitySources.adapterId, adapterId),
        ),
      )
      .limit(1);
    return source ?? null;
  }

  async findAllEnabled(): Promise<MunicipalitySource[]> {
    return this.db
      .select()
      .from(municipalitySources)
      .where(eq(municipalitySources.enabled, true));
  }

  async create(
    data: Omit<MunicipalitySource, "id" | "createdAt" | "updatedAt">,
  ): Promise<MunicipalitySource> {
    const [source] = await this.db
      .insert(municipalitySources)
      .values(data)
      .returning();
    return source;
  }

  async update(
    id: string,
    data: Partial<MunicipalitySource>,
  ): Promise<MunicipalitySource> {
    const [source] = await this.db
      .update(municipalitySources)
      .set(data)
      .where(eq(municipalitySources.id, id))
      .returning();
    return source;
  }

  async delete(id: string): Promise<void> {
    await this.db
      .delete(municipalitySources)
      .where(eq(municipalitySources.id, id));
  }
}
```

**Step 2: Run TypeScript check**

Run: `npx tsc --noEmit`
Expected: No errors

**Step 3: Commit**

```bash
git add src/infrastructure/database/repositories/municipality-source-repository-impl.ts
git commit -m "feat: add MunicipalitySourceRepository Drizzle implementation"
```

---

### Task 9: Refactor Web Crawler as SourceAdapter

**Files:**

- Create: `src/infrastructure/adapters/web-crawl-adapter.ts`
- Modify: `src/application/use-cases/execute-crawl.ts` — update to produce KnowledgeItems instead of SourceEvents

**Step 1: Create the adapter wrapper**

The web crawl adapter wraps the existing `CrawlerService` + `ContentExtractorService` behind the `SourceAdapter` interface. It doesn't replace the existing crawl infrastructure — it provides the unified interface on top of it.

```typescript
// src/infrastructure/adapters/web-crawl-adapter.ts
import type { SourceAdapter } from "@/domain/services/source-adapter";
import type { KnowledgeItem } from "@/domain/entities";

export class WebCrawlAdapter implements SourceAdapter {
  readonly id = "web_crawl";
  readonly name = "Webový crawler";
  readonly description = "Automatický sběr dat z webu obce";
  readonly supportsScheduled = true;
  readonly supportsOnDemand = true;
  readonly requiresConfig = false;

  async fetch(
    municipalityId: string,
    _config: Record<string, unknown>,
    _since?: Date,
  ): Promise<Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">[]> {
    // Web crawl is orchestrated by execute-crawl use case
    // which manages CrawlJob lifecycle, BFS, rate limiting.
    // This adapter is used for metadata/registration only.
    // Actual crawl execution happens via startCrawl + executeCrawl.
    return [];
  }

  async validate(_config: Record<string, unknown>): Promise<boolean> {
    return true;
  }
}
```

**Step 2: Update execute-crawl to write KnowledgeItems instead of SourceEvents**

Modify `src/application/use-cases/execute-crawl.ts`:

- Change deps to accept `KnowledgeItemRepository` instead of `SourceEventRepository`
- Change output to create `KnowledgeItem` records with `type: "event"`, `sourceType: "crawl"`
- Keep all existing BFS, rate limiting, change detection logic

Key changes in the deps interface:

```typescript
// Replace SourceEventRepository with KnowledgeItemRepository in deps
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";

interface ExecuteCrawlDeps {
  crawlJobRepository: CrawlJobRepository;
  crawledPageRepository: CrawledPageRepository;
  municipalityRepository: MunicipalityRepository;
  knowledgeItemRepository: KnowledgeItemRepository; // was sourceEventRepository
  userRepository: UserRepository;
  crawlerService: CrawlerService;
  contentExtractorService: ContentExtractorService;
  categorizerService: CategorizerService;
}
```

Key changes in the item creation (near end of function):

```typescript
// Replace SourceEvent creation with KnowledgeItem creation
const itemsToCreate: Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">[] =
  newItems.map((item, i) => ({
    municipalityId: job.municipalityId,
    title: item.title.slice(0, 200),
    content: item.description,
    type: "event" as const,
    category: categories[i] ?? "ostatni",
    sourceType: "crawl" as const,
    sourceId: crawlJobId,
    sourceUrl: item.sourceUrl,
    contentHash: deps.crawlerService.computeHash(
      `${item.title}|${item.description ?? ""}`,
    ),
    date: item.date ?? new Date(),
    dateEnd: null,
    confidence: 0.7,
    verified: false,
    relevance: 0.5,
    tags: [],
    metadata: {},
    createdBy,
  }));

if (itemsToCreate.length > 0) {
  await deps.knowledgeItemRepository.createMany(itemsToCreate);
}
```

Also update deduplication to use `knowledgeItemRepository.findByContentHash`.

**Step 3: Run TypeScript check**

Run: `npx tsc --noEmit`
Expected: No errors

**Step 4: Commit**

```bash
git add src/infrastructure/adapters/web-crawl-adapter.ts src/application/use-cases/execute-crawl.ts
git commit -m "refactor: migrate execute-crawl to produce KnowledgeItems"
```

---

### Task 10: Update Container + All Callers

**Files:**

- Modify: `src/container/index.ts` — add new repos, adapter registry
- Modify: `src/app/api/crawl/start/route.ts` — update deps passed to executeCrawl
- Modify: `src/app/api/cron/crawl/route.ts` — same
- Modify: `src/app/api/onboarding/complete/route.ts` — same
- Modify: `src/application/use-cases/generate-draft.ts` — read from KnowledgeItem instead of SourceEvent
- Modify: `src/application/use-cases/complete-onboarding.ts` — create KnowledgeItems instead of SourceEvents

**Step 1: Update DI container**

Add to `src/container/index.ts`:

```typescript
// New imports
import { KnowledgeItemRepositoryImpl } from "@/infrastructure/database/repositories/knowledge-item-repository-impl";
import { MunicipalitySourceRepositoryImpl } from "@/infrastructure/database/repositories/municipality-source-repository-impl";
import type { KnowledgeItemRepository } from "@/domain/repositories/knowledge-item-repository";
import type { MunicipalitySourceRepository } from "@/domain/repositories/municipality-source-repository";

// Add to Container interface:
knowledgeItemRepository: KnowledgeItemRepository;
municipalitySourceRepository: MunicipalitySourceRepository;

// Add to getContainer() initialization:
knowledgeItemRepository: new KnowledgeItemRepositoryImpl(db),
municipalitySourceRepository: new MunicipalitySourceRepositoryImpl(db),
```

**Step 2: Update API routes**

In all three routes (`crawl/start`, `cron/crawl`, `onboarding/complete`), change `sourceEventRepository` to `knowledgeItemRepository` in the deps passed to `executeCrawl`.

**Step 3: Update completeOnboarding use case**

In `src/application/use-cases/complete-onboarding.ts`, change from creating SourceEvents to creating KnowledgeItems:

```typescript
// Change deps interface
interface CompleteOnboardingDeps {
  municipalityRepository: MunicipalityRepository;
  userRepository: UserRepository;
  knowledgeItemRepository: KnowledgeItemRepository; // was sourceEventRepository
}

// Change item creation in the loop
await deps.knowledgeItemRepository.create({
  municipalityId,
  title: newsItem.title,
  content: newsItem.description,
  type: "event",
  category: "import",
  sourceType: "manual",
  sourceId: null,
  sourceUrl: null,
  contentHash: null,
  date: newsItem.date ?? new Date(),
  dateEnd: null,
  confidence: 1.0,
  verified: false,
  relevance: 0.5,
  tags: [],
  metadata: {},
  createdBy: userId,
});
```

**Step 4: Update generateDraft use case**

In `src/application/use-cases/generate-draft.ts`, change `sourceEventRepo` to `knowledgeItemRepo` and update the type references. The data mapping to the prompt stays the same (title, description→content, eventDate→date, category).

**Step 5: Run TypeScript check**

Run: `npx tsc --noEmit`
Expected: No errors

**Step 6: Run all tests**

Run: `yarn test`
Expected: All pass

**Step 7: Commit**

```bash
git add -A
git commit -m "refactor: wire KnowledgeItem through container, use cases, and API routes"
```

---

### Task 11: Update Validators

**Files:**

- Create: `src/application/validators/knowledge-item.ts`
- Modify: `src/application/validators/index.ts`

**Step 1: Write the failing test**

Create `src/application/validators/knowledge-item.test.ts`:

```typescript
import { describe, it, expect } from "vitest";
import { createKnowledgeItemSchema } from "./knowledge-item";

describe("createKnowledgeItemSchema", () => {
  it("should validate a minimal event item", () => {
    const result = createKnowledgeItemSchema.safeParse({
      title: "Slavnosti vína",
      type: "event",
    });
    expect(result.success).toBe(true);
  });

  it("should reject empty title", () => {
    const result = createKnowledgeItemSchema.safeParse({
      title: "",
      type: "event",
    });
    expect(result.success).toBe(false);
  });

  it("should reject invalid type", () => {
    const result = createKnowledgeItemSchema.safeParse({
      title: "Test",
      type: "invalid_type",
    });
    expect(result.success).toBe(false);
  });

  it("should accept full item with all fields", () => {
    const result = createKnowledgeItemSchema.safeParse({
      title: "Rekonstrukce chodníku",
      content: "Oprava chodníku v ulici Hlavní",
      type: "event",
      category: "stavby",
      date: "2025-06-15",
      dateEnd: "2025-08-30",
    });
    expect(result.success).toBe(true);
  });
});
```

**Step 2: Run test to verify it fails**

Run: `npx vitest run src/application/validators/knowledge-item.test.ts`
Expected: FAIL

**Step 3: Write the implementation**

```typescript
// src/application/validators/knowledge-item.ts
import { z } from "zod";
import { KNOWLEDGE_ITEM_TYPES } from "@/domain/value-objects/knowledge-item-type";

export const createKnowledgeItemSchema = z.object({
  title: z.string().min(1, "Název je povinný").max(200),
  content: z.string().max(10000).optional(),
  type: z.enum(KNOWLEDGE_ITEM_TYPES),
  category: z.string().max(50).optional(),
  date: z.string().date().optional(),
  dateEnd: z.string().date().optional(),
});

export type CreateKnowledgeItemInput = z.infer<
  typeof createKnowledgeItemSchema
>;
```

**Step 4: Update validators index**

Add to `src/application/validators/index.ts`:

```typescript
export {
  createKnowledgeItemSchema,
  type CreateKnowledgeItemInput,
} from "./knowledge-item";
```

**Step 5: Run tests**

Run: `yarn test`
Expected: All pass

**Step 6: Commit**

```bash
git add src/application/validators/knowledge-item.ts src/application/validators/knowledge-item.test.ts src/application/validators/index.ts
git commit -m "feat: add KnowledgeItem Zod validator with tests"
```

---

### Task 12: Sync DB + Build Verification

**Step 1: Push schema to database**

Run: `yarn db:push`
Expected: New tables `knowledge_items` and `municipality_sources` created

**Step 2: Full TypeScript check**

Run: `npx tsc --noEmit`
Expected: Zero errors

**Step 3: Run all tests**

Run: `yarn test`
Expected: All pass

**Step 4: Production build**

Run: `yarn build`
Expected: Build succeeds, all routes listed

**Step 5: Commit any remaining changes**

```bash
git add -A
git commit -m "chore: verify build and DB sync for knowledge pipeline foundation"
```

---

## Summary of Changes

| Layer               | Added                                                                         | Modified                                                          |
| ------------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| **DB Schema**       | `knowledge-items.ts`, `municipality-sources.ts`                               | `schema/index.ts`                                                 |
| **Domain Entities** | `knowledge-item.ts`, `municipality-source.ts`                                 | `entities/index.ts`                                               |
| **Domain Repos**    | `knowledge-item-repository.ts`, `municipality-source-repository.ts`           | `repositories/index.ts`                                           |
| **Domain Services** | `source-adapter.ts`                                                           | `services/index.ts`                                               |
| **Value Objects**   | `knowledge-item-type.ts` + test                                               | `value-objects/index.ts`                                          |
| **Infra Repos**     | `knowledge-item-repository-impl.ts`, `municipality-source-repository-impl.ts` | —                                                                 |
| **Infra Adapters**  | `web-crawl-adapter.ts`                                                        | —                                                                 |
| **Use Cases**       | —                                                                             | `execute-crawl.ts`, `complete-onboarding.ts`, `generate-draft.ts` |
| **Validators**      | `knowledge-item.ts` + test                                                    | `validators/index.ts`                                             |
| **Container**       | —                                                                             | `container/index.ts`                                              |
| **API Routes**      | —                                                                             | `crawl/start`, `cron/crawl`, `onboarding/complete`                |

## What's Next (Phase 2)

After this foundation, Phase 2 will implement the **Document Upload Pipeline**:

- File storage abstraction (Vercel Blob)
- Upload entity + schema
- Document text extraction (PDF, DOCX, images)
- AI processing (document → KnowledgeItems)
- Upload API route + UI component
