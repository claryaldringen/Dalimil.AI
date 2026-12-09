import { describe, it, expect, vi } from "vitest";
import { fetchWeather } from "../fetch-weather";

type FetchWeatherDeps = Parameters<typeof fetchWeather>[0];

function depsWithoutStation(context: { lat?: number; lon?: number } | null) {
  const create = vi.fn(async (data: object) => ({ id: "src1", ...data }));
  const deps = {
    municipalityRepository: {
      findById: async () => ({ id: "m1", context }),
    },
    municipalitySourceRepository: {
      findByMunicipalityAndAdapter: async () => null,
      create,
      update: async () => {},
    },
    userRepository: { findByMunicipality: async () => [{ id: "u1" }] },
    chmuService: {
      findNearestMeteoStation: vi.fn(async () => ({
        id: "0-20000-0-11464",
        name: "Křivoklát",
      })),
    },
  } as unknown as FetchWeatherDeps;
  return { deps, create };
}

describe("fetchWeather", () => {
  it("chooses the nearest weather station itself when none is chosen", async () => {
    const { deps, create } = depsWithoutStation({ lat: 50.02, lon: 13.92 });

    await fetchWeather(deps, "m1", 2024, []);

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        municipalityId: "m1",
        adapterId: "chmu_weather",
        enabled: true,
        config: { stationId: "0-20000-0-11464", stationName: "Křivoklát" },
      }),
    );
  });

  it("says the weather is missing without sending the user elsewhere", async () => {
    const { deps } = depsWithoutStation(null);
    await expect(fetchWeather(deps, "m1", 2024, [])).rejects.toThrow(
      "K obci se nepodařilo najít meteorologickou stanici ČHMÚ, počasí proto chybí.",
    );
  });
});
