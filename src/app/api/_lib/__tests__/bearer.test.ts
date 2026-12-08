import { describe, it, expect, vi } from "vitest";

const resolveApiToken = vi.fn(async (_deps: unknown, token: string) =>
  token === "dlm_good"
    ? { tokenId: "t1", userId: "u1", municipalityId: "m1" }
    : null,
);
vi.mock("@/container", () => ({ getContainer: () => ({}) }));
vi.mock("@/application/use-cases/api-tokens", () => ({ resolveApiToken }));

const { authenticateBearer } = await import("../bearer");

const request = (authorization?: string) =>
  new Request("http://localhost/api/mcp", {
    headers: authorization ? { Authorization: authorization } : {},
  });

describe("authenticateBearer", () => {
  it("reads the token from the Authorization header", async () => {
    expect(await authenticateBearer(request("Bearer dlm_good"))).toEqual({
      tokenId: "t1",
      userId: "u1",
      municipalityId: "m1",
    });
  });

  it("refuses a missing, malformed or unknown token", async () => {
    expect(await authenticateBearer(request())).toBeNull();
    expect(await authenticateBearer(request("dlm_good"))).toBeNull();
    expect(await authenticateBearer(request("Basic dlm_good"))).toBeNull();
    expect(await authenticateBearer(request("Bearer dlm_bad"))).toBeNull();
  });
});
