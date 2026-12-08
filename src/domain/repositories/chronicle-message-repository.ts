import type { ChronicleMessage } from "../entities/chronicle-message";

export interface ChronicleMessageRepository {
  /** Messages of a chronicle entry in conversation order. */
  findByEntry(entryId: string): Promise<ChronicleMessage[]>;
  /**
   * Stores messages of a conversation without rewriting it: known ids are
   * updated in place (unless unchanged), new ids are appended in the given
   * order, and only `removeIds` are deleted. Messages appended meanwhile by another writer
   * stay untouched.
   */
  saveMessages(
    entryId: string,
    messages: Array<Pick<ChronicleMessage, "id" | "role" | "message">>,
    options?: { removeIds?: string[] },
  ): Promise<void>;
}
