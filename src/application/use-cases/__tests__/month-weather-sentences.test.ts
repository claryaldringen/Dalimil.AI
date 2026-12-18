import { describe, expect, it } from "vitest";
import { monthWeatherSentences } from "../fetch-weather";

const obs = (element: string, day: number, value: number) => ({
  date: `2023-12-${String(day).padStart(2, "0")}`,
  element,
  value,
  quality: 0,
});

describe("monthWeatherSentences", () => {
  it("gives every extreme its day and counts the days of snow and frost", () => {
    const sentences = monthWeatherSentences([
      obs("T", 3, -2),
      obs("T", 24, 6),
      obs("TMI", 3, -8.5),
      obs("TMI", 5, -1),
      obs("TMI", 24, 4),
      obs("TMA", 24, 12.1),
      obs("SRA", 2, 14.5),
      obs("SRA", 23, 3),
      obs("SCE", 2, 10),
      obs("SCE", 3, 25),
      obs("SCE", 4, 12),
      obs("SCE", 24, 0),
      obs("SNO", 2, 14),
      obs("SNO", 3, 0),
      obs("Fmax", 22, 21.4),
    ]);
    expect(sentences).toEqual([
      "Průměrná teplota 2 °C (min -8,5 °C dne 3.12.), max 12,1 °C dne 24.12.",
      "Mrzlo 2 dny (poprvé 3.12., naposledy 5.12.).",
      "Celkové srážky 17,5 mm (nejvíc 14,5 mm dne 2.12.).",
      "Sněhová pokrývka max 25 cm dne 3.12. Sníh ležel 3 dny (poprvé 2.12., naposledy 4.12.).",
      "Sněžilo 1 den (2.12.), nejvíc nového sněhu 14 cm dne 2.12.",
      "Maximální náraz větru 21,4 m/s dne 22.12.",
    ]);
  });

  it("says that it did not freeze or snow when the station measured none", () => {
    expect(
      monthWeatherSentences([
        obs("TMI", 1, 9),
        obs("SCE", 1, 0),
        obs("SRA", 1, 0),
      ]),
    ).toEqual([
      "Nemrzlo ani jeden den.",
      "Celkové srážky 0 mm.",
      "Sníh neležel ani jeden den.",
    ]);
  });

  it("says nothing of what the station does not measure", () => {
    expect(monthWeatherSentences([obs("SRA", 4, 2)])).toEqual([
      "Celkové srážky 2 mm (nejvíc 2 mm dne 4.12.).",
    ]);
  });
});
