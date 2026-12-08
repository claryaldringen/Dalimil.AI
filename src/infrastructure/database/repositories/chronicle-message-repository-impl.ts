import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { planMessageSave } from "@/application/chat/plan-message-save";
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
      // Concurrent appends can share a position: keep their order stable.
      .orderBy(
        asc(chronicleMessages.position),
        asc(chronicleMessages.createdAt),
        asc(chronicleMessages.id),
      );
    return rows.map((row) => ({
      id: row.id,
      entryId: row.entryId,
      role: row.role,
      position: row.position,
      message: row.message,
      createdAt: row.createdAt,
    }));
  }

  async saveMessages(
    entryId: string,
    messages: Array<Pick<ChronicleMessage, "id" | "role" | "message">>,
    options?: { removeIds?: string[] },
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      // The stored content only of the messages being saved: an unchanged
      // one is not written again.
      const existing = await tx
        .select({
          id: chronicleMessages.id,
          position: chronicleMessages.position,
          role: chronicleMessages.role,
          message: sql<unknown>`case when ${inArray(
            chronicleMessages.id,
            messages.map((m) => m.id),
          )} then ${chronicleMessages.message} end`,
        })
        .from(chronicleMessages)
        .where(eq(chronicleMessages.entryId, entryId));
      const plan = planMessageSave(
        existing,
        messages,
        options?.removeIds ?? [],
      );
      const byId = new Map(messages.map((m) => [m.id, m]));

      if (plan.deletes.length > 0) {
        await tx
          .delete(chronicleMessages)
          .where(
            and(
              eq(chronicleMessages.entryId, entryId),
              inArray(chronicleMessages.id, plan.deletes),
            ),
          );
      }
      for (const id of plan.updates) {
        const m = byId.get(id)!;
        await tx
          .update(chronicleMessages)
          .set({ role: m.role, message: m.message })
          .where(
            and(
              eq(chronicleMessages.entryId, entryId),
              eq(chronicleMessages.id, id),
            ),
          );
      }
      if (plan.inserts.length > 0) {
        await tx.insert(chronicleMessages).values(
          plan.inserts.map(({ id, position }) => {
            const m = byId.get(id)!;
            return { id, entryId, role: m.role, position, message: m.message };
          }),
        );
      }
    });
  }
}
