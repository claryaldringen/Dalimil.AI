import { describe, expect, it } from "vitest";
import { districtNuts } from "../lookup-municipality-code";

describe("districtNuts", () => {
  it("finds a district of the Central Bohemian region", () => {
    expect(districtNuts("Rakovník", "Račice")).toBe("CZ020C");
  });

  it("finds a district ARES numbers by a region of before 2000", () => {
    // ARES: Svitavy is 3609, Brno-město 3702, Ostrava-město 3807.
    expect(districtNuts("Svitavy", "Tržek")).toBe("CZ0533");
    expect(districtNuts("Brno-město", "Brno")).toBe("CZ0642");
    expect(districtNuts("Ostrava-město", "Ostrava")).toBe("CZ0806");
    expect(districtNuts("Šumperk", "Štíty")).toBe("CZ0715");
  });

  it("files Prague, which has no district in ARES, as CZ0100", () => {
    expect(districtNuts(undefined, "Praha")).toBe("CZ0100");
  });

  it("knows no code for an unknown district or a municipality without one", () => {
    expect(districtNuts("Neznámý", "Obec")).toBeNull();
    expect(districtNuts(undefined, "Obec")).toBeNull();
  });
});
