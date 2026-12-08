import { eq, inArray, isNotNull } from "drizzle-orm";
import type { Municipality } from "@/domain/entities";
import type { MunicipalityRepository } from "@/domain/repositories";
import type { Database } from "../client";
import { municipalities } from "../schema";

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
}
