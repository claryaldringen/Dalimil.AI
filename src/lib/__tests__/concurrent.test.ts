import { describe, it, expect } from "vitest";
import { mapConcurrent } from "../concurrent";

describe("mapConcurrent", () => {
  it("returns results in input order regardless of completion order", async () => {
    const delays = [30, 10, 20];
    const results = await mapConcurrent(
      delays,
      async (ms, index) => {
        await new Promise((r) => setTimeout(r, ms));
        return `item-${index}`;
      },
      3,
    );
    expect(results).toEqual(["item-0", "item-1", "item-2"]);
  });

  it("respects concurrency limit", async () => {
    let running = 0;
    let maxRunning = 0;
    const items = Array.from({ length: 10 }, (_, i) => i);

    await mapConcurrent(
      items,
      async () => {
        running++;
        maxRunning = Math.max(maxRunning, running);
        await new Promise((r) => setTimeout(r, 10));
        running--;
      },
      3,
    );

    expect(maxRunning).toBe(3);
  });

  it("propagates first error", async () => {
    await expect(
      mapConcurrent(
        [1, 2, 3],
        async (n) => {
          if (n === 2) throw new Error("boom");
          return n;
        },
        2,
      ),
    ).rejects.toThrow("boom");
  });

  it("handles empty array", async () => {
    const results = await mapConcurrent([], async () => "x", 5);
    expect(results).toEqual([]);
  });

  it("handles concurrency=1 (sequential)", async () => {
    const order: number[] = [];
    await mapConcurrent(
      [1, 2, 3],
      async (n) => {
        order.push(n);
        await new Promise((r) => setTimeout(r, 5));
      },
      1,
    );
    expect(order).toEqual([1, 2, 3]);
  });
});
