// @vitest-environment node
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  CsuNotPublishedError,
  CsuPopulationService,
} from "../csu-population-service";

afterEach(() => vi.unstubAllGlobals());

describe("CsuPopulationService", () => {
  it("says in Czech when ČSÚ has not published the year yet", async () => {
    const page = `<a href="/docs/107508/abc-123/130141-25data2024.csv">2024</a>`;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(page)),
    );
    const error = await new CsuPopulationService()
      .fetchAllPopulationData(2025)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CsuNotPublishedError);
    // As a missing file: the readers match on the status, not the message.
    expect(error).toMatchObject({
      status: 404,
      message: "ČSÚ zatím nezveřejnil počet obyvatel obcí za rok 2025.",
    });
  });
});
