import { describe, it, expect, vi } from "vitest";
import { addMunicipalityForUser } from "../add-municipality-for-user";

const KALISTE = {
  ico: "00248363",
  name: "Obec Kaliště",
  region: "Kraj Vysočina",
  district: "Pelhřimov",
  address: "č.p. 92, 39451 Kaliště",
};

function setup(memberOf: { id: string; ico: string | null }[]) {
  const deps = {
    municipalityRepository: {
      findByIds: vi.fn(async (ids: string[]) =>
        memberOf.filter((m) => ids.includes(m.id)),
      ),
      create: vi.fn(async () => ({ id: "m-new" })),
      update: vi.fn(),
    },
    municipalityMemberRepository: {
      findMunicipalityIds: vi.fn(async () => memberOf.map((m) => m.id)),
      add: vi.fn(async () => {}),
    },
    userRepository: { update: vi.fn(async () => ({})) },
  };
  return deps;
}

describe("addMunicipalityForUser", () => {
  it("reuses the municipality the user already has with the same IČO", async () => {
    const deps = setup([{ id: "m1", ico: "00248363" }]);
    const result = await addMunicipalityForUser(
      deps as never,
      "user-1",
      KALISTE,
    );
    expect(result).toEqual({ municipalityId: "m1", created: false });
    expect(deps.municipalityRepository.create).not.toHaveBeenCalled();
    expect(deps.municipalityRepository.update).not.toHaveBeenCalled();
  });

  it("creates a new municipality even when another user has one with the same IČO", async () => {
    // Another user's municipality is never listed: findByIds only sees the
    // municipalities of this user.
    const deps = setup([{ id: "m-mine", ico: "11111111" }]);
    const result = await addMunicipalityForUser(
      deps as never,
      "user-1",
      KALISTE,
    );
    expect(result).toEqual({ municipalityId: "m-new", created: true });
    expect(deps.municipalityRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Obec Kaliště",
        ico: "00248363",
        region: "Kraj Vysočina",
        district: "Pelhřimov",
        websiteUrl: null,
      }),
    );
    expect(deps.municipalityMemberRepository.add).toHaveBeenCalledWith(
      "user-1",
      "m-new",
    );
    expect(deps.userRepository.update).toHaveBeenCalledWith("user-1", {
      onboardingCompleted: true,
    });
  });
});
