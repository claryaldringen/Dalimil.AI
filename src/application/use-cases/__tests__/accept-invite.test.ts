import { describe, it, expect, vi } from "vitest";
import type { Invite } from "@/domain/entities";
import { acceptInvite } from "../accept-invite";

const DAY = 24 * 60 * 60 * 1000;

function deps(
  invite: Partial<Invite> | null,
  opts: { member?: boolean; claims?: boolean } = {},
) {
  const stored = invite && {
    id: "i1",
    municipalityId: "m1",
    token: "abc",
    createdBy: "u0",
    expiresAt: new Date(Date.now() + DAY),
    usedAt: null,
    usedBy: null,
    createdAt: new Date(),
    ...invite,
  };
  return {
    inviteRepository: {
      findByToken: vi.fn(async () => stored as Invite | null),
      claim: vi.fn(async () => opts.claims ?? true),
    },
    municipalityMemberRepository: {
      isMember: vi.fn(async () => opts.member ?? false),
      add: vi.fn(async () => {}),
    },
  };
}

describe("acceptInvite", () => {
  it("an existing account accepts an invitation and becomes a member", async () => {
    const d = deps({});
    expect(await acceptInvite(d, "u1", "abc")).toEqual({
      ok: true,
      municipalityId: "m1",
    });
    expect(d.inviteRepository.claim).toHaveBeenCalledWith("i1", "u1");
    expect(d.municipalityMemberRepository.add).toHaveBeenCalledWith("u1", "m1");
    expect(d.inviteRepository.claim.mock.invocationCallOrder[0]).toBeLessThan(
      d.municipalityMemberRepository.add.mock.invocationCallOrder[0],
    );
  });

  it("refuses an expired, a used and an unknown invitation", async () => {
    expect(
      await acceptInvite(
        deps({ expiresAt: new Date(Date.now() - DAY) }),
        "u1",
        "abc",
      ),
    ).toEqual({ ok: false, reason: "expired" });
    expect(
      await acceptInvite(
        deps({ usedAt: new Date(), usedBy: "u2" }),
        "u1",
        "abc",
      ),
    ).toEqual({ ok: false, reason: "used" });
    expect(await acceptInvite(deps(null), "u1", "abc")).toEqual({
      ok: false,
      reason: "not-found",
    });
  });

  it("loses to someone who claimed it a moment earlier", async () => {
    const d = deps({}, { claims: false });
    expect(await acceptInvite(d, "u1", "abc")).toEqual({
      ok: false,
      reason: "used",
    });
    expect(d.municipalityMemberRepository.add).not.toHaveBeenCalled();
  });

  it("leaves the invitation for someone else when the user is already a member", async () => {
    const d = deps({}, { member: true });
    expect(await acceptInvite(d, "u1", "abc")).toEqual({
      ok: true,
      municipalityId: "m1",
    });
    expect(d.inviteRepository.claim).not.toHaveBeenCalled();
    expect(d.municipalityMemberRepository.add).not.toHaveBeenCalled();
  });
});
