import type { SetupMessage } from "../entities/setup-message";

export interface SetupMessageRepository {
  /** The user's setup conversation in order. */
  findByUser(userId: string): Promise<SetupMessage[]>;
  /** Replaces the user's stored setup conversation with `messages` (in order). */
  saveConversation(
    userId: string,
    messages: Array<Pick<SetupMessage, "id" | "role" | "message">>,
  ): Promise<void>;
  /** Removes the setup conversation (after it moved into a chronicle). */
  deleteByUser(userId: string): Promise<void>;
}
