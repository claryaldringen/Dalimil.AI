// @vitest-environment node
import { describe, it, expect, vi, afterEach } from "vitest";
import { fetchWikipediaArticle } from "../wikipedia-client";

const KALISTE_DISAMBIGUATION = `Kaliště může být:

sídelní celek

1. Kaliště (okres Praha-východ) – obec v okrese Praha-východ
2. Kaliště (okres Pelhřimov) – obec v okrese Pelhřimov
3. Kaliště (okres Jihlava) – obec v okrese Jihlava`;

const KALISTE_PELHRIMOV = `Kaliště je obec v okrese Pelhřimov v Kraji Vysočina.`;

function page(title: string, extract: string, pageprops?: object) {
  return {
    query: {
      pages: {
        "1": { pageid: 1, title, extract, ...(pageprops ? { pageprops } : {}) },
      },
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("fetchWikipediaArticle", () => {
  it("skips a disambiguation page and reads the article of the municipality's district", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const titles = new URL(url).searchParams.get("titles");
      const body =
        titles === "Kaliště"
          ? page("Kaliště", KALISTE_DISAMBIGUATION, { disambiguation: "" })
          : titles === "Kaliště (okres Pelhřimov)"
            ? page("Kaliště (okres Pelhřimov)", KALISTE_PELHRIMOV)
            : { query: { pages: { "-1": {} } } };
      return new Response(JSON.stringify(body));
    });
    vi.stubGlobal("fetch", fetchMock);

    const article = await fetchWikipediaArticle(
      "Obec Kaliště",
      "Kraj Vysočina",
      "Pelhřimov",
    );
    expect(article?.title).toBe("Kaliště (okres Pelhřimov)");
  });
});
