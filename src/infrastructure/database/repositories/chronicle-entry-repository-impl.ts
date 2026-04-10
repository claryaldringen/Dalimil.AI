import { eq, and, ne, or, isNull } from "drizzle-orm";
import type { ChronicleEntry } from "@/domain/entities";
import type { ChronicleEntryRepository } from "@/domain/repositories";
import type { EntryStatus } from "@/domain/value-objects";
import type { Database } from "../client";
import {
  chronicleEntries,
  chronicleEntrySourceEvents,
  chronicleEntryKnowledgeItems,
} from "../schema";

export class ChronicleEntryRepositoryImpl implements ChronicleEntryRepository {
  constructor(private db: Database) {}

  private toEntity(row: typeof chronicleEntries.$inferSelect): ChronicleEntry {
    return {
      ...row,
      generatingStatus:
        row.generatingStatus as ChronicleEntry["generatingStatus"],
    };
  }

  async findById(id: string): Promise<ChronicleEntry | null> {
    const [row] = await this.db
      .select()
      .from(chronicleEntries)
      .where(eq(chronicleEntries.id, id))
      .limit(1);
    return row ? this.toEntity(row) : null;
  }

  async findByMunicipality(
    municipalityId: string,
    filters?: { year?: number; status?: EntryStatus },
  ): Promise<ChronicleEntry[]> {
    const conditions = [eq(chronicleEntries.municipalityId, municipalityId)];
    if (filters?.year) conditions.push(eq(chronicleEntries.year, filters.year));
    if (filters?.status)
      conditions.push(eq(chronicleEntries.status, filters.status));

    const rows = await this.db
      .select()
      .from(chronicleEntries)
      .where(and(...conditions));
    return rows.map((row) => this.toEntity(row));
  }

  async create(
    data: Omit<ChronicleEntry, "id" | "createdAt" | "updatedAt">,
  ): Promise<ChronicleEntry> {
    const [row] = await this.db
      .insert(chronicleEntries)
      .values(data)
      .returning();
    return this.toEntity(row);
  }

  async update(
    id: string,
    data: Partial<ChronicleEntry>,
  ): Promise<ChronicleEntry> {
    const [row] = await this.db
      .update(chronicleEntries)
      .set(data)
      .where(eq(chronicleEntries.id, id))
      .returning();
    return this.toEntity(row);
  }

  async claimGenerating(id: string): Promise<boolean> {
    const rows = await this.db
      .update(chronicleEntries)
      .set({ generatingStatus: "generating" })
      .where(
        and(
          eq(chronicleEntries.id, id),
          or(
            isNull(chronicleEntries.generatingStatus),
            ne(chronicleEntries.generatingStatus, "generating"),
          ),
        ),
      )
      .returning({ id: chronicleEntries.id });
    return rows.length > 0;
  }

  async delete(id: string): Promise<void> {
    await this.db.delete(chronicleEntries).where(eq(chronicleEntries.id, id));
  }

  async linkSourceEvents(entryId: string, eventIds: string[]): Promise<void> {
    if (eventIds.length === 0) return;
    await this.db.insert(chronicleEntrySourceEvents).values(
      eventIds.map((eventId) => ({
        chronicleEntryId: entryId,
        sourceEventId: eventId,
      })),
    );
  }

  async unlinkSourceEvents(entryId: string, eventIds: string[]): Promise<void> {
    for (const eventId of eventIds) {
      await this.db
        .delete(chronicleEntrySourceEvents)
        .where(
          and(
            eq(chronicleEntrySourceEvents.chronicleEntryId, entryId),
            eq(chronicleEntrySourceEvents.sourceEventId, eventId),
          ),
        );
    }
  }

  async getSourceEventIds(entryId: string): Promise<string[]> {
    const rows = await this.db
      .select({ sourceEventId: chronicleEntrySourceEvents.sourceEventId })
      .from(chronicleEntrySourceEvents)
      .where(eq(chronicleEntrySourceEvents.chronicleEntryId, entryId));
    return rows.map((r) => r.sourceEventId);
  }

  async linkKnowledgeItems(entryId: string, itemIds: string[]): Promise<void> {
    if (itemIds.length === 0) return;
    await this.db.insert(chronicleEntryKnowledgeItems).values(
      itemIds.map((itemId) => ({
        chronicleEntryId: entryId,
        knowledgeItemId: itemId,
      })),
    );
  }

  async unlinkKnowledgeItems(
    entryId: string,
    itemIds: string[],
  ): Promise<void> {
    for (const itemId of itemIds) {
      await this.db
        .delete(chronicleEntryKnowledgeItems)
        .where(
          and(
            eq(chronicleEntryKnowledgeItems.chronicleEntryId, entryId),
            eq(chronicleEntryKnowledgeItems.knowledgeItemId, itemId),
          ),
        );
    }
  }

  async getKnowledgeItemIds(entryId: string): Promise<string[]> {
    const rows = await this.db
      .select({
        knowledgeItemId: chronicleEntryKnowledgeItems.knowledgeItemId,
      })
      .from(chronicleEntryKnowledgeItems)
      .where(eq(chronicleEntryKnowledgeItems.chronicleEntryId, entryId));
    return rows.map((r) => r.knowledgeItemId);
  }
}
