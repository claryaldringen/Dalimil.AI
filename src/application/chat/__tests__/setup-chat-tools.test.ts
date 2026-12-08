import { describe, it, expect, vi, beforeEach } from "vitest";
import type { UIMessageStreamWriter } from "ai";
import type { Container } from "@/container";
import type { SetupUIMessage } from "@/lib/setup-chat";
import type { PlaceInfo } from "@/domain/services";

const startBackground = vi.fn(async () => {});
vi.mock("@/application/use-cases/start-municipality-background-work", () => ({
  startMunicipalityBackgroundWork: startBackground,
}));

const { buildSetupChatTools } = await import("../setup-chat-tools");

const KALISTE = {
  ico: "00248363",
  name: "Obec Kaliště",
  region: "Kraj Vysočina",
  district: "Pelhřimov",
  address: "č.p. 92, 39451 Kaliště",
};

function setup(municipalityId: string | null = null) {
  const municipality = {
    id: "m1",
    name: "Obec Kaliště",
    websiteUrl: null as string | null,
  };
  const container = {
    aresService: {
      findMunicipalityByIco: vi.fn(async (ico: string) =>
        ico === KALISTE.ico ? KALISTE : null,
      ),
      searchMunicipalities: vi.fn(async (_q: string) => [
        { ...KALISTE, ico: "1", district: "Jindřichův Hradec" },
        KALISTE,
      ]),
    },
    reverseGeocodingService: {
      findPlace: vi.fn(
        async (): Promise<PlaceInfo | null> => ({
          municipalityName: "Kaliště",
          partName: null,
          district: "Pelhřimov",
          region: "Kraj Vysočina",
          alternativeNames: [],
        }),
      ),
    },
    websiteDiscoveryService: {
      discoverWebsite: vi.fn(async () => "https://www.kaliste.cz"),
    },
    municipalityRepository: {
      findById: vi.fn(async () => municipality),
      findByIds: vi.fn(async (ids: string[]) =>
        ids.includes("m1") ? [{ id: "m1", ico: KALISTE.ico }] : [],
      ),
      create: vi.fn(async () => ({ id: "m1" })),
      update: vi.fn(async (_id: string, data: Record<string, unknown>) => {
        Object.assign(municipality, data);
        return municipality;
      }),
    },
    userRepository: { update: vi.fn(async () => ({})) },
    municipalityMemberRepository: {
      findMunicipalityIds: vi.fn(async () =>
        municipalityId ? [municipalityId] : [],
      ),
      add: vi.fn(async () => {}),
      remove: vi.fn(async () => {}),
    },
    knowledgeItemRepository: { create: vi.fn() },
    chronicleEntryRepository: {
      create: vi.fn(async (data: { year: number }) => ({ id: "e1", ...data })),
    },
    uploadRepository: { findById: vi.fn(async () => null) },
  };
  const written: { type: string; data: unknown }[] = [];
  const writer = {
    write: (part: { type: string; data: unknown }) => written.push(part),
    merge: () => {},
    onError: undefined,
  } as unknown as UIMessageStreamWriter<SetupUIMessage>;
  const state = { municipalityId, createdEntryId: null as string | null };
  const scheduleBackground = vi.fn();
  const tools = buildSetupChatTools({
    userId: "user-1",
    state,
    container: container as unknown as Container,
    writer,
    scheduleBackground,
  });
  return { tools, container, written, state, scheduleBackground };
}

const call = { toolCallId: "t", messages: [] };

/* eslint-disable @typescript-eslint/no-explicit-any */
const run = (tool: any, input: unknown) => tool.execute(input, call);

describe("setup chat tools", () => {
  beforeEach(() => startBackground.mockClear());

  it("confirmMunicipality needs approval and requestLocation runs on the client", () => {
    const { tools } = setup();
    expect((tools.confirmMunicipality as any).needsApproval).toBe(true);
    expect((tools.requestLocation as any).execute).toBeUndefined();
  });

  it("confirming a municipality in the setup chat adds it for the user", async () => {
    const { tools, container, state } = setup();
    await run(tools.confirmMunicipality, {
      ico: "00248363",
      name: "Kaliště",
      district: "Pelhřimov",
    });
    expect(container.municipalityMemberRepository.add).toHaveBeenCalledWith(
      "user-1",
      "m1",
    );
    expect(state.municipalityId).toBe("m1");
  });

  it("confirmMunicipality takes the data from ARES, not from the model", async () => {
    const { tools, container, written, state, scheduleBackground } = setup();
    const result = await run(tools.confirmMunicipality, {
      ico: "00248363",
      name: "Kaliště",
      district: "Pelhřimov",
    });

    expect(result).toMatchObject({ ok: true });
    expect(container.municipalityRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Obec Kaliště",
        ico: "00248363",
        district: "Pelhřimov",
        region: "Kraj Vysočina",
        websiteUrl: null,
      }),
    );
    expect(state.municipalityId).toBe("m1");
    expect(written).toContainEqual(
      expect.objectContaining({
        type: "data-setup",
        data: {
          kind: "municipality-confirmed",
          municipality: {
            name: "Obec Kaliště",
            district: "Pelhřimov",
            region: "Kraj Vysočina",
            ico: "00248363",
          },
        },
      }),
    );
    expect(scheduleBackground).not.toHaveBeenCalled();
    expect(startBackground).not.toHaveBeenCalled();
  });

  it("confirmMunicipality refuses an IČO that is not a municipality", async () => {
    const { tools, container, state } = setup();
    const result = await run(tools.confirmMunicipality, {
      ico: "12345678",
      name: "Kaliště",
      district: "Pelhřimov",
    });
    expect(result).toMatchObject({ ok: false });
    expect(container.municipalityRepository.create).not.toHaveBeenCalled();
    expect(state.municipalityId).toBeNull();
  });

  it("confirmMunicipality refuses a name that does not match the IČO", async () => {
    const { tools, container } = setup();
    const result = await run(tools.confirmMunicipality, {
      ico: "00248363",
      name: "Pelhřimov",
      district: "Pelhřimov",
    });
    expect(result).toMatchObject({ ok: false });
    expect(container.municipalityRepository.create).not.toHaveBeenCalled();
  });

  it("confirming the same municipality again reuses it", async () => {
    const { tools, container, state } = setup("m1");
    await run(tools.confirmMunicipality, {
      ico: "00248363",
      name: "Obec Kaliště",
      district: "Pelhřimov",
    });
    expect(container.municipalityRepository.create).not.toHaveBeenCalled();
    expect(container.municipalityRepository.update).not.toHaveBeenCalled();
    expect(state.municipalityId).toBe("m1");
  });

  it("setWebsite refuses private and non-http addresses", async () => {
    const { tools, container, written } = setup("m1");
    for (const url of ["http://localhost:3000", "ftp://obec.cz"]) {
      expect(await run(tools.setWebsite, { url })).toMatchObject({ ok: false });
    }
    expect(container.municipalityRepository.update).not.toHaveBeenCalled();

    const result = await run(tools.setWebsite, {
      url: "https://www.obec-kaliste.cz",
    });
    expect(result).toMatchObject({ ok: true });
    expect(container.municipalityRepository.update).toHaveBeenCalledWith("m1", {
      websiteUrl: "https://www.obec-kaliste.cz",
    });
    expect(written).toContainEqual(
      expect.objectContaining({
        type: "data-setup",
        data: {
          kind: "website-set",
          websiteUrl: "https://www.obec-kaliste.cz",
        },
      }),
    );
  });

  it("tools that need a municipality refuse before confirmation", async () => {
    const { tools, container } = setup(null);
    for (const [name, input] of [
      ["findWebsite", {}],
      ["setWebsite", { url: "https://www.kaliste.cz" }],
      ["createFirstChronicle", { year: 2025 }],
    ] as const) {
      expect(await run(tools[name], input)).toEqual({
        ok: false,
        error: "municipality not confirmed yet",
      });
    }
    expect(container.chronicleEntryRepository.create).not.toHaveBeenCalled();
  });

  it("createFirstChronicle creates the chronicle and starts background work once", async () => {
    const { tools, container, written, state } = setup("m1");
    const first = await run(tools.createFirstChronicle, { year: 2025 });
    const second = await run(tools.createFirstChronicle, { year: 2025 });

    expect(first).toEqual({ ok: true, entryId: "e1", year: 2025 });
    expect(second).toEqual(first);
    expect(container.chronicleEntryRepository.create).toHaveBeenCalledTimes(1);
    expect(startBackground).toHaveBeenCalledTimes(1);
    expect(state.createdEntryId).toBe("e1");
    expect(written).toContainEqual(
      expect.objectContaining({
        type: "data-setup",
        data: { kind: "chronicle-created", entryId: "e1" },
      }),
    );
  });

  it("createFirstChronicle succeeds even when background work cannot start", async () => {
    startBackground.mockRejectedValueOnce(new Error("after() unavailable"));
    const { tools, written, state } = setup("m1");
    const result = await run(tools.createFirstChronicle, { year: 2025 });

    // The chronicle exists, so the user must be taken to it.
    expect(result).toEqual({ ok: true, entryId: "e1", year: 2025 });
    expect(state.createdEntryId).toBe("e1");
    expect(written).toContainEqual(
      expect.objectContaining({
        type: "data-setup",
        data: { kind: "chronicle-created", entryId: "e1" },
      }),
    );
  });

  it("createFirstChronicle refuses a year in the future", async () => {
    const { tools, container } = setup("m1");
    const result = await run(tools.createFirstChronicle, {
      year: new Date().getFullYear() + 1,
    });
    expect(result).toMatchObject({ ok: false });
    expect(container.chronicleEntryRepository.create).not.toHaveBeenCalled();
  });

  it("findMunicipalityByLocation lists the municipality of the same district first", async () => {
    const { tools } = setup();
    const result = await run(tools.findMunicipalityByLocation, {
      lat: 49.43,
      lon: 15.3,
    });
    expect(result.ok).toBe(true);
    expect(result.place).toMatchObject({ municipalityName: "Kaliště" });
    expect(result.candidates[0]).toMatchObject({
      ico: "00248363",
      district: "Pelhřimov",
    });
  });

  it("findMunicipalityByLocation tries the other names at the location", async () => {
    const { tools, container } = setup();
    container.reverseGeocodingService.findPlace.mockResolvedValueOnce({
      municipalityName: "Zahrádka",
      partName: null,
      district: "Pelhřimov",
      region: null,
      alternativeNames: ["Kaliště"],
    });
    container.aresService.searchMunicipalities.mockImplementation(
      async (q: string) => (q === "Kaliště" ? [KALISTE] : []),
    );
    const result = await run(tools.findMunicipalityByLocation, {
      lat: 49.43,
      lon: 15.3,
    });
    expect(result.candidates.map((c: { ico: string }) => c.ico)).toEqual([
      "00248363",
    ]);
  });

  it("findWebsite suggests the address without the 'Obec' prefix first", async () => {
    const { tools, container } = setup("m1");
    const result = await run(tools.findWebsite, {});
    expect(result).toEqual({ ok: true, websiteUrl: "https://www.kaliste.cz" });
    expect(
      container.websiteDiscoveryService.discoverWebsite,
    ).toHaveBeenCalledWith("Kaliště");
  });
});
