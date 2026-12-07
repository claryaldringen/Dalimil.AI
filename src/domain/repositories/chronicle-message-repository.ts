import type { ChronicleMessage } from "../entities/chronicle-message";

export interface ChronicleMessageRepository {
  /** Messages of a chronicle entry in conversation order. */
  findByEntry(entryId: string): Promise<ChronicleMessage[]>;
  /** Replaces the stored conversation of an entry with `messages` (in order). */
  saveConversation(
    entryId: string,
    messages: Array<Pick<ChronicleMessage, "id" | "role" | "message">>,
  ): Promise<void>;
}
