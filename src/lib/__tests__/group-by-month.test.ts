import { describe, it, expect } from "vitest";
import { groupByMonth } from "../group-by-month";

describe("groupByMonth", () => {
  it("groups items by month index", () => {
    const items = [
      { date: "2024-01-15", title: "Jan event" },
      { date: "2024-03-10", title: "Mar event 1" },
      { date: "2024-03-20", title: "Mar event 2" },
      { date: "2024-12-01", title: "Dec event" },
    ];
    const result = groupByMonth(items);
    expect(result).toHaveLength(3);
    expect(result[0][0]).toBe(0); // January
    expect(result[0][1]).toHaveLength(1);
    expect(result[1][0]).toBe(2); // March
    expect(result[1][1]).toHaveLength(2);
    expect(result[2][0]).toBe(11); // December
    expect(result[2][1]).toHaveLength(1);
  });

  it("returns sorted by month index", () => {
    const items = [
      { date: "2024-12-01", title: "Dec" },
      { date: "2024-01-01", title: "Jan" },
      { date: "2024-06-01", title: "Jun" },
    ];
    const result = groupByMonth(items);
    const months = result.map(([m]) => m);
    expect(months).toEqual([0, 5, 11]);
  });

  it("assigns null dates to month 0 (January)", () => {
    const items = [
      { date: null, title: "No date" },
      { date: "2024-02-15", title: "Feb" },
    ];
    const result = groupByMonth(items);
    expect(result[0][0]).toBe(0);
    expect(result[0][1][0].title).toBe("No date");
    expect(result[1][0]).toBe(1);
  });

  it("returns empty array for empty input", () => {
    const result = groupByMonth([]);
    expect(result).toEqual([]);
  });

  it("handles Date objects as well as strings", () => {
    const items = [{ date: new Date("2024-07-15"), title: "July" }];
    const result = groupByMonth(items);
    expect(result[0][0]).toBe(6); // July = index 6
  });
});
