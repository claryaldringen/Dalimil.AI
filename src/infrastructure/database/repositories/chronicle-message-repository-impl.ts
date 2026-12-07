import { asc, eq } from "drizzle-orm";
import type { ChronicleMessage } from "@/domain/entities/chronicle-message";
import type { ChronicleMessageRepository } from "@/domain/repositories/chronicle-message-repository";
import type { Database } from "../client";
import { chronicleMessages } from "../schema";

export class ChronicleMessageRepositoryImpl implements ChronicleMessageRepository {
  constructor(private db: Database) {}

  async findByEntry(entryId: string): Promise<ChronicleMessage[]> {
    const rows = await this.db
      .select()
      .from(chronicleMessages)
      .where(eq(chronicleMessages.entryId, entryId))
      .orderBy(asc(chronicleMessages.position));
    return rows.map((row) => ({
      id: row.id,
      entryId: row.entryId,
      role: row.role,
      position: row.position,
      message: row.message,
      createdAt: row.createdAt,
    }));
  }

  async saveConversation(
    entryId: string,
    messages: Array<Pick<ChronicleMessage, "id" | "role" | "message">>,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx
        .delete(chronicleMessages)
        .where(eq(chronicleMessages.entryId, entryId));
      if (messages.length === 0) return;
      await tx.insert(chronicleMessages).values(
        messages.map((m, position) => ({
          id: m.id,
          entryId,
          role: m.role,
          position,
          message: m.message,
        })),
      );
    });
  }
}
