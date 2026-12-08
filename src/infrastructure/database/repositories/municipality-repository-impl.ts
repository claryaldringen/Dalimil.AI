import { eq, inArray, isNotNull, or } from "drizzle-orm";
import type { Municipality } from "@/domain/entities";
import type { MunicipalityRepository } from "@/domain/repositories";
import type { Database } from "../client";
import {
  aiGenerations,
  chronicleEntries,
  chronicleEntryKnowledgeItems,
  chronicleEntrySourceEvents,
  chronicleMessages,
  crawledPages,
  crawlJobs,
  externalLinks,
  invites,
  knowledgeItems,
  municipalities,
  municipalityMembers,
  municipalitySources,
  sourceEvents,
  uploads,
} from "../schema";

export class MunicipalityRepositoryImpl implements MunicipalityRepository {
  constructor(private db: Database) {}

  async findById(id: string): Promise<Municipality | null> {
    const [m] = await this.db
      .select()
      .from(municipalities)
      .where(eq(municipalities.id, id))
      .limit(1);
    return m ?? null;
  }

  async findByIds(ids: string[]): Promise<Municipality[]> {
    if (ids.length === 0) return [];
    return this.db
      .select()
      .from(municipalities)
      .where(inArray(municipalities.id, ids));
  }

  async findAll(): Promise<Municipality[]> {
    return this.db.select().from(municipalities);
  }

  async findAllWithWebsite(): Promise<Municipality[]> {
    return this.db
      .select()
      .from(municipalities)
      .where(isNotNull(municipalities.websiteUrl));
  }

  async create(
    data: Omit<Municipality, "id" | "createdAt" | "updatedAt">,
  ): Promise<Municipality> {
    const [m] = await this.db.insert(municipalities).values(data).returning();
    return m;
  }

  async update(id: string, data: Partial<Municipality>): Promise<Municipality> {
    const [m] = await this.db
      .update(municipalities)
      .set(data)
      .where(eq(municipalities.id, id))
      .returning();
    return m;
  }

  /**
   * Deletes the municipality with everything under it, children first, in
   * one transaction: not every foreign key cascades, and a half-deleted
   * municipality must not remain. Drafts pointing at it are set to null by
   * their foreign key.
   */
  async delete(id: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const entries = tx
        .select({ id: chronicleEntries.id })
        .from(chronicleEntries)
        .where(eq(chronicleEntries.municipalityId, id));
      const items = tx
        .select({ id: knowledgeItems.id })
        .from(knowledgeItems)
        .where(eq(knowledgeItems.municipalityId, id));
      const events = tx
        .select({ id: sourceEvents.id })
        .from(sourceEvents)
        .where(eq(sourceEvents.municipalityId, id));
      const jobs = tx
        .select({ id: crawlJobs.id })
        .from(crawlJobs)
        .where(eq(crawlJobs.municipalityId, id));

      await tx
        .delete(chronicleMessages)
        .where(inArray(chronicleMessages.entryId, entries));
      await tx
        .delete(chronicleEntryKnowledgeItems)
        .where(
          or(
            inArray(chronicleEntryKnowledgeItems.chronicleEntryId, entries),
            inArray(chronicleEntryKnowledgeItems.knowledgeItemId, items),
          ),
        );
      await tx
        .delete(chronicleEntrySourceEvents)
        .where(
          or(
            inArray(chronicleEntrySourceEvents.chronicleEntryId, entries),
            inArray(chronicleEntrySourceEvents.sourceEventId, events),
          ),
        );
      await tx
        .delete(externalLinks)
        .where(inArray(externalLinks.entryId, entries));
      await tx
        .delete(aiGenerations)
        .where(eq(aiGenerations.municipalityId, id));
      await tx
        .delete(chronicleEntries)
        .where(eq(chronicleEntries.municipalityId, id));
      await tx
        .delete(knowledgeItems)
        .where(eq(knowledgeItems.municipalityId, id));
      await tx.delete(sourceEvents).where(eq(sourceEvents.municipalityId, id));
      await tx.delete(uploads).where(eq(uploads.municipalityId, id));
      await tx
        .delete(crawledPages)
        .where(
          or(
            eq(crawledPages.municipalityId, id),
            inArray(crawledPages.crawlJobId, jobs),
          ),
        );
      await tx.delete(crawlJobs).where(eq(crawlJobs.municipalityId, id));
      await tx
        .delete(municipalitySources)
        .where(eq(municipalitySources.municipalityId, id));
      await tx.delete(invites).where(eq(invites.municipalityId, id));
      await tx
        .delete(municipalityMembers)
        .where(eq(municipalityMembers.municipalityId, id));
      await tx.delete(municipalities).where(eq(municipalities.id, id));
    });
  }
}
