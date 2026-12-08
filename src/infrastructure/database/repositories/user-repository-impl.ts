import { asc, eq, getTableColumns } from "drizzle-orm";
import type { User } from "@/domain/entities";
import type { UserRepository } from "@/domain/repositories";
import type { Database } from "../client";
import { municipalityMembers, users } from "../schema";

export class UserRepositoryImpl implements UserRepository {
  constructor(private db: Database) {}

  async findById(id: string): Promise<User | null> {
    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.id, id))
      .limit(1);
    return user ?? null;
  }

  async findByEmail(email: string): Promise<User | null> {
    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);
    return user ?? null;
  }

  /** Members of the municipality, earliest first. */
  async findByMunicipality(municipalityId: string): Promise<User[]> {
    return this.db
      .select(getTableColumns(users))
      .from(users)
      .innerJoin(municipalityMembers, eq(municipalityMembers.userId, users.id))
      .where(eq(municipalityMembers.municipalityId, municipalityId))
      .orderBy(asc(municipalityMembers.createdAt));
  }

  async create(
    data: Omit<User, "id" | "createdAt" | "updatedAt">,
  ): Promise<User> {
    const [user] = await this.db.insert(users).values(data).returning();
    return user;
  }

  async update(id: string, data: Partial<User>): Promise<User> {
    const [user] = await this.db
      .update(users)
      .set(data)
      .where(eq(users.id, id))
      .returning();
    return user;
  }

  async delete(id: string): Promise<void> {
    await this.db.delete(users).where(eq(users.id, id));
  }
}
