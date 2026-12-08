import { eq } from "drizzle-orm";
import type { ChronicleDraftRepository } from "@/domain/repositories";
import type { Database } from "../client";
import { chronicleDrafts } from "../schema";

export class ChronicleDraftRepositoryImpl implements ChronicleDraftRepository {
  constructor(private db: Database) {}

  async get(userId: string) {
    const [row] = await this.db
      .select({ municipalityId: chronicleDrafts.municipalityId })
      .from(chronicleDrafts)
      .where(eq(chronicleDrafts.userId, userId))
      .limit(1);
    return row ?? null;
  }

  async setMunicipality(
    userId: string,
    municipalityId: string | null,
  ): Promise<void> {
    await this.db
      .insert(chronicleDrafts)
      .values({ userId, municipalityId })
      .onConflictDoUpdate({
        target: chronicleDrafts.userId,
        set: { municipalityId, updatedAt: new Date() },
      });
  }

  async clear(userId: string): Promise<void> {
    await this.db
      .delete(chronicleDrafts)
      .where(eq(chronicleDrafts.userId, userId));
  }
}
