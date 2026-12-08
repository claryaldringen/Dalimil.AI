import { and, desc, eq, isNull } from "drizzle-orm";
import type { ApiToken } from "@/domain/entities";
import type { ApiTokenRepository } from "@/domain/repositories";
import type { Database } from "../client";
import { apiTokens } from "../schema";

export class ApiTokenRepositoryImpl implements ApiTokenRepository {
  constructor(private db: Database) {}

  async create(
    data: Omit<ApiToken, "id" | "createdAt" | "lastUsedAt" | "revokedAt">,
  ): Promise<ApiToken> {
    const [token] = await this.db.insert(apiTokens).values(data).returning();
    return token;
  }

  async findByHash(tokenHash: string): Promise<ApiToken | null> {
    const [token] = await this.db
      .select()
      .from(apiTokens)
      .where(eq(apiTokens.tokenHash, tokenHash))
      .limit(1);
    return token ?? null;
  }

  async listByUser(userId: string): Promise<ApiToken[]> {
    return this.db
      .select()
      .from(apiTokens)
      .where(and(eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)))
      .orderBy(desc(apiTokens.createdAt));
  }

  async revoke(id: string, userId: string): Promise<boolean> {
    const revoked = await this.db
      .update(apiTokens)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(apiTokens.id, id),
          eq(apiTokens.userId, userId),
          isNull(apiTokens.revokedAt),
        ),
      )
      .returning({ id: apiTokens.id });
    return revoked.length > 0;
  }

  async touch(id: string): Promise<void> {
    await this.db
      .update(apiTokens)
      .set({ lastUsedAt: new Date() })
      .where(eq(apiTokens.id, id));
  }
}
