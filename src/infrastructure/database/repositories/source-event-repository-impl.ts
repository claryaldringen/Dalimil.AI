import { eq, and, gte, lte, isNotNull } from "drizzle-orm";
import type { SourceEvent } from "@/domain/entities";
import type { SourceEventRepository } from "@/domain/repositories";
import type { DateRange } from "@/domain/value-objects";
import type { Database } from "../client";
import { sourceEvents } from "../schema";

export class SourceEventRepositoryImpl implements SourceEventRepository {
  constructor(private db: Database) {}

  async findById(id: string): Promise<SourceEvent | null> {
    const [event] = await this.db
      .select()
      .from(sourceEvents)
      .where(eq(sourceEvents.id, id))
      .limit(1);
    return event ?? null;
  }

  async findByMunicipality(
    municipalityId: string,
    filters?: { dateRange?: DateRange; category?: string },
  ): Promise<SourceEvent[]> {
    const conditions = [eq(sourceEvents.municipalityId, municipalityId)];
    if (filters?.dateRange) {
      conditions.push(gte(sourceEvents.eventDate, filters.dateRange.from));
      conditions.push(lte(sourceEvents.eventDate, filters.dateRange.to));
    }
    if (filters?.category) {
      conditions.push(eq(sourceEvents.category, filters.category));
    }

    return this.db
      .select()
      .from(sourceEvents)
      .where(and(...conditions));
  }

  async findByContentHash(
    municipalityId: string,
    contentHash: string,
  ): Promise<SourceEvent | null> {
    const [event] = await this.db
      .select()
      .from(sourceEvents)
      .where(
        and(
          eq(sourceEvents.municipalityId, municipalityId),
          isNotNull(sourceEvents.contentHash),
          eq(sourceEvents.contentHash, contentHash),
        ),
      )
      .limit(1);
    return event ?? null;
  }

  async create(
    data: Omit<SourceEvent, "id" | "createdAt" | "updatedAt">,
  ): Promise<SourceEvent> {
    const [event] = await this.db.insert(sourceEvents).values(data).returning();
    return event;
  }

  async createMany(
    events: Omit<SourceEvent, "id" | "createdAt" | "updatedAt">[],
  ): Promise<SourceEvent[]> {
    if (events.length === 0) return [];
    return this.db.insert(sourceEvents).values(events).returning();
  }

  async update(id: string, data: Partial<SourceEvent>): Promise<SourceEvent> {
    const [event] = await this.db
      .update(sourceEvents)
      .set(data)
      .where(eq(sourceEvents.id, id))
      .returning();
    return event;
  }

  async delete(id: string): Promise<void> {
    await this.db.delete(sourceEvents).where(eq(sourceEvents.id, id));
  }
}
