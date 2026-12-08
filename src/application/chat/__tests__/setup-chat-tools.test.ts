import { describe, it, expect, vi, beforeEach } from "vitest";
import type { UIMessageStreamWriter } from "ai";
import type { Container } from "@/container";
import type { SetupUIMessage } from "@/lib/setup-chat";
import type { PlaceInfo } from "@/domain/services";

const startBackground = vi.fn(async () => {});
const startWebsiteCrawl = vi.fn(async () => {});
vi.mock("@/application/use-cases/start-municipality-background-work", () => ({
  startMunicipalityBackgroundWork: startBackground,
  startWebsiteCrawl,
}));

const { buildSetupChatTools } = await import("../setup-chat-tools");

const KALISTE = {
  ico: "00248363",
  name: "Obec Kaliště",
  region: "Kraj Vysočina",
  district: "Pelhřimov",
  address: "č.p. 92, 39451 Kaliště",
};

function setup(
  municipalityId: string | null = null,
  { memberOf = municipalityId ? [municipalityId] : ([] as string[]) } = {},
) {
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
      discoverWebsite: vi.fn(
        async (
          _name: string,
          _onCheck?: (url: string, found: boolean) => void,
        ): Promise<string | null> => "https://www.kaliste.cz",
      ),
    },
    municipalityRepository: {
      findById: vi.fn(async (id: string) =>
        id === "m1"
          ? municipality
          : { id, name: "Testovací obec", district: null, websiteUrl: null },
      ),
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
      findMunicipalityIds: vi.fn(async () => memberOf),
      isMember: vi.fn(async (_u: string, id: string) => memberOf.includes(id)),
      add: vi.fn(async () => {}),
      remove: vi.fn(async () => {}),
    },
    chronicleDraftRepository: {
      setMunicipality: vi.fn(async () => {}),
      clear: vi.fn(async () => {}),
    },
    knowledgeItemRepository: { create: vi.fn() },
    chronicleEntryRepository: {
      create: vi.fn(async (data: { year: number }) => ({ id: "e1", ...data })),
      findByMunicipality: vi.fn(async (id: string) =>
        id === "m1"
          ? [{ id: "e-2024", year: 2024, period: null, municipalityId: "m1" }]
          : [],
      ),
      findById: vi.fn(async (id: string) =>
        id === "e-2024"
          ? { id: "e-2024", year: 2024, period: null, municipalityId: "m1" }
          : id === "e-foreign"
            ? { id: "e-foreign", year: 2024, municipalityId: "m9" }
            : null,
      ),
    },
    uploadRepository: { findById: vi.fn(async () => null) },
  };
  const written: { type: string; data: unknown }[] = [];
  const writer = {
    write: (part: { type: string; data: unknown }) => written.push(part),
    merge: () => {},
    onError: undefined,
  } as unknown as UIMessageStreamWriter<SetupUIMessage>;
  const state = {
    municipalityId,
    createdEntryId: null as string | null,
    openedEntryId: null as string | null,
  };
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
  beforeEach(() => {
    startBackground.mockClear();
    startWebsiteCrawl.mockClear();
  });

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
            id: "m1",
            name: "Obec Kaliště",
            district: "Pelhřimov",
            region: "Kraj Vysočina",
            ico: "00248363",
          },
        },
      }),
    );
    // A newly added municipality starts its background work.
    expect(startBackground).toHaveBeenCalledWith(
      container,
      "m1",
      "user-1",
      scheduleBackground,
    );
    expect(
      container.chronicleDraftRepository.setMunicipality,
    ).toHaveBeenCalledWith("user-1", "m1");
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

  it("reuses a municipality the user already has when confirmed again", async () => {
    const { tools, container, state } = setup("m1");
    await run(tools.confirmMunicipality, {
      ico: "00248363",
      name: "Obec Kaliště",
      district: "Pelhřimov",
    });
    expect(container.municipalityRepository.create).not.toHaveBeenCalled();
    expect(container.municipalityRepository.update).not.toHaveBeenCalled();
    expect(startBackground).not.toHaveBeenCalled();
    expect(state.municipalityId).toBe("m1");
  });

  it("settles an existing municipality the user picked", async () => {
    const { tools, container, state, written } = setup(null, {
      memberOf: ["m1", "m2"],
    });
    const result = await run(tools.useMunicipality, { municipalityId: "m2" });
    expect(result).toMatchObject({
      ok: true,
      municipality: { name: "Testovací obec" },
      existingYears: [],
    });
    expect(state.municipalityId).toBe("m2");
    expect(
      container.chronicleDraftRepository.setMunicipality,
    ).toHaveBeenCalledWith("user-1", "m2");
    expect(written).toContainEqual(
      expect.objectContaining({
        type: "data-setup",
        data: expect.objectContaining({ kind: "municipality-confirmed" }),
      }),
    );
  });

  it("refuses a municipality the user is not a member of", async () => {
    const { tools, container, state } = setup(null, { memberOf: ["m1"] });
    const result = await run(tools.useMunicipality, { municipalityId: "m2" });
    expect(result).toMatchObject({ ok: false });
    expect(state.municipalityId).toBeNull();
    expect(
      container.chronicleDraftRepository.setMunicipality,
    ).not.toHaveBeenCalled();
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
    expect(startWebsiteCrawl).toHaveBeenCalledTimes(1);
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
      ["createChronicle", { year: 2025 }],
    ] as const) {
      expect(await run(tools[name], input)).toEqual({
        ok: false,
        error: "municipality not confirmed yet",
      });
    }
    expect(container.chronicleEntryRepository.create).not.toHaveBeenCalled();
  });

  it("createChronicle creates the chronicle once, without background work", async () => {
    const { tools, container, written, state } = setup("m1");
    const first = await run(tools.createChronicle, { year: 2025 });
    const second = await run(tools.createChronicle, { year: 2025 });

    expect(first).toEqual({ ok: true, entryId: "e1", year: 2025 });
    expect(second).toEqual(first);
    expect(container.chronicleEntryRepository.create).toHaveBeenCalledTimes(1);
    expect(container.chronicleEntryRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({ municipalityId: "m1", year: 2025 }),
    );
    expect(startBackground).not.toHaveBeenCalled();
    expect(state.createdEntryId).toBe("e1");
    expect(written).toContainEqual(
      expect.objectContaining({
        type: "data-setup",
        data: { kind: "chronicle-created", entryId: "e1" },
      }),
    );
  });

  it("does not create a second chronicle for a year that exists and offers to open it", async () => {
    const { tools, container, state } = setup("m1");
    const result = await run(tools.createChronicle, { year: 2024 });
    expect(result).toEqual({
      ok: false,
      existing: { entryId: "e-2024", year: 2024 },
    });
    expect(container.chronicleEntryRepository.create).not.toHaveBeenCalled();
    expect(state.createdEntryId).toBeNull();
  });

  it("createChronicle refuses a year in the future", async () => {
    const { tools, container } = setup("m1");
    const result = await run(tools.createChronicle, {
      year: new Date().getFullYear() + 1,
    });
    expect(result).toMatchObject({ ok: false });
    expect(container.chronicleEntryRepository.create).not.toHaveBeenCalled();
  });

  it("openChronicle opens a chronicle of a member's municipality only", async () => {
    const { tools, state, written } = setup("m1");
    expect(
      await run(tools.openChronicle, { entryId: "e-foreign" }),
    ).toMatchObject({ ok: false });
    expect(await run(tools.openChronicle, { entryId: "e-2024" })).toEqual({
      ok: true,
      entryId: "e-2024",
      year: 2024,
    });
    expect(state.openedEntryId).toBe("e-2024");
    expect(written).toContainEqual(
      expect.objectContaining({
        type: "data-setup",
        data: { kind: "open-chronicle", entryId: "e-2024" },
      }),
    );
  });

  it("offerChoices is answered in the browser", () => {
    const { tools } = setup();
    expect((tools.offerChoices as any).execute).toBeUndefined();
  });

  it("searchMunicipality reports the register it searched", async () => {
    const { tools, written } = setup();
    const result = await run(tools.searchMunicipality, { name: "Kaliště" });
    expect(result.activity).toEqual([
      expect.objectContaining({
        label: expect.stringContaining("ARES"),
        href: expect.stringContaining("ares.gov.cz"),
        state: "done",
        note: expect.stringMatching(/2 obce/),
      }),
    ]);
    expect(written).toContainEqual(
      expect.objectContaining({
        type: "data-activity",
        data: expect.objectContaining({ toolCallId: "t" }),
      }),
    );
  });

  it("findWebsite reports the addresses it checked", async () => {
    const { tools, container } = setup("m1");
    container.websiteDiscoveryService.discoverWebsite.mockImplementationOnce(
      async (
        _name: string,
        onCheck?: (url: string, found: boolean) => void,
      ) => {
        onCheck?.("https://www.kaliste.cz", false);
        onCheck?.("https://www.obeckaliste.cz", true);
        return "https://www.obeckaliste.cz";
      },
    );
    const result = await run(tools.findWebsite, {});
    expect(result.websiteUrl).toBe("https://www.obeckaliste.cz");
    expect(result.activity).toEqual([
      {
        label: "www.kaliste.cz",
        href: "https://www.kaliste.cz",
        state: "done",
        note: "nenalezeno",
      },
      {
        label: "www.obeckaliste.cz",
        href: "https://www.obeckaliste.cz",
        state: "done",
        note: "nalezeno",
      },
    ]);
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
    expect(result).toMatchObject({
      ok: true,
      websiteUrl: "https://www.kaliste.cz",
    });
    expect(
      container.websiteDiscoveryService.discoverWebsite,
    ).toHaveBeenCalledWith("Kaliště", expect.any(Function));
  });
});
