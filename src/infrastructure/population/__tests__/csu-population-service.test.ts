// @vitest-environment node
import { describe, it, expect, vi, afterEach } from "vitest";
import { CsuPopulationService } from "../csu-population-service";

afterEach(() => vi.unstubAllGlobals());

describe("CsuPopulationService", () => {
  it("says in Czech when ČSÚ has not published the year yet", async () => {
    const page = `<a href="/docs/107508/abc-123/130141-25data2024.csv">2024</a>`;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(page)),
    );
    await expect(
      new CsuPopulationService().fetchAllPopulationData(2025),
    ).rejects.toThrow("ČSÚ zatím nezveřejnil počet obyvatel obcí za rok 2025.");
  });
});
