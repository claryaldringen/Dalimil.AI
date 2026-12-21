import { describe, expect, it } from "vitest";
import { usualOf, valueOf, yearWeatherSentences } from "../fetch-weather";
import type { MonthlyClimate } from "@/domain/services/chmu-service";

const obs = (element: string, date: string, value: number) => ({
  date,
  element,
  value,
  quality: 0,
});

describe("usualOf", () => {
  const januaries = (from: number, to: number, value: number) =>
    Array.from(
      { length: to - from + 1 },
      (_, i): MonthlyClimate => ({
        element: "T",
        year: from + i,
        month: 1,
        value,
      }),
    );

  it("averages the month over the station's earlier years", () => {
    const history = [
      ...januaries(2014, 2021, 1),
      ...januaries(2022, 2022, 10),
      // The year itself and later years do not count.
      ...januaries(2023, 2025, 50),
    ];
    expect(usualOf(history, "T", 2023, [1])).toEqual({
      value: 2,
      from: 2014,
      to: 2022,
    });
  });

  it("has no usual value from fewer than eight years", () => {
    expect(usualOf(januaries(2016, 2022, 1), "T", 2023, [1])).toBeNull();
  });

  it("sums precipitation over a year and counts only whole years", () => {
    const history: MonthlyClimate[] = [];
    for (let year = 2010; year <= 2018; year += 1) {
      for (let month = 1; month <= 12; month += 1) {
        // 2018 lacks December: not a whole year.
        if (year === 2018 && month === 12) continue;
        history.push({ element: "SRA", year, month, value: 50 });
      }
    }
    const all = Array.from({ length: 12 }, (_, i) => i + 1);
    expect(usualOf(history, "SRA", 2023, all)).toEqual({
      value: 600,
      from: 2010,
      to: 2017,
    });
  });
});

describe("valueOf", () => {
  const history: MonthlyClimate[] = [
    { element: "T", year: 2023, month: 1, value: 2 },
    { element: "T", year: 2023, month: 2, value: 4 },
    { element: "SRA", year: 2023, month: 1, value: 30 },
    { element: "SRA", year: 2023, month: 2, value: 45.5 },
    { element: "T", year: 2022, month: 1, value: -9 },
  ];

  it("is the mean temperature and the sum of precipitation of the months", () => {
    expect(valueOf(history, "T", 2023, [1, 2])).toBe(3);
    expect(valueOf(history, "SRA", 2023, [1, 2])).toBe(75.5);
    expect(valueOf(history, "T", 2023, [1])).toBe(2);
  });

  it("is null when a month is missing", () => {
    expect(valueOf(history, "T", 2023, [1, 2, 3])).toBeNull();
    expect(valueOf(history, "SRA", 2022, [1])).toBeNull();
  });
});

describe("yearWeatherSentences", () => {
  it("names the days of the year that stood out", () => {
    const sentences = yearWeatherSentences(
      [
        obs("TMA", "2023-01-01", 15.7),
        obs("TMA", "2023-02-07", -1),
        obs("TMA", "2023-07-15", 34.2),
        obs("TMA", "2023-08-20", 30),
        obs("TMA", "2023-09-12", 26),
        obs("TMI", "2023-02-07", -10.6),
        obs("TMI", "2023-05-09", -0.5),
        obs("TMI", "2023-07-15", 18),
        obs("TMI", "2023-10-18", -1.4),
        obs("SRA", "2023-08-05", 41.3),
        obs("SRA", "2023-08-06", 2),
        obs("SCE", "2023-12-02", 10),
        obs("SCE", "2023-12-03", 18),
        obs("SCE", "2023-12-25", 0),
      ],
      2023,
    );
    expect(sentences).toEqual([
      "Nejteplejší den roku 15.7. (34,2 °C).",
      "Nejchladnější den roku 7.2. (-10,6 °C).",
      "Tropických dní (30 °C a víc) 2 (poprvé 15.7., naposledy 20.8.), letních dní (25 °C a víc) 3, ledových dní (celý den pod nulou) 1.",
      "Teplé dny v zimních měsících (10 °C a víc) 1, nejteplejší: 1.1. 15,7 °C.",
      "Mrazových dní 3, poslední jarní mráz 9.5., první podzimní mráz 18.10.",
      "Dny s vydatným deštěm nebo sněžením (20 mm a víc) 1: 5.8. 41,3 mm.",
      "Sníh ležel 2 dny v roce, nejvíc 18 cm dne 3.12.",
    ]);
  });
});
