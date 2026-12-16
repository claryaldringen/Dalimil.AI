import { describe, expect, it } from "vitest";
import { yearMentions } from "../year-mentions";

describe("yearMentions", () => {
  it("counts how many times a text names each year", () => {
    expect(
      yearMentions("Dne 3. 6. 2023 a 14.12.2023; rozpočet na rok 2024."),
    ).toEqual({ "2023": 2, "2024": 1 });
  });

  it("does not take a part of a longer number for a year", () => {
    expect(yearMentions("tel. 461202312, parcela 12023, č. j. 20231")).toEqual(
      {},
    );
  });
});
