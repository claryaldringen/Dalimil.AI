import { describe, it, expect, vi, beforeEach } from "vitest";

let members: string[] = [];
const memberRepo = {
  isMember: vi.fn(
    async (u: string, m: string) => m === "m1" && members.includes(u),
  ),
  remove: vi.fn(async (u: string) => {
    members = members.filter((x) => x !== u);
  }),
};
const userRepository = {
  findByMunicipality: vi.fn(async () =>
    members.map((id) => ({
      id,
      name: `Člověk ${id}`,
      email: `${id}@example.com`,
    })),
  ),
  delete: vi.fn(async () => {}),
};
const invites = [
  {
    id: "i1",
    municipalityId: "m1",
    token: "abc",
    expiresAt: new Date(Date.now() + 86_400_000),
    usedAt: null,
  },
  {
    id: "i2",
    municipalityId: "m1",
    token: "old",
    expiresAt: new Date(Date.now() - 86_400_000),
    usedAt: null,
  },
];
const inviteRepository = {
  findByMunicipality: vi.fn(async () => invites),
  findById: vi.fn(async (id: string) =>
    id === "other"
      ? { id, municipalityId: "m2" }
      : (invites.find((i) => i.id === id) ?? null),
  ),
  create: vi.fn(async (data: object) => ({ id: "i3", ...data })),
  delete: vi.fn(async () => {}),
};
let sessionUserId = "u1";

vi.mock("@/infrastructure/auth/auth", () => ({
  auth: async () => ({ user: { id: sessionUserId } }),
}));
vi.mock("@/container", () => ({
  getContainer: () => ({
    municipalityMemberRepository: memberRepo,
    municipalityRepository: {
      findById: async () => ({ id: "m1", name: "Testovací obec" }),
    },
    userRepository,
    inviteRepository,
  }),
}));

const membersRoute = await import("../members/route");
const memberRoute = await import("../members/[userId]/route");
const invitesRoute = await import("../invites/route");
const inviteRoute = await import("../invites/[inviteId]/route");
const municipalityRoute = await import("../route");

const ctx = <T extends object>(p: T) => ({
  params: Promise.resolve({ id: "m1", ...p }),
});
const req = (init?: RequestInit) => new Request("http://localhost/x", init);

describe("/api/municipalities/[id] people", () => {
  beforeEach(() => {
    members = ["u1", "u2"];
    sessionUserId = "u1";
    vi.clearAllMocks();
  });

  it("lists the members and says which one is you", async () => {
    const body = await (await membersRoute.GET(req(), ctx({}))).json();
    expect(body.members).toEqual([
      { id: "u1", name: "Člověk u1", email: "u1@example.com", you: true },
      { id: "u2", name: "Člověk u2", email: "u2@example.com", you: false },
    ]);
  });

  it("a member removes another member without touching their account", async () => {
    const res = await memberRoute.DELETE(
      req({ method: "DELETE" }),
      ctx({ userId: "u2" }),
    );
    expect(res.status).toBe(200);
    expect(memberRepo.remove).toHaveBeenCalledWith("u2", "m1");
    expect(userRepository.delete).not.toHaveBeenCalled();
  });

  it("does not remove yourself or a stranger here", async () => {
    expect(
      (
        await memberRoute.DELETE(
          req({ method: "DELETE" }),
          ctx({ userId: "u1" }),
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await memberRoute.DELETE(
          req({ method: "DELETE" }),
          ctx({ userId: "u9" }),
        )
      ).status,
    ).toBe(404);
    expect(memberRepo.remove).not.toHaveBeenCalled();
  });

  it("a removed member gets 404 for the municipality", async () => {
    await memberRoute.DELETE(req({ method: "DELETE" }), ctx({ userId: "u2" }));
    sessionUserId = "u2";
    expect((await municipalityRoute.GET(req(), ctx({}))).status).toBe(404);
    expect((await membersRoute.GET(req(), ctx({}))).status).toBe(404);
    expect(
      (await invitesRoute.POST(req({ method: "POST" }), ctx({}))).status,
    ).toBe(404);
  });

  it("creates an invitation valid for a week", async () => {
    const res = await invitesRoute.POST(req({ method: "POST" }), ctx({}));
    expect(res.status).toBe(201);
    const { invite } = await res.json();
    expect(invite.token).toMatch(/^[0-9a-f]{32}$/);
    const week = new Date(invite.expiresAt).getTime() - Date.now();
    expect(week).toBeGreaterThan(6.9 * 86_400_000);
    expect(inviteRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ municipalityId: "m1", createdBy: "u1" }),
    );
  });

  it("lists only the open invitations", async () => {
    const body = await (await invitesRoute.GET(req(), ctx({}))).json();
    expect(body.invites.map((i: { id: string }) => i.id)).toEqual(["i1"]);
  });

  it("cancels only an invitation of this municipality", async () => {
    expect(
      (
        await inviteRoute.DELETE(
          req({ method: "DELETE" }),
          ctx({ inviteId: "other" }),
        )
      ).status,
    ).toBe(404);
    expect(inviteRepository.delete).not.toHaveBeenCalled();
    expect(
      (
        await inviteRoute.DELETE(
          req({ method: "DELETE" }),
          ctx({ inviteId: "i1" }),
        )
      ).status,
    ).toBe(200);
    expect(inviteRepository.delete).toHaveBeenCalledWith("i1");
  });
});
