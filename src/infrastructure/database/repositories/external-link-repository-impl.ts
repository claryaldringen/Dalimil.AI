import { and, eq, isNull } from "drizzle-orm";
import type { ExternalLink } from "@/domain/entities";
import type { ExternalLinkRepository } from "@/domain/repositories";
import type { Database } from "../client";
import { externalLinks } from "../schema";

export class ExternalLinkRepositoryImpl implements ExternalLinkRepository {
  constructor(private db: Database) {}

  async bindSession(
    tokenId: string,
    entryId: string,
    sessionId: string,
  ): Promise<ExternalLink> {
    const existing = await this.findBySession(tokenId, sessionId);
    const now = new Date();
    if (existing) {
      const [link] = await this.db
        .update(externalLinks)
        .set({
          entryId,
          lastActivityAt: now,
          ...(existing.entryId !== entryId && { cursorMessageId: null }),
        })
        .where(eq(externalLinks.id, existing.id))
        .returning();
      return link;
    }
    const [link] = await this.db
      .insert(externalLinks)
      .values({ tokenId, entryId, sessionId, lastActivityAt: now })
      .onConflictDoUpdate({
        target: [externalLinks.tokenId, externalLinks.sessionId],
        set: { entryId, lastActivityAt: now, cursorMessageId: null },
      })
      .returning();
    return link;
  }

  async findBySession(
    tokenId: string,
    sessionId: string,
  ): Promise<ExternalLink | null> {
    const [link] = await this.db
      .select()
      .from(externalLinks)
      .where(
        and(
          eq(externalLinks.tokenId, tokenId),
          eq(externalLinks.sessionId, sessionId),
        ),
      )
      .limit(1);
    return link ?? null;
  }

  async findGeneric(
    tokenId: string,
    entryId: string,
  ): Promise<ExternalLink | null> {
    const [link] = await this.db
      .select()
      .from(externalLinks)
      .where(
        and(
          eq(externalLinks.tokenId, tokenId),
          eq(externalLinks.entryId, entryId),
          isNull(externalLinks.sessionId),
        ),
      )
      .limit(1);
    return link ?? null;
  }

  async upsertGeneric(tokenId: string, entryId: string): Promise<ExternalLink> {
    const existing = await this.findGeneric(tokenId, entryId);
    if (existing) {
      const [link] = await this.db
        .update(externalLinks)
        .set({ lastActivityAt: new Date() })
        .where(eq(externalLinks.id, existing.id))
        .returning();
      return link;
    }
    const [link] = await this.db
      .insert(externalLinks)
      .values({ tokenId, entryId })
      .returning();
    return link;
  }

  async setCursor(id: string, messageId: string | null): Promise<void> {
    await this.db
      .update(externalLinks)
      .set({ cursorMessageId: messageId, lastActivityAt: new Date() })
      .where(eq(externalLinks.id, id));
  }

  async touchEntry(tokenId: string, entryId: string): Promise<void> {
    await this.db
      .update(externalLinks)
      .set({ lastActivityAt: new Date() })
      .where(
        and(
          eq(externalLinks.tokenId, tokenId),
          eq(externalLinks.entryId, entryId),
        ),
      );
  }

  async deleteSession(tokenId: string, sessionId: string): Promise<void> {
    await this.db
      .delete(externalLinks)
      .where(
        and(
          eq(externalLinks.tokenId, tokenId),
          eq(externalLinks.sessionId, sessionId),
        ),
      );
  }
}
