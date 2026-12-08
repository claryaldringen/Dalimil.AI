import { describe, expect, it, vi } from "vitest";
import { fetchPublicSources } from "../chronicle-sources";

describe("fetchPublicSources", () => {
  it("reports a technical failure briefly instead of the raw database error", async () => {
    const raw = `Failed query: insert into "knowledge_items" ${"($1, $2), ".repeat(2000)}`;
    const fail = () => {
      throw new Error(raw);
    };
    // Every repository and service call fails with the long error.
    const deps = new Proxy(
      {},
      { get: () => new Proxy({}, { get: () => fail }) },
    );
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const [result] = await fetchPublicSources(deps as never, {
      municipalityId: "m1",
      year: 2024,
      userId: "u1",
      sources: ["wikipedia"],
    });
    expect(result.ok).toBe(false);
    expect(result.error).not.toContain("insert into");
    expect(result.error!.length).toBeLessThanOrEqual(200);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it("keeps a short error as it is", async () => {
    const deps = new Proxy(
      {},
      {
        get: () =>
          new Proxy(
            {},
            {
              get: () => () => {
                throw new Error("Obec nemá vyplněné IČO.");
              },
            },
          ),
      },
    );
    const [result] = await fetchPublicSources(deps as never, {
      municipalityId: "m1",
      year: 2024,
      userId: "u1",
      sources: ["wikipedia"],
    });
    expect(result.error).toBe("Obec nemá vyplněné IČO.");
  });
});
