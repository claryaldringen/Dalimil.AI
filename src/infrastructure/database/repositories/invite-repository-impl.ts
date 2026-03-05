import { eq } from "drizzle-orm";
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

  async markUsed(id: string, usedBy: string): Promise<Invite> {
    const [invite] = await this.db
      .update(invites)
      .set({ usedAt: new Date(), usedBy })
      .where(eq(invites.id, id))
      .returning();
    return invite;
  }

  async delete(id: string): Promise<void> {
    await this.db.delete(invites).where(eq(invites.id, id));
  }
}
