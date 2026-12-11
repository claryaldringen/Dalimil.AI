import { describe, it, expect, vi, beforeEach } from "vitest";

const forgetPublicData = vi.hoisted(() => vi.fn());
const sources = {
  findByMunicipalityAndAdapter: vi.fn(async () => null),
  create: vi.fn(async (data: object) => ({ id: "s1", ...data })),
  update: vi.fn(async (id: string, data: object) => ({ id, ...data })),
};

vi.mock("@/infrastructure/auth/auth", () => ({
  auth: async () => ({ user: { id: "u1" } }),
}));
vi.mock("@/application/public-data/load-public-data", () => ({
  forgetPublicData,
}));
vi.mock("@/container", () => ({
  getContainer: () => ({
    municipalityMemberRepository: {
      isMember: async (_u: string, m: string) => m === "m1",
    },
    municipalitySourceRepository: sources,
  }),
}));

const { POST } = await import("../chmu-config/route");

const post = (body: unknown) =>
  POST(
    new Request("http://localhost/api/municipalities/m1/chmu-config", {
      method: "POST",
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "m1" }) },
  );

describe("/api/municipalities/[id]/chmu-config", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("forgets the weather read from the old station", async () => {
    const res = await post({
      type: "chmu_weather",
      config: { stationId: "0-20000-0-11659", stationName: "Přibyslav" },
    });
    expect(res.status).toBe(200);
    expect(sources.create).toHaveBeenCalled();
    expect(forgetPublicData).toHaveBeenCalledWith("m1", "weather");
  });

  it("drops the remembered temperature station with the old station", async () => {
    sources.findByMunicipalityAndAdapter.mockResolvedValueOnce({
      id: "s1",
      config: {
        stationId: "0-203-0-11103043001",
        stationName: "Křivoklát",
        temperatureStationId: "0-20000-0-11433",
        temperatureStationName: "Lány",
      },
    } as never);
    await post({
      type: "chmu_weather",
      config: { stationId: "0-20000-0-11659", stationName: "Přibyslav" },
    });
    expect(sources.update).toHaveBeenCalledWith("s1", {
      config: { stationId: "0-20000-0-11659", stationName: "Přibyslav" },
      enabled: true,
    });
  });

  it("forgets the water levels read from the old water stations", async () => {
    await post({ type: "chmu_hydro", config: { stations: [] } });
    expect(forgetPublicData).toHaveBeenCalledTimes(1);
    expect(forgetPublicData).toHaveBeenCalledWith("m1", "hydro");
  });
});
