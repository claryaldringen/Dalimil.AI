import type { ExternalLink } from "../entities";

export interface ExternalLinkRepository {
  /**
   * Binds a Claude Code session to a chronicle: one link per token and
   * session; binding again moves it (and resets the cursor when the
   * chronicle changes).
   */
  bindSession(
    tokenId: string,
    entryId: string,
    sessionId: string,
  ): Promise<ExternalLink>;
  findBySession(
    tokenId: string,
    sessionId: string,
  ): Promise<ExternalLink | null>;
  /** The link of a client without sessions (no plugin) to a chronicle. */
  findGeneric(tokenId: string, entryId: string): Promise<ExternalLink | null>;
  upsertGeneric(tokenId: string, entryId: string): Promise<ExternalLink>;
  /** Moves the cursor (the last message the tool has seen). */
  setCursor(id: string, messageId: string | null): Promise<void>;
  /** Records activity on every link of the token to the chronicle. */
  touchEntry(tokenId: string, entryId: string): Promise<void>;
  deleteSession(tokenId: string, sessionId: string): Promise<void>;
}
