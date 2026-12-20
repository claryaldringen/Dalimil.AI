import { describe, expect, it } from "vitest";
import { isCouncilPage } from "../council-page-detector";

describe("isCouncilPage", () => {
  it("takes a page of the council by its address or title", () => {
    expect(isCouncilPage("https://obec.cz/obecni-urad/zastupitelstvo/")).toBe(
      true,
    );
    expect(isCouncilPage("https://obec.cz/urad/lide", "Vedení obce")).toBe(
      true,
    );
  });

  it("leaves out the records of the council's meetings", () => {
    expect(
      isCouncilPage(
        "https://obec.cz/obecni-urad/vypisy-platnych-usneseni-ze-zastupitelstva-obce/vypis-12-2024",
      ),
    ).toBe(false);
    expect(
      isCouncilPage(
        "https://obec.cz/dokumenty/42",
        "Zápis ze zasedání zastupitelstva 11. 12. 2023",
      ),
    ).toBe(false);
    expect(isCouncilPage("https://obec.cz/zastupitelstvo/usneseni-2023")).toBe(
      false,
    );
  });

  it("leaves out other pages", () => {
    expect(isCouncilPage("https://obec.cz/aktuality", "Aktuality")).toBe(false);
  });
});
