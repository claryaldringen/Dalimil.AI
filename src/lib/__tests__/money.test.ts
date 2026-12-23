import { describe, expect, it } from "vitest";
import { formatKc, halerToKc, kcToHaler } from "../money";

describe("money", () => {
  it("formats haléře as a Kč string with two decimals", () => {
    expect(halerToKc(19900)).toBe("199.00");
    expect(halerToKc(5)).toBe("0.05");
  });

  it("parses Kč strings and round-trips", () => {
    expect(kcToHaler("199.00")).toBe(19900);
    expect(kcToHaler("199")).toBe(19900);
    expect(kcToHaler("0.5")).toBe(50);
    for (const h of [0, 1, 99, 19900, 123456]) {
      expect(kcToHaler(halerToKc(h))).toBe(h);
    }
  });

  it("rejects anything that is not a plain amount", () => {
    expect(kcToHaler("1,5")).toBeNull();
    expect(kcToHaler("-1")).toBeNull();
    expect(kcToHaler("1.234")).toBeNull();
    expect(kcToHaler("")).toBeNull();
  });

  it("formats for people with a non-breaking space before Kč", () => {
    expect(formatKc(19900)).toBe("199 Kč");
    expect(formatKc(19950)).toBe("199,50 Kč");
  });
});
