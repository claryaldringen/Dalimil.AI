import { describe, expect, it } from "vitest";
import { sourceHref } from "../source-href";

const municipality = { ico: "00248363", munipolisSlug: "kaliste" };

describe("sourceHref", () => {
  it("links the budget to the municipality's page on Monitor by its IČO", () => {
    expect(sourceHref("budget", 2024, municipality)).toBe(
      "https://monitor.statnipokladna.gov.cz/ucetni-jednotka/00248363/",
    );
  });

  it("links the budget to Monitor itself without an IČO", () => {
    expect(sourceHref("budget", 2024, { ico: null })).toBe(
      "https://monitor.statnipokladna.gov.cz/",
    );
    expect(sourceHref("budget", 2024, null)).toBe(
      "https://monitor.statnipokladna.gov.cz/",
    );
  });

  it("links the elections to volby.cz", () => {
    expect(sourceHref("elections", 2024, municipality)).toBe(
      "https://www.volby.cz/",
    );
  });

  it("links the other sources to their pages", () => {
    expect(sourceHref("wikipedia", 2024, municipality)).toBe(
      "https://cs.wikipedia.org/wiki/2024",
    );
    expect(sourceHref("weather", 2024, municipality)).toBe(
      "https://www.chmi.cz/",
    );
    expect(sourceHref("hydro", 2024, municipality)).toBe(
      "https://hydro.chmi.cz/",
    );
    expect(sourceHref("population", 2024, municipality)).toBe(
      "https://csu.gov.cz/produkty/pohyb-obyvatel",
    );
    expect(sourceHref("munipolis", 2024, municipality)).toBe(
      "https://kaliste.munipolis.cz",
    );
    expect(sourceHref("munipolis", 2024, { munipolisSlug: null })).toBe(
      undefined,
    );
  });
});
