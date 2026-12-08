import { describe, it, expect, vi } from "vitest";
import type { Invite, User } from "@/domain/entities";
import {
  RegistrationError,
  getInviteStatus,
  registerUser,
  type RegisterUserDeps,
} from "../register-user";

const DAY = 24 * 60 * 60 * 1000;

function invite(overrides: Partial<Invite> = {}): Invite {
  return {
    id: "inv-1",
    municipalityId: "m-invited",
    token: "tok",
    createdBy: "admin",
    expiresAt: new Date(Date.now() + DAY),
    usedAt: null,
    usedBy: null,
    createdAt: new Date(),
    ...overrides,
  };
}

function setup({
  existingUser = null as User | null,
  storedInvite = null as Invite | null,
  claimSucceeds = true,
} = {}) {
  const created: User[] = [];
  const deps = {
    userRepository: {
      findByEmail: vi.fn(async () => existingUser),
      create: vi.fn(
        async (data: Omit<User, "id" | "createdAt" | "updatedAt">) => {
          const user = {
            ...data,
            id: `user-${created.length + 1}`,
            createdAt: new Date(),
            updatedAt: new Date(),
          };
          created.push(user);
          return user;
        },
      ),
      delete: vi.fn(async () => {}),
    },
    inviteRepository: {
      findByToken: vi.fn(async () => storedInvite),
      claim: vi.fn(async () => claimSucceeds),
    },
    municipalityMemberRepository: { add: vi.fn(async () => {}) },
    hashPassword: vi.fn(async (pw: string) => `hashed:${pw}`),
  };
  return { deps: deps as unknown as RegisterUserDeps, raw: deps, created };
}

const input = { name: "Jana", email: "jana@obec.cz", password: "tajneheslo" };

describe("registerUser", () => {
  it("creates a user without a municipality, so onboarding sets up a new one", async () => {
    const { deps, raw, created } = setup();

    const result = await registerUser(deps, input);

    expect(result).toEqual({ userId: "user-1", joinedMunicipality: false });
    expect(created[0]).toMatchObject({
      name: "Jana",
      email: "jana@obec.cz",
      hashedPassword: "hashed:tajneheslo",
      onboardingCompleted: false,
    });
    expect(created[0]).not.toHaveProperty("municipalityId");
    expect(raw.inviteRepository.findByToken).not.toHaveBeenCalled();
    expect(raw.municipalityMemberRepository.add).not.toHaveBeenCalled();
  });

  it("rejects an email that is already registered", async () => {
    const { deps, raw } = setup({ existingUser: { id: "x" } as User });

    await expect(registerUser(deps, input)).rejects.toMatchObject({
      code: "EMAIL_TAKEN",
    });
    expect(raw.userRepository.create).not.toHaveBeenCalled();
  });

  it("registering with an invitation makes the user a member of its municipality", async () => {
    const { deps, raw, created } = setup({ storedInvite: invite() });

    const result = await registerUser(deps, { ...input, inviteToken: "tok" });

    expect(result).toEqual({ userId: "user-1", joinedMunicipality: true });
    expect(created[0]).toMatchObject({ onboardingCompleted: true });
    expect(raw.inviteRepository.claim).toHaveBeenCalledWith("inv-1", "user-1");
    expect(raw.municipalityMemberRepository.add).toHaveBeenCalledWith(
      "user-1",
      "m-invited",
    );
  });

  it.each([
    ["missing", null],
    ["used", invite({ usedAt: new Date(), usedBy: "someone" })],
    ["expired", invite({ expiresAt: new Date(Date.now() - DAY) })],
  ])("rejects a %s invite without creating a user", async (_label, stored) => {
    const { deps, raw } = setup({ storedInvite: stored });

    await expect(
      registerUser(deps, { ...input, inviteToken: "tok" }),
    ).rejects.toBeInstanceOf(RegistrationError);
    expect(raw.userRepository.create).not.toHaveBeenCalled();
  });

  it("removes the new user when someone else used the invite first", async () => {
    const { deps, raw } = setup({
      storedInvite: invite(),
      claimSucceeds: false,
    });

    await expect(
      registerUser(deps, { ...input, inviteToken: "tok" }),
    ).rejects.toMatchObject({ code: "INVALID_INVITE" });
    expect(raw.userRepository.delete).toHaveBeenCalledWith("user-1");
    expect(raw.municipalityMemberRepository.add).not.toHaveBeenCalled();
  });
});

describe("getInviteStatus", () => {
  function statusDeps(stored: Invite | null) {
    return {
      inviteRepository: { findByToken: vi.fn(async () => stored) },
      municipalityRepository: {
        findById: vi.fn(async () => ({ id: "m-invited", name: "Horní Dolní" })),
      },
    } as unknown as Parameters<typeof getInviteStatus>[0];
  }

  it("returns the municipality name for a valid invite", async () => {
    expect(await getInviteStatus(statusDeps(invite()), "tok")).toEqual({
      status: "valid",
      municipalityName: "Horní Dolní",
    });
  });

  it.each([
    ["not-found", null],
    ["used", invite({ usedAt: new Date() })],
    ["expired", invite({ expiresAt: new Date(Date.now() - DAY) })],
  ] as const)("reports %s", async (status, stored) => {
    expect(await getInviteStatus(statusDeps(stored), "tok")).toEqual({
      status,
    });
  });
});
