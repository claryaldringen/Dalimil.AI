import { and, asc, count, eq } from "drizzle-orm";
import type { MunicipalityMemberRepository } from "@/domain/repositories";
import type { Database } from "../client";
import { municipalityMembers } from "../schema";

export class MunicipalityMemberRepositoryImpl implements MunicipalityMemberRepository {
  constructor(private db: Database) {}

  async add(userId: string, municipalityId: string): Promise<void> {
    await this.db
      .insert(municipalityMembers)
      .values({ userId, municipalityId })
      .onConflictDoNothing();
  }

  async remove(userId: string, municipalityId: string): Promise<void> {
    await this.db
      .delete(municipalityMembers)
      .where(
        and(
          eq(municipalityMembers.userId, userId),
          eq(municipalityMembers.municipalityId, municipalityId),
        ),
      );
  }

  async isMember(userId: string, municipalityId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ userId: municipalityMembers.userId })
      .from(municipalityMembers)
      .where(
        and(
          eq(municipalityMembers.userId, userId),
          eq(municipalityMembers.municipalityId, municipalityId),
        ),
      )
      .limit(1);
    return row !== undefined;
  }

  async findMunicipalityIds(userId: string): Promise<string[]> {
    const rows = await this.db
      .select({ municipalityId: municipalityMembers.municipalityId })
      .from(municipalityMembers)
      .where(eq(municipalityMembers.userId, userId))
      .orderBy(asc(municipalityMembers.createdAt));
    return rows.map((r) => r.municipalityId);
  }

  async countMembers(municipalityId: string): Promise<number> {
    const [row] = await this.db
      .select({ n: count() })
      .from(municipalityMembers)
      .where(eq(municipalityMembers.municipalityId, municipalityId));
    return Number(row?.n ?? 0);
  }
}
