/**
 * Binds a chronicle to a tool outside the app that writes into its
 * conversation: a Claude Code session (with `sessionId`, set by the plugin's
 * hooks) or a generic MCP client (`sessionId` null). `cursorMessageId` is
 * the last message the tool has seen.
 */
export interface ExternalLink {
  id: string;
  tokenId: string;
  entryId: string;
  sessionId: string | null;
  cursorMessageId: string | null;
  lastActivityAt: Date;
  createdAt: Date;
}
