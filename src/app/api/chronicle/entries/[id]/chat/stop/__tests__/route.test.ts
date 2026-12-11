import { describe, it, expect, vi, beforeEach } from "vitest";

const entries: Record<string, { id: string; municipalityId: string }> = {
  e1: { id: "e1", municipalityId: "m1" },
  e2: { id: "e2", municipalityId: "m2" },
};
let memberOf = ["m1"];
let signedIn = true;
const stopChronicleTurn = vi.hoisted(() => vi.fn((_id: string) => true));
vi.mock("@/infrastructure/auth/auth", () => ({
  auth: async () => (signedIn ? { user: { id: "u1" } } : null),
}));
vi.mock("@/application/use-cases/run-chronicle-chat", async (original) => ({
  ...(await original<object>()),
  stopChronicleTurn,
}));
vi.mock("@/container", () => ({
  getContainer: () => ({
    chronicleEntryRepository: {
      findById: async (id: string) => entries[id] ?? null,
    },
    municipalityMemberRepository: {
      isMember: async (_u: string, m: string) => memberOf.includes(m),
    },
  }),
}));

const { POST } = await import("../route");

const stop = (id: string) =>
  POST(
    new Request(`http://localhost/api/chronicle/entries/${id}/chat/stop`, {
      method: "POST",
    }),
    { params: Promise.resolve({ id }) },
  );

describe("POST /api/chronicle/entries/[id]/chat/stop", () => {
  beforeEach(() => {
    memberOf = ["m1"];
    signedIn = true;
    stopChronicleTurn.mockClear();
  });

  it("stops Dalimil's answer in the chronicle's conversation", async () => {
    const res = await stop("e1");
    expect(res.status).toBe(204);
    expect(stopChronicleTurn).toHaveBeenCalledWith("e1");
  });

  it("answers 204 also when Dalimil is not answering", async () => {
    stopChronicleTurn.mockReturnValueOnce(false);
    expect((await stop("e1")).status).toBe(204);
  });

  it("does not stop a chronicle of another municipality", async () => {
    expect((await stop("e2")).status).toBe(404);
    expect((await stop("missing")).status).toBe(404);
    expect(stopChronicleTurn).not.toHaveBeenCalled();
  });

  it("refuses without a session", async () => {
    signedIn = false;
    expect((await stop("e1")).status).toBe(401);
    expect(stopChronicleTurn).not.toHaveBeenCalled();
  });
});
