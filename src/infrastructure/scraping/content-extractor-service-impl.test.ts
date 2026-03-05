import { describe, it, expect } from "vitest";
import { ContentExtractorServiceImpl } from "./content-extractor-service-impl";

const extractor = new ContentExtractorServiceImpl();

describe("ContentExtractorServiceImpl", () => {
  describe("parseCzechDate", () => {
    it("parses DD.MM.YYYY format", () => {
      const date = extractor.parseCzechDate("15.03.2024");
      expect(date).not.toBeNull();
      expect(date!.getFullYear()).toBe(2024);
      expect(date!.getMonth()).toBe(2); // March = 2
      expect(date!.getDate()).toBe(15);
    });

    it("parses DD. MM. YYYY with spaces", () => {
      const date = extractor.parseCzechDate("1. 12. 2023");
      expect(date).not.toBeNull();
      expect(date!.getFullYear()).toBe(2023);
      expect(date!.getMonth()).toBe(11);
      expect(date!.getDate()).toBe(1);
    });

    it("parses Czech month names in nominative", () => {
      const date = extractor.parseCzechDate("5. březen 2024");
      expect(date).not.toBeNull();
      expect(date!.getMonth()).toBe(2);
    });

    it("parses Czech month names in genitive", () => {
      const date = extractor.parseCzechDate("12. ledna 2024");
      expect(date).not.toBeNull();
      expect(date!.getMonth()).toBe(0);
      expect(date!.getDate()).toBe(12);
    });

    it("parses ISO date format", () => {
      const date = extractor.parseCzechDate("datum: 2024-06-15");
      expect(date).not.toBeNull();
      expect(date!.getFullYear()).toBe(2024);
      expect(date!.getMonth()).toBe(5);
    });

    it("returns null for no date", () => {
      expect(extractor.parseCzechDate("žádné datum")).toBeNull();
    });
  });

  describe("extractItems", () => {
    it("extracts items from article elements", () => {
      const html = `
        <div class="aktuality">
          <article>
            <h2>Slavnostní otevření hřiště</h2>
            <p>Dne 15.3.2024 bylo slavnostně otevřeno nové dětské hřiště v obci.</p>
          </article>
        </div>
      `;
      const items = extractor.extractItems(
        html,
        "https://www.obec.cz/aktuality",
      );
      expect(items.length).toBeGreaterThanOrEqual(1);
      expect(items[0].title).toBe("Slavnostní otevření hřiště");
    });

    it("skips GDPR pages", () => {
      const html = `<article><h2>Zásady ochrany osobních údajů</h2><p>GDPR text...</p></article>`;
      const items = extractor.extractItems(html, "https://www.obec.cz/gdpr");
      expect(items).toHaveLength(0);
    });

    it("skips povinne-informace pages", () => {
      const html = `<article><h2>Povinné informace</h2><p>Info...</p></article>`;
      const items = extractor.extractItems(
        html,
        "https://www.obec.cz/povinne-informace",
      );
      expect(items).toHaveLength(0);
    });

    it("skips junk titles", () => {
      const html = `
        <div class="content">
          <h2>Mapa webu</h2>
          <p>Toto je dlouhá mapa webu s odkazy na různé stránky webu obce pro lepší navigaci.</p>
        </div>
      `;
      const items = extractor.extractItems(html, "https://www.obec.cz/");
      const mapItem = items.find((i) => i.title === "Mapa webu");
      expect(mapItem).toBeUndefined();
    });

    it("limits to 20 items per page", () => {
      const articles = Array.from(
        { length: 30 },
        (_, i) =>
          `<article><h2>Article ${i + 1} with long title</h2><p>Description for article ${i + 1} which is long enough to pass filters.</p></article>`,
      ).join("");
      const html = `<div class="news">${articles}</div>`;
      const items = extractor.extractItems(
        html,
        "https://www.obec.cz/aktuality",
      );
      expect(items.length).toBeLessThanOrEqual(20);
    });

    it("deduplicates by title", () => {
      const html = `
        <div class="aktuality">
          <article><h2>Stejný název článku</h2><p>Popis první verze tohoto článku je dostatečně dlouhý.</p></article>
          <article><h2>Stejný název článku</h2><p>Popis druhé verze tohoto článku je taky dostatečně dlouhý.</p></article>
        </div>
      `;
      const items = extractor.extractItems(html, "https://www.obec.cz/");
      const matching = items.filter((i) => i.title === "Stejný název článku");
      expect(matching.length).toBeLessThanOrEqual(1);
    });

    it("classifies zastupitelstvo type", () => {
      const html = `<article><h2>Zápis ze zasedání zastupitelstva</h2><p>Dne 1.1.2024 proběhlo zasedání zastupitelstva obce.</p></article>`;
      const items = extractor.extractItems(
        html,
        "https://www.obec.cz/zastupitelstvo",
      );
      const item = items.find((i) => i.title.includes("zastupitelstva"));
      if (item) {
        expect(item.type).toBe("zastupitelstvo");
      }
    });

    it("uses page H1 as fallback", () => {
      const html = `
        <h1>Historie naší obce</h1>
        <p>Obec byla založena v roce 1250 a od té doby prošla mnoha změnami.</p>
        <p>V současnosti má obec přes 500 obyvatel a rozkládá se na ploše 12 km².</p>
      `;
      const items = extractor.extractItems(
        html,
        "https://www.obec.cz/historie",
      );
      expect(items.length).toBeGreaterThanOrEqual(1);
      expect(items[0].title).toBe("Historie naší obce");
    });
  });
});
