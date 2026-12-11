import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Municipality } from "@/domain/entities";
import type { MunicipalityContext } from "@/domain/value-objects/municipality-context";

const lookupMunicipalityCode = vi.fn();
vi.mock("@/infrastructure/csu-elections/lookup-municipality-code", () => ({
  lookupMunicipalityCode,
}));

const forgetPublicData = vi.hoisted(() => vi.fn());
vi.mock("@/application/public-data/load-public-data", () => ({
  forgetPublicData,
}));

const { discoverMunicipalityContext } =
  await import("../discover-municipality-context");

const context: MunicipalityContext = {
  sourceUrl: "https://cs.wikipedia.org/wiki/Račice",
  lat: 49.6,
  lon: 15.2,
  summary: "Obec na Vysočině.",
  elevation: "450 m n. m.",
  geomorphologicalUnits: [],
  transportRoutes: [
    { type: "road_second_class", name: "II/150", description: null },
  ],
  waterBodies: [{ type: "stream", name: "Račický potok", description: null }],
  natureAreas: [{ type: "chko", name: "Žďárské vrchy", relation: "nearby" }],
  landmarks: [{ name: "Kaple", type: "kaple", description: null }],
  additionalFacts: ["První zmínka 1350."],
  discoveredAt: "2026-12-11T00:00:00.000Z",
};

function fakes() {
  const municipality = {
    id: "m1",
    name: "Račice",
    region: "Vysočina",
    district: "Žďár nad Sázavou",
    ico: "00294900",
    cisObce: null,
  } as unknown as Municipality;
  return {
    municipalityRepository: {
      findById: vi.fn(async () => municipality),
      update: vi.fn(async () => municipality),
    },
    // Not a dependency any more: here only to show nothing is saved to it.
    knowledgeItemRepository: {
      create: vi.fn(),
      createMany: vi.fn(),
    },
    municipalitySourceRepository: {
      findByMunicipalityAndAdapter: vi.fn(async () => null),
      create: vi.fn(async (s: object) => ({ id: "s1", ...s })),
    },
    contextDiscoveryService: {
      discoverContext: vi.fn(async () => context),
    },
    chmuService: {
      findNearestMeteoStation: vi.fn(async () => ({
        id: "0-20000-0-11659",
        name: "Přibyslav",
      })),
      findNearestHydroStations: vi.fn(async () => []),
    },
  };
}

describe("discoverMunicipalityContext", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // The use case logs the codes and the station it set.
    vi.spyOn(console, "log").mockImplementation(() => {});
    lookupMunicipalityCode.mockResolvedValue({
      cisObce: "596612",
      nutsOkres: "CZ0635",
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("creates no knowledge item from the discovered context", async () => {
    const deps = fakes();
    await discoverMunicipalityContext(deps as never, "m1");

    expect(deps.knowledgeItemRepository.createMany).not.toHaveBeenCalled();
    expect(deps.knowledgeItemRepository.create).not.toHaveBeenCalled();
  });

  it("keeps the context, the ČSÚ codes and the weather station", async () => {
    const deps = fakes();
    await discoverMunicipalityContext(deps as never, "m1");

    const updates = deps.municipalityRepository.update.mock.calls.map(
      (c) => (c as unknown[])[1],
    );
    expect(updates).toContainEqual(expect.objectContaining({ context }));
    expect(updates).toContainEqual({ cisObce: "596612", nutsOkres: "CZ0635" });
    expect(deps.municipalitySourceRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        municipalityId: "m1",
        adapterId: "chmu_weather",
        config: { stationId: "0-20000-0-11659", stationName: "Přibyslav" },
      }),
    );
    expect(updates.at(-1)).toEqual({
      contextDiscoveryStep: null,
      contextDiscoveryDetail: null,
    });
  });

  it("forgets the public data read before the codes and the station were found", async () => {
    const deps = fakes();
    await discoverMunicipalityContext(deps as never, "m1");
    expect(forgetPublicData).toHaveBeenCalledWith("m1");
  });
});
