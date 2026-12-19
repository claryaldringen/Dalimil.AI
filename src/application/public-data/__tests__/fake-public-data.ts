import { vi } from "vitest";
import type { WeatherObservation } from "@/domain/services/chmu-service";

/**
 * Public data services that answer with nothing, for tests of what loads the
 * public data (the writer, the planner, the chat). Wikipedia is not a service:
 * the test file mocks `@/infrastructure/wikipedia/wikipedia-client` itself.
 * A municipality without IČO, ČSÚ codes or a Munipolis slug reads only
 * Wikipedia and the weather (it has no water station).
 */
export function fakePublicDataDeps() {
  return {
    chmuService: {
      fetchDailyWeather: vi.fn(
        async (
          _stationId: string,
          _year: number,
          _month: number,
        ): Promise<WeatherObservation[]> => [],
      ),
      fetchMeteoStations: vi.fn(async () => []),
      fetchTemperaturePeriods: vi.fn(async () => new Map()),
      fetchMonthlyClimate: vi.fn(async () => []),
      fetchHydroYear: vi.fn(async () => ({
        readings: "hourly" as const,
        days: [],
      })),
      fetchHydroStations: vi.fn(async () => []),
    },
    budgetService: { fetchBudgetsForIcos: vi.fn(async () => new Map()) },
    populationService: { fetchPopulationData: vi.fn(async () => ({})) },
    munipolisService: { fetchPosts: vi.fn(async () => []) },
    municipalitySourceRepository: {
      // A weather station; its config has no water stations.
      findByMunicipalityAndAdapter: vi.fn(
        async (
          _municipalityId: string,
          _adapterId: string,
        ): Promise<{ id: string; config: unknown } | null> => ({
          id: "s1",
          config: { stationId: "ST1" },
        }),
      ),
      create: vi.fn(),
      mergeConfigIf: vi.fn(async () => true),
    },
  };
}
