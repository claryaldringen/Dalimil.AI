import { asc, eq } from "drizzle-orm";
import type { SetupMessage } from "@/domain/entities/setup-message";
import type { SetupMessageRepository } from "@/domain/repositories/setup-message-repository";
import type { Database } from "../client";
import { setupMessages } from "../schema";

export class SetupMessageRepositoryImpl implements SetupMessageRepository {
  constructor(private db: Database) {}

  async findByUser(userId: string): Promise<SetupMessage[]> {
    const rows = await this.db
      .select()
      .from(setupMessages)
      .where(eq(setupMessages.userId, userId))
      .orderBy(asc(setupMessages.position));
    return rows.map((row) => ({
      id: row.id,
      userId: row.userId,
      role: row.role,
      position: row.position,
      message: row.message,
      createdAt: row.createdAt,
    }));
  }

  async saveConversation(
    userId: string,
    messages: Array<Pick<SetupMessage, "id" | "role" | "message">>,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.delete(setupMessages).where(eq(setupMessages.userId, userId));
      if (messages.length === 0) return;
      await tx.insert(setupMessages).values(
        messages.map((m, position) => ({
          id: m.id,
          userId,
          role: m.role,
          position,
          message: m.message,
        })),
      );
    });
  }

  async deleteByUser(userId: string): Promise<void> {
    await this.db.delete(setupMessages).where(eq(setupMessages.userId, userId));
  }
}
