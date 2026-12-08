import { describe, it, expect, beforeEach } from "vitest";
import { createHash } from "node:crypto";
import type { ApiToken, User } from "@/domain/entities";
import {
  createApiToken,
  listApiTokens,
  resolveApiToken,
  revokeApiToken,
  type ApiTokenDeps,
} from "../api-tokens";

function fakeDeps() {
  const tokens: ApiToken[] = [];
  const users: Partial<User>[] = [
    { id: "u1", municipalityId: "m1" },
    { id: "u2", municipalityId: "m2" },
  ];
  const touched: string[] = [];
  const deps = {
    apiTokenRepository: {
      create: async (
        data: Omit<ApiToken, "id" | "createdAt" | "lastUsedAt" | "revokedAt">,
      ) => {
        const token: ApiToken = {
          ...data,
          id: `t${tokens.length + 1}`,
          createdAt: new Date(),
          lastUsedAt: null,
          revokedAt: null,
        };
        tokens.push(token);
        return token;
      },
      findByHash: async (hash: string) =>
        tokens.find((t) => t.tokenHash === hash) ?? null,
      listByUser: async (userId: string) =>
        tokens.filter((t) => t.userId === userId && !t.revokedAt),
      revoke: async (id: string, userId: string) => {
        const t = tokens.find(
          (x) => x.id === id && x.userId === userId && !x.revokedAt,
        );
        if (!t) return false;
        t.revokedAt = new Date();
        return true;
      },
      touch: async (id: string) => {
        touched.push(id);
        const t = tokens.find((x) => x.id === id);
        if (t) t.lastUsedAt = new Date();
      },
    },
    userRepository: {
      findById: async (id: string) =>
        (users.find((u) => u.id === id) as User | undefined) ?? null,
    },
  } as unknown as ApiTokenDeps;
  return { deps, tokens, touched };
}

describe("api tokens", () => {
  let f: ReturnType<typeof fakeDeps>;
  beforeEach(() => {
    f = fakeDeps();
  });

  it("creates a token that resolves to its user", async () => {
    const { token } = await createApiToken(f.deps, {
      userId: "u1",
      name: "Notebook",
    });
    expect(token.startsWith("dlm_")).toBe(true);
    expect(token.length).toBeGreaterThan(40);
    expect(await resolveApiToken(f.deps, token)).toEqual({
      tokenId: "t1",
      userId: "u1",
      municipalityId: "m1",
    });
  });

  it("stores only the hash", async () => {
    const { token, record } = await createApiToken(f.deps, {
      userId: "u1",
      name: "Notebook",
    });
    expect(record.tokenHash).not.toBe(token);
    expect(record.tokenHash).toBe(
      createHash("sha256").update(token).digest("hex"),
    );
    expect(record.prefix).toBe(token.slice(0, 12));
    expect(JSON.stringify(f.tokens)).not.toContain(token);
  });

  it("revoked token resolves to null", async () => {
    const { token, record } = await createApiToken(f.deps, {
      userId: "u1",
      name: "Notebook",
    });
    expect(await revokeApiToken(f.deps, "u1", record.id)).toBe(true);
    expect(await resolveApiToken(f.deps, token)).toBeNull();
  });

  it("unknown and malformed tokens resolve to null", async () => {
    await createApiToken(f.deps, { userId: "u1", name: "Notebook" });
    expect(await resolveApiToken(f.deps, "dlm_unknown")).toBeNull();
    expect(await resolveApiToken(f.deps, "")).toBeNull();
    expect(await resolveApiToken(f.deps, "Bearer abc")).toBeNull();
  });

  it("another user cannot revoke the token", async () => {
    const { token, record } = await createApiToken(f.deps, {
      userId: "u1",
      name: "Notebook",
    });
    expect(await revokeApiToken(f.deps, "u2", record.id)).toBe(false);
    expect(await resolveApiToken(f.deps, token)).not.toBeNull();
  });

  it("lists the user's tokens without secrets", async () => {
    await createApiToken(f.deps, { userId: "u1", name: "Notebook" });
    await createApiToken(f.deps, { userId: "u2", name: "Jiný" });
    const list = await listApiTokens(f.deps, "u1");
    expect(list).toHaveLength(1);
    expect(list[0]).toEqual({
      id: "t1",
      name: "Notebook",
      prefix: expect.stringMatching(/^dlm_/),
      createdAt: expect.any(Date),
      lastUsedAt: null,
    });
  });

  it("records use at most once a minute", async () => {
    const { token } = await createApiToken(f.deps, {
      userId: "u1",
      name: "Notebook",
    });
    await resolveApiToken(f.deps, token);
    await resolveApiToken(f.deps, token);
    expect(f.touched).toEqual(["t1"]);
  });
});
