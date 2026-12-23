// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest";
import { currentUsageScope, type UsageScope } from "@/lib/usage-scope";

let memberOf = ["m1"];
const initiateUpload = vi.fn(
  async (_deps: unknown, municipalityId: string) => ({
    id: "up1",
    municipalityId,
    status: "pending",
  }),
);
/** The usage scope the file was read in. */
let readIn: UsageScope | null = null;
const processUpload = vi.fn(async () => {
  readIn = currentUsageScope();
});
const chronicles: Record<string, { id: string; municipalityId: string }> = {
  e1: { id: "e1", municipalityId: "m1" },
  e2: { id: "e2", municipalityId: "m2" },
};
vi.mock("next/server", async (original) => ({
  ...(await original<object>()),
  after: (task: () => unknown) => task(),
}));
vi.mock("@/application/use-cases/process-upload", () => ({ processUpload }));
vi.mock("@/infrastructure/auth/auth", () => ({
  auth: async () => ({ user: { id: "u1" } }),
}));
vi.mock("@/application/use-cases/initiate-upload", () => ({ initiateUpload }));
vi.mock("@/container", () => ({
  getContainer: () => ({
    usageRecorded: async () => {},
    municipalityMemberRepository: {
      isMember: async (_u: string, m: string) => memberOf.includes(m),
    },
    chronicleEntryRepository: {
      findById: async (id: string) => chronicles[id] ?? null,
    },
  }),
}));

const { POST } = await import("../route");

function upload(municipalityId?: string, year?: string, chronicleId?: string) {
  const body = new FormData();
  body.append(
    "file",
    new File(["Zápis ze zastupitelstva"], "zapis.txt", { type: "text/plain" }),
  );
  if (municipalityId) body.append("municipalityId", municipalityId);
  if (year) body.append("year", year);
  if (chronicleId) body.append("chronicleId", chronicleId);
  return POST(
    new Request("http://localhost/api/uploads", { method: "POST", body }),
  );
}

describe("POST /api/uploads", () => {
  beforeEach(() => {
    memberOf = ["m1"];
    initiateUpload.mockClear();
    processUpload.mockClear();
    readIn = null;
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

  it("passes the chronicle year to the processing", async () => {
    await upload("m1", "2024");
    expect((processUpload.mock.calls[0] as unknown[])[2]).toBe(2024);
  });

  it("ignores a year that is not one", async () => {
    await upload("m1", "abc");
    expect((processUpload.mock.calls[0] as unknown[])[2]).toBeNull();
  });

  it("reads the file for the user and the chronicle it was attached in", async () => {
    await upload("m1", "2024", "e1");
    expect(readIn).toEqual({
      userId: "u1",
      municipalityId: "m1",
      chronicleEntryId: "e1",
      purpose: "document",
    });
  });

  it("reads it for no chronicle outside one, or for another municipality's", async () => {
    await upload("m1", "2024");
    expect(readIn).toMatchObject({
      municipalityId: "m1",
      chronicleEntryId: null,
    });
    await upload("m1", "2024", "e2");
    expect(readIn).toMatchObject({
      municipalityId: "m1",
      chronicleEntryId: null,
    });
  });
});
