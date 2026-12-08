import { describe, it, expect } from "vitest";
import { fetchWeather } from "../fetch-weather";

type FetchWeatherDeps = Parameters<typeof fetchWeather>[0];

describe("fetchWeather", () => {
  it("tells in Czech where to choose the weather station", async () => {
    const deps = {
      municipalityRepository: { findById: async () => ({ id: "m1" }) },
      municipalitySourceRepository: {
        findByMunicipalityAndAdapter: async () => null,
      },
    } as unknown as FetchWeatherDeps;
    await expect(fetchWeather(deps, "m1", 2024)).rejects.toThrow(
      "Obec nemá vybranou meteorologickou stanici ČHMÚ. Vyberte ji na stránce obce v části Údaje o obci a psaní.",
    );
  });
});
