/**
 * Personal access token for tools outside the app (Claude Code, MCP clients).
 * Only the SHA-256 hash of the token is stored; the token is shown once.
 */
export interface ApiToken {
  id: string;
  userId: string;
  name: string;
  tokenHash: string;
  /** First characters of the token, to tell tokens apart in the list. */
  prefix: string;
  createdAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
}
