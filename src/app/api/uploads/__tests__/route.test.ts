// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";

let memberOf = ["m1"];
const initiateUpload = vi.fn(
  async (_deps: unknown, municipalityId: string) => ({
    id: "up1",
    municipalityId,
    status: "pending",
  }),
);
vi.mock("next/server", async (original) => ({
  ...(await original<object>()),
  after: () => {},
}));
vi.mock("@/infrastructure/auth/auth", () => ({
  auth: async () => ({ user: { id: "u1" } }),
}));
vi.mock("@/application/use-cases/initiate-upload", () => ({ initiateUpload }));
vi.mock("@/container", () => ({
  getContainer: () => ({
    municipalityMemberRepository: {
      isMember: async (_u: string, m: string) => memberOf.includes(m),
    },
  }),
}));

const { POST } = await import("../route");

function upload(municipalityId?: string) {
  const body = new FormData();
  body.append(
    "file",
    new File(["Zápis ze zastupitelstva"], "zapis.txt", { type: "text/plain" }),
  );
  if (municipalityId) body.append("municipalityId", municipalityId);
  return POST(
    new Request("http://localhost/api/uploads", { method: "POST", body }),
  );
}

describe("POST /api/uploads", () => {
  beforeEach(() => {
    memberOf = ["m1"];
    initiateUpload.mockClear();
  });

  it("refuses an upload to a municipality the user does not belong to", async () => {
    expect((await upload("m2")).status).toBe(404);
    expect(initiateUpload).not.toHaveBeenCalled();
  });

  it("refuses an upload that names no municipality", async () => {
    const res = await upload();
    expect(res.status).toBe(400);
    expect(initiateUpload).not.toHaveBeenCalled();
  });

  it("stores an upload under the given municipality", async () => {
    const res = await upload("m1");
    expect(res.status).toBe(200);
    expect(initiateUpload.mock.calls[0][1]).toBe("m1");
  });
});
