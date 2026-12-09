import { describe, expect, it, vi } from "vitest";
import {
  fetchPublicSources,
  findMissingPublicSources,
  publicSourceOf,
} from "../chronicle-sources";

describe("findMissingPublicSources", () => {
  it("misses the year's events when only the municipality's article came from Wikipedia", async () => {
    const deps = {
      municipalityRepository: {
        findById: vi.fn(async () => ({ id: "m1", ico: null, cisObce: null })),
      },
      knowledgeItemRepository: {
        findByMunicipality: vi.fn(async () => [
          {
            id: "k1",
            title: "Poloha a charakter obce",
            content: "Obec leží na pravém břehu Berounky v okrese Rakovník.",
            category: "geography",
            tags: ["poloha", "wikipedie"],
            date: null,
          },
        ]),
        delete: vi.fn(),
      },
    };
    expect(await findMissingPublicSources(deps as never, "m1", 2024)).toContain(
      "wikipedia",
    );
  });

  it("misses this year's events when Wikipedia gave only another year's", async () => {
    const deps = {
      municipalityRepository: {
        findById: vi.fn(async () => ({ id: "m1", ico: null, cisObce: null })),
      },
      knowledgeItemRepository: {
        findByMunicipality: vi.fn(async () => [
          {
            id: "k1",
            title: "Povodeň",
            content:
              "Česko zasáhla ničivá povodeň způsobená tlakovou níží Boris.",
            category: "national",
            tags: ["wikipedie", "republika"],
            date: new Date(2024, 8, 13),
          },
        ]),
        delete: vi.fn(),
      },
    };
    expect(await findMissingPublicSources(deps as never, "m1", 2025)).toContain(
      "wikipedia",
    );
    expect(
      await findMissingPublicSources(deps as never, "m1", 2024),
    ).not.toContain("wikipedia");
  });
});

describe("publicSourceOf", () => {
  it("knows the year's events from Wikipedia", () => {
    expect(
      publicSourceOf({
        category: "national",
        tags: ["wikipedie", "republika"],
      }),
    ).toBe("wikipedia");
    expect(
      publicSourceOf({ category: "world", tags: ["wikipedie", "svet"] }),
    ).toBe("wikipedia");
  });

  it("does not take the municipality's Wikipedia article for the year's events", () => {
    expect(
      publicSourceOf({ category: "geography", tags: ["poloha", "wikipedie"] }),
    ).toBeNull();
    expect(
      publicSourceOf({ category: "other", tags: ["wikipedie"] }),
    ).toBeNull();
  });
});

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

  it("gives each result the public page of its source", async () => {
    const fail = () => {
      throw new Error("Nedostupné.");
    };
    const municipality = {
      id: "m1",
      ico: "00248363",
      munipolisSlug: "kaliste",
    };
    const deps = new Proxy(
      {},
      {
        get: (_t, key) =>
          key === "municipalityRepository"
            ? { findById: async () => municipality, findAll: fail }
            : new Proxy({}, { get: () => fail }),
      },
    );
    const started: string[] = [];
    const results = await fetchPublicSources(
      deps as never,
      {
        municipalityId: "m1",
        year: 2024,
        userId: "u1",
        sources: ["wikipedia", "elections", "budget", "munipolis"],
      },
      { onStart: (r) => started.push(r.href ?? "") },
    );
    const hrefs = Object.fromEntries(results.map((r) => [r.source, r.href]));
    expect(hrefs.wikipedia).toBe("https://cs.wikipedia.org/wiki/2024");
    expect(hrefs.elections).toContain("volby.cz");
    expect(hrefs.budget).toContain("monitor.statnipokladna.gov.cz");
    expect(hrefs.budget).toContain("00248363");
    expect(hrefs.munipolis).toBe("https://kaliste.munipolis.cz");
    expect(started).toEqual(results.map((r) => r.href));
  });
});
