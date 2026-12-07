import { and, eq, gt, isNull } from "drizzle-orm";
import type { Invite } from "@/domain/entities";
import type { InviteRepository } from "@/domain/repositories";
import type { Database } from "../client";
import { invites } from "../schema";

export class InviteRepositoryImpl implements InviteRepository {
  constructor(private db: Database) {}

  async findById(id: string): Promise<Invite | null> {
    const [invite] = await this.db
      .select()
      .from(invites)
      .where(eq(invites.id, id))
      .limit(1);
    return invite ?? null;
  }

  async findByToken(token: string): Promise<Invite | null> {
    const [invite] = await this.db
      .select()
      .from(invites)
      .where(eq(invites.token, token))
      .limit(1);
    return invite ?? null;
  }

  async findByMunicipality(municipalityId: string): Promise<Invite[]> {
    return this.db
      .select()
      .from(invites)
      .where(eq(invites.municipalityId, municipalityId));
  }

  async create(
    data: Omit<Invite, "id" | "createdAt" | "usedAt" | "usedBy">,
  ): Promise<Invite> {
    const [invite] = await this.db.insert(invites).values(data).returning();
    return invite;
  }

  async claim(id: string, usedBy: string): Promise<boolean> {
    const now = new Date();
    const claimed = await this.db
      .update(invites)
      .set({ usedAt: now, usedBy })
      .where(
        and(
          eq(invites.id, id),
          isNull(invites.usedAt),
          gt(invites.expiresAt, now),
        ),
      )
      .returning({ id: invites.id });
    return claimed.length > 0;
  }

  async delete(id: string): Promise<void> {
    await this.db.delete(invites).where(eq(invites.id, id));
  }
}
