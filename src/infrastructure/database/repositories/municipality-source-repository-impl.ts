import { eq, and, sql } from "drizzle-orm";
import type { MunicipalitySource } from "@/domain/entities";
import type { MunicipalitySourceRepository } from "@/domain/repositories";
import type { Database } from "../client";
import { municipalitySources } from "../schema";

export class MunicipalitySourceRepositoryImpl implements MunicipalitySourceRepository {
  constructor(private db: Database) {}

  async findById(id: string): Promise<MunicipalitySource | null> {
    const [source] = await this.db
      .select()
      .from(municipalitySources)
      .where(eq(municipalitySources.id, id))
      .limit(1);
    return source ?? null;
  }

  async findByMunicipality(
    municipalityId: string,
  ): Promise<MunicipalitySource[]> {
    return this.db
      .select()
      .from(municipalitySources)
      .where(eq(municipalitySources.municipalityId, municipalityId));
  }

  async findByMunicipalityAndAdapter(
    municipalityId: string,
    adapterId: string,
  ): Promise<MunicipalitySource | null> {
    const [source] = await this.db
      .select()
      .from(municipalitySources)
      .where(
        and(
          eq(municipalitySources.municipalityId, municipalityId),
          eq(municipalitySources.adapterId, adapterId),
        ),
      )
      .limit(1);
    return source ?? null;
  }

  async findAllEnabled(): Promise<MunicipalitySource[]> {
    return this.db
      .select()
      .from(municipalitySources)
      .where(eq(municipalitySources.enabled, true));
  }

  async create(
    data: Omit<MunicipalitySource, "id" | "createdAt" | "updatedAt">,
  ): Promise<MunicipalitySource> {
    const [source] = await this.db
      .insert(municipalitySources)
      .values(data)
      .returning();
    return source;
  }

  async update(
    id: string,
    data: Partial<MunicipalitySource>,
  ): Promise<MunicipalitySource> {
    const [source] = await this.db
      .update(municipalitySources)
      .set(data)
      .where(eq(municipalitySources.id, id))
      .returning();
    return source;
  }

  async mergeConfigIf(
    municipalityId: string,
    adapterId: string,
    condition: { key: string; value: string },
    patch: Record<string, unknown>,
  ): Promise<boolean> {
    const merged = await this.db
      .update(municipalitySources)
      .set({
        config: sql`${municipalitySources.config} || ${JSON.stringify(patch)}::jsonb`,
      })
      .where(
        and(
          eq(municipalitySources.municipalityId, municipalityId),
          eq(municipalitySources.adapterId, adapterId),
          sql`${municipalitySources.config} ->> ${condition.key} = ${condition.value}`,
        ),
      )
      .returning({ id: municipalitySources.id });
    return merged.length > 0;
  }

  async delete(id: string): Promise<void> {
    await this.db
      .delete(municipalitySources)
      .where(eq(municipalitySources.id, id));
  }
}
