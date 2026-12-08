import { createHash, randomBytes } from "node:crypto";
import type { ApiToken } from "@/domain/entities";
import type { ApiTokenRepository, UserRepository } from "@/domain/repositories";

/**
 * Personal access tokens for Claude Code and other MCP clients. The token is
 * a secret: only its SHA-256 hash is stored, it is returned once on creation
 * and never logged.
 */

export interface ApiTokenDeps {
  apiTokenRepository: ApiTokenRepository;
  userRepository: Pick<UserRepository, "findById">;
}

const TOKEN_PREFIX = "dlm_";
const TOUCH_INTERVAL_MS = 60_000;

export function hashApiToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function generateApiToken(): string {
  return TOKEN_PREFIX + randomBytes(32).toString("base64url");
}

export async function createApiToken(
  deps: ApiTokenDeps,
  input: { userId: string; name: string },
): Promise<{ token: string; record: ApiToken }> {
  const token = generateApiToken();
  const record = await deps.apiTokenRepository.create({
    userId: input.userId,
    name: input.name,
    tokenHash: hashApiToken(token),
    prefix: token.slice(0, 12),
  });
  return { token, record };
}

export async function listApiTokens(
  deps: ApiTokenDeps,
  userId: string,
): Promise<
  Array<Pick<ApiToken, "id" | "name" | "prefix" | "createdAt" | "lastUsedAt">>
> {
  const tokens = await deps.apiTokenRepository.listByUser(userId);
  return tokens.map(({ id, name, prefix, createdAt, lastUsedAt }) => ({
    id,
    name,
    prefix,
    createdAt,
    lastUsedAt,
  }));
}

export async function revokeApiToken(
  deps: ApiTokenDeps,
  userId: string,
  id: string,
): Promise<boolean> {
  return deps.apiTokenRepository.revoke(id, userId);
}

export async function resolveApiToken(
  deps: ApiTokenDeps,
  token: string,
): Promise<{
  tokenId: string;
  userId: string;
  municipalityId: string | null;
} | null> {
  if (!token.startsWith(TOKEN_PREFIX)) return null;
  const record = await deps.apiTokenRepository.findByHash(hashApiToken(token));
  if (!record || record.revokedAt) return null;
  const user = await deps.userRepository.findById(record.userId);
  if (!user) return null;

  const lastUsed = record.lastUsedAt?.getTime() ?? 0;
  if (Date.now() - lastUsed > TOUCH_INTERVAL_MS) {
    await deps.apiTokenRepository.touch(record.id);
  }
  return {
    tokenId: record.id,
    userId: user.id,
    municipalityId: user.municipalityId ?? null,
  };
}
