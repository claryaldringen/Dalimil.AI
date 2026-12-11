import type { PublicSource } from "./types";

/** The public page of a source, as far as the municipality tells it. */
export function sourceHref(
  source: PublicSource,
  year: number,
  municipality: { ico?: string | null; munipolisSlug?: string | null } | null,
): string | undefined {
  switch (source) {
    case "wikipedia":
      // The year's article that readWikipediaEvents reads.
      return `https://cs.wikipedia.org/wiki/${year}`;
    case "weather":
      return "https://www.chmi.cz/";
    case "hydro":
      return "https://hydro.chmi.cz/";
    case "elections":
      return "https://www.volby.cz/";
    case "budget":
      return municipality?.ico
        ? `https://monitor.statnipokladna.gov.cz/ucetni-jednotka/${municipality.ico}/`
        : "https://monitor.statnipokladna.gov.cz/";
    case "population":
      return "https://csu.gov.cz/produkty/pohyb-obyvatel";
    case "munipolis":
      return municipality?.munipolisSlug
        ? `https://${municipality.munipolisSlug}.munipolis.cz`
        : undefined;
  }
}
