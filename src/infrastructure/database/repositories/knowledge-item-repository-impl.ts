import {
  eq,
  and,
  or,
  gte,
  lte,
  isNull,
  isNotNull,
  count,
  inArray,
} from "drizzle-orm";
import type {
  KnowledgeItem,
  KnowledgeItemType,
  KnowledgeSourceType,
} from "@/domain/entities";
import type { KnowledgeItemRepository } from "@/domain/repositories";
import type { DateRange } from "@/domain/value-objects";
import type { Database } from "../client";
import { knowledgeItems } from "../schema";

/**
 * A date column holds a calendar day, and Drizzle sends it as the UTC day of
 * the instant. A day made at local midnight (new Date(2024, 0, 19)) is the
 * evening before in UTC east of Greenwich, so it is moved to UTC midnight of
 * its local day first; a day made at UTC midnight keeps its day.
 */
function atCalendarDay(date: Date | null | undefined): Date | null | undefined {
  if (!date) return date;
  const local = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const utc = Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate(),
  );
  // Already UTC midnight: that is the day meant.
  return new Date(date.getTime() === utc ? utc : local);
}

function withCalendarDays<
  T extends { date?: Date | null; dateEnd?: Date | null },
>(data: T): T {
  const out = { ...data };
  if ("date" in data) out.date = atCalendarDay(data.date);
  if ("dateEnd" in data) out.dateEnd = atCalendarDay(data.dateEnd);
  return out;
}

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

  async countByMunicipality(
    municipalityId: string,
    sourceTypes?: readonly KnowledgeSourceType[],
  ): Promise<number> {
    const [row] = await this.db
      .select({ n: count() })
      .from(knowledgeItems)
      .where(
        and(
          eq(knowledgeItems.municipalityId, municipalityId),
          sourceTypes
            ? inArray(knowledgeItems.sourceType, [...sourceTypes])
            : undefined,
        ),
      );
    return Number(row?.n ?? 0);
  }

  async findByMunicipality(
    municipalityId: string,
    filters?: {
      dateRange?: DateRange;
      includeUndated?: boolean;
      category?: string;
      type?: KnowledgeItemType;
      sourceType?: string;
      verified?: boolean;
    },
  ): Promise<KnowledgeItem[]> {
    const conditions = [eq(knowledgeItems.municipalityId, municipalityId)];
    if (filters?.dateRange) {
      const dateCondition = and(
        gte(knowledgeItems.date, filters.dateRange.from),
        lte(knowledgeItems.date, filters.dateRange.to),
      )!;
      if (filters.includeUndated) {
        conditions.push(or(dateCondition, isNull(knowledgeItems.date))!);
      } else {
        conditions.push(dateCondition);
      }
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
      .values(withCalendarDays(data))
      .returning();
    return item as KnowledgeItem;
  }

  async createMany(
    items: Omit<KnowledgeItem, "id" | "createdAt" | "updatedAt">[],
  ): Promise<KnowledgeItem[]> {
    if (items.length === 0) return [];
    return this.db
      .insert(knowledgeItems)
      .values(items.map(withCalendarDays))
      .onConflictDoNothing({
        target: [knowledgeItems.municipalityId, knowledgeItems.contentHash],
        // The unique index is partial; Postgres needs its predicate here.
        where: isNotNull(knowledgeItems.contentHash),
      })
      .returning() as Promise<KnowledgeItem[]>;
  }

  async update(
    id: string,
    data: Partial<KnowledgeItem>,
  ): Promise<KnowledgeItem> {
    const [item] = await this.db
      .update(knowledgeItems)
      .set(withCalendarDays(data))
      .where(eq(knowledgeItems.id, id))
      .returning();
    return item as KnowledgeItem;
  }

  async delete(id: string): Promise<void> {
    await this.db.delete(knowledgeItems).where(eq(knowledgeItems.id, id));
  }

  async deleteMany(municipalityId: string, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await this.db
      .delete(knowledgeItems)
      .where(
        and(
          eq(knowledgeItems.municipalityId, municipalityId),
          inArray(knowledgeItems.id, ids),
        ),
      );
  }

  async deleteBySource(
    municipalityId: string,
    sourceType: KnowledgeSourceType,
    sourceId: string,
  ): Promise<void> {
    await this.db
      .delete(knowledgeItems)
      .where(
        and(
          eq(knowledgeItems.municipalityId, municipalityId),
          eq(knowledgeItems.sourceType, sourceType),
          eq(knowledgeItems.sourceId, sourceId),
        ),
      );
  }
}
