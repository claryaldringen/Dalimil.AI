import { vi } from "vitest";
import type { WeatherObservation } from "@/domain/services/chmu-service";

/**
 * Public data services that answer with nothing, for tests of what loads the
 * public data (the writer, the planner, the chat). Wikipedia is not a service:
 * the test file mocks `@/infrastructure/wikipedia/wikipedia-client` itself.
 * A municipality without IČO, ČSÚ codes or a Munipolis slug reads only
 * Wikipedia and the weather.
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
    },
    budgetService: { fetchBudgetsForIcos: vi.fn(async () => new Map()) },
    populationService: { fetchPopulationData: vi.fn(async () => ({})) },
    munipolisService: { fetchPosts: vi.fn(async () => []) },
    municipalitySourceRepository: {
      findByMunicipalityAndAdapter: vi.fn(async () => ({
        id: "s1",
        config: { stationId: "ST1" },
      })),
      create: vi.fn(),
    },
  };
}
