import { and, asc, count, eq, isNull } from "drizzle-orm";
import type {
  ChroniclePurchase,
  NewChroniclePurchase,
} from "@/domain/entities";
import type {
  ChroniclePurchaseRepository,
  PurchaseState,
} from "@/domain/repositories";
import type { Database } from "../client";
import { chroniclePurchases } from "../schema";

export class ChroniclePurchaseRepositoryImpl implements ChroniclePurchaseRepository {
  constructor(private db: Database) {}

  async create(row: NewChroniclePurchase): Promise<ChroniclePurchase> {
    const [created] = await this.db
      .insert(chroniclePurchases)
      .values(row)
      .returning();
    return created;
  }

  async findPending(
    chronicleEntryId: string,
  ): Promise<ChroniclePurchase | null> {
    const [row] = await this.db
      .select()
      .from(chroniclePurchases)
      .where(
        and(
          eq(chroniclePurchases.chronicleEntryId, chronicleEntryId),
          eq(chroniclePurchases.status, "pending"),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async findByReference(reference: string): Promise<ChroniclePurchase | null> {
    const [row] = await this.db
      .select()
      .from(chroniclePurchases)
      .where(eq(chroniclePurchases.reference, reference))
      .limit(1);
    return row ?? null;
  }

  async listByChronicle(
    chronicleEntryId: string,
  ): Promise<ChroniclePurchase[]> {
    return this.db
      .select()
      .from(chroniclePurchases)
      .where(eq(chroniclePurchases.chronicleEntryId, chronicleEntryId))
      .orderBy(asc(chroniclePurchases.createdAt));
  }

  async countByChronicle(chronicleEntryId: string): Promise<number> {
    const [row] = await this.db
      .select({ total: count() })
      .from(chroniclePurchases)
      .where(eq(chroniclePurchases.chronicleEntryId, chronicleEntryId));
    return Number(row?.total ?? 0);
  }

  async apply(id: string, state: PurchaseState): Promise<ChroniclePurchase> {
    const [row] = await this.db
      .update(chroniclePurchases)
      .set(state)
      .where(eq(chroniclePurchases.id, id))
      .returning();
    if (!row) throw new Error(`Purchase ${id} does not exist.`);
    return row;
  }

  async markContinued(id: string): Promise<boolean> {
    const rows = await this.db
      .update(chroniclePurchases)
      .set({ continuedAt: new Date() })
      .where(
        and(
          eq(chroniclePurchases.id, id),
          isNull(chroniclePurchases.continuedAt),
        ),
      )
      .returning({ id: chroniclePurchases.id });
    return rows.length > 0;
  }
}
