import { eq, and, desc, isNotNull } from "drizzle-orm";
import type { ChroniclePreparation } from "@/domain/entities/chronicle-preparation";
import type { ChroniclePreparationRepository } from "@/domain/repositories/chronicle-preparation-repository";
import type { Database } from "../client";
import { chroniclePreparations } from "../schema";

export class ChroniclePreparationRepositoryImpl implements ChroniclePreparationRepository {
  constructor(private db: Database) {}

  private toEntity(
    row: typeof chroniclePreparations.$inferSelect,
  ): ChroniclePreparation {
    return {
      id: row.id,
      municipalityId: row.municipalityId,
      year: row.year,
      userId: row.userId,
      sectionCoverage:
        row.sectionCoverage as ChroniclePreparation["sectionCoverage"],
      chatHistory: row.chatHistory as ChroniclePreparation["chatHistory"],
      curatedData: row.curatedData as ChroniclePreparation["curatedData"],
      status: row.status as ChroniclePreparation["status"],
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  async findById(id: string): Promise<ChroniclePreparation | null> {
    const [row] = await this.db
      .select()
      .from(chroniclePreparations)
      .where(eq(chroniclePreparations.id, id))
      .limit(1);
    return row ? this.toEntity(row) : null;
  }

  async findByMunicipalityAndYear(
    municipalityId: string,
    year: number,
  ): Promise<ChroniclePreparation | null> {
    const [row] = await this.db
      .select()
      .from(chroniclePreparations)
      .where(
        and(
          eq(chroniclePreparations.municipalityId, municipalityId),
          eq(chroniclePreparations.year, year),
        ),
      )
      .orderBy(desc(chroniclePreparations.createdAt))
      .limit(1);
    return row ? this.toEntity(row) : null;
  }

  async findLatestWithCuratedData(
    municipalityId: string,
    year: number,
  ): Promise<ChroniclePreparation | null> {
    const [row] = await this.db
      .select()
      .from(chroniclePreparations)
      .where(
        and(
          eq(chroniclePreparations.municipalityId, municipalityId),
          eq(chroniclePreparations.year, year),
          isNotNull(chroniclePreparations.curatedData),
        ),
      )
      .orderBy(desc(chroniclePreparations.createdAt))
      .limit(1);
    return row ? this.toEntity(row) : null;
  }

  async create(
    data: Omit<ChroniclePreparation, "id" | "createdAt" | "updatedAt">,
  ): Promise<ChroniclePreparation> {
    const [row] = await this.db
      .insert(chroniclePreparations)
      .values(data)
      .returning();
    return this.toEntity(row);
  }

  async update(
    id: string,
    data: Partial<
      Pick<
        ChroniclePreparation,
        "sectionCoverage" | "chatHistory" | "status" | "curatedData"
      >
    >,
  ): Promise<ChroniclePreparation> {
    const [row] = await this.db
      .update(chroniclePreparations)
      .set(data)
      .where(eq(chroniclePreparations.id, id))
      .returning();
    return this.toEntity(row);
  }
}
