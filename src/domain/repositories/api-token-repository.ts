import type { ApiToken } from "../entities";

export interface ApiTokenRepository {
  create(
    data: Omit<ApiToken, "id" | "createdAt" | "lastUsedAt" | "revokedAt">,
  ): Promise<ApiToken>;
  findByHash(tokenHash: string): Promise<ApiToken | null>;
  /** Tokens of the user that are not revoked, newest first. */
  listByUser(userId: string): Promise<ApiToken[]>;
  /** Revokes the user's token. False when the user has no such active token. */
  revoke(id: string, userId: string): Promise<boolean>;
  /** Records that the token was used now. */
  touch(id: string): Promise<void>;
}
