import { describe, it, expect, vi } from "vitest";
import type { ApiToken } from "@/domain/entities";

const tokens: ApiToken[] = [];
vi.mock("@/infrastructure/auth/auth", () => ({
  auth: async () => ({ user: { id: "u1", municipalityId: "m1" } }),
}));
vi.mock("@/container", () => ({
  getContainer: () => ({
    apiTokenRepository: {
      create: async (
        data: Omit<ApiToken, "id" | "createdAt" | "lastUsedAt" | "revokedAt">,
      ) => {
        const t = {
          ...data,
          id: `t${tokens.length + 1}`,
          createdAt: new Date(),
          lastUsedAt: null,
          revokedAt: null,
        };
        tokens.push(t);
        return t;
      },
      listByUser: async (userId: string) =>
        tokens.filter((t) => t.userId === userId && !t.revokedAt),
      revoke: async (id: string, userId: string) => {
        const t = tokens.find((x) => x.id === id && x.userId === userId);
        if (!t || t.revokedAt) return false;
        t.revokedAt = new Date();
        return true;
      },
    },
    userRepository: { findById: async () => null },
  }),
}));

const { GET, POST } = await import("../route");
const { DELETE } = await import("../[id]/route");

const post = (body: unknown) =>
  POST(
    new Request("http://localhost/api/tokens", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  );

describe("/api/tokens", () => {
  it("creates a token and shows it once", async () => {
    const res = await post({ name: "Notebook" });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.token).toMatch(/^dlm_/);
    expect(body.id).toBe("t1");

    const list = await (await GET()).json();
    expect(list.tokens).toHaveLength(1);
    expect(list.tokens[0].name).toBe("Notebook");
    expect(JSON.stringify(list)).not.toContain(body.token);
    expect(JSON.stringify(list)).not.toContain("tokenHash");
  });

  it("needs a name", async () => {
    expect((await post({ name: "" })).status).toBe(400);
    expect((await post({ name: "x".repeat(61) })).status).toBe(400);
  });

  it("revokes a token", async () => {
    const res = await DELETE(new Request("http://localhost/api/tokens/t1"), {
      params: Promise.resolve({ id: "t1" }),
    });
    expect(res.status).toBe(204);
    const again = await DELETE(new Request("http://localhost/api/tokens/t1"), {
      params: Promise.resolve({ id: "t1" }),
    });
    expect(again.status).toBe(404);
  });
});
