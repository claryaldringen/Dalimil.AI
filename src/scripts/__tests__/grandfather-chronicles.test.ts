// @vitest-environment node
import { describe, it, expect, vi } from "vitest";
import {
  grandfatherChronicles,
  grandfatherOptions,
} from "../grandfather-chronicles";

interface Chronicle {
  id: string;
  createdAt: Date;
  grandfathered: boolean;
}

/**
 * The database as the script sees it: chronicles and how many purchases
 * there are. Answers the script's statements the way Postgres would, and
 * keeps every statement it was asked.
 */
function database(chronicles: Chronicle[], purchases = 0) {
  const asked: { text: string; values: unknown[] }[] = [];
  const query = vi.fn(async (text: string, values: unknown[] = []) => {
    asked.push({ text, values });
    if (/FROM chronicle_purchases/.test(text)) {
      return { rows: [{ count: purchases }], rowCount: 1 };
    }
    const before = values[0];
    if (!(before instanceof Date)) throw new Error(`no timestamp: ${text}`);
    const unmarked = chronicles.filter(
      (c) => c.createdAt < before && !c.grandfathered,
    );
    if (/^SELECT count\(\*\)::int AS count FROM chronicle_entries/.test(text)) {
      return { rows: [{ count: unmarked.length }], rowCount: 1 };
    }
    if (/^UPDATE chronicle_entries SET grandfathered = true/.test(text)) {
      for (const c of unmarked) c.grandfathered = true;
      return { rows: [], rowCount: unmarked.length };
    }
    throw new Error(`unexpected statement: ${text}`);
  });
  return { query, asked, chronicles };
}

const BEFORE = "2026-12-23T12:00:00Z";
const at = (iso: string, id: string): Chronicle => ({
  id,
  createdAt: new Date(iso),
  grandfathered: false,
});

describe("grandfatherOptions", () => {
  it("takes the moment and --force", () => {
    expect(grandfatherOptions(["--before", BEFORE])).toEqual({
      before: new Date(BEFORE),
      force: false,
    });
    expect(
      grandfatherOptions(["--force", "--before", "2026-12-23T13:00:00+01:00"]),
    ).toEqual({ before: new Date(BEFORE), force: true });
  });

  it("refuses without a moment, or with one that is not an ISO timestamp with its zone", () => {
    for (const argv of [
      [],
      ["--force"],
      ["--before"],
      ["--before", "--force"],
      ["--before", "yesterday"],
      ["--before", "2026-12-23"],
      // Without a zone the moment would depend on the machine's clock zone.
      ["--before", "2026-12-23T12:00:00"],
      ["--before", "2026-13-40T12:00:00Z"],
    ]) {
      expect(() => grandfatherOptions(argv)).toThrow(/--before/);
    }
  });
});

describe("grandfatherChronicles", () => {
  const log = () => vi.fn((_line: string) => {});

  it("marks only chronicles created before the moment, and says how many first", async () => {
    const db = database([
      at("2026-11-02T08:00:00Z", "old"),
      at("2026-12-23T11:59:59Z", "just-before"),
      at("2026-12-23T12:00:00Z", "at"),
      at("2026-12-24T09:00:00Z", "after"),
    ]);
    const say = log();

    const marked = await grandfatherChronicles(
      db,
      { before: new Date(BEFORE), force: false },
      say,
    );

    expect(marked).toBe(2);
    expect(
      db.chronicles.filter((c) => c.grandfathered).map((c) => c.id),
    ).toEqual(["old", "just-before"]);
    // The moment given is the one asked, never the time the script runs.
    const update = db.asked.find((q) => q.text.startsWith("UPDATE"))!;
    expect(update.text).toMatch(/created_at < \$1/);
    expect(update.values).toEqual([new Date(BEFORE)]);
    expect(say.mock.calls.map(([line]) => line)).toEqual([
      "2 chronicles created before 2026-12-23T12:00:00.000Z are not grandfathered yet; marking them.",
      "grandfathered 2 chronicles",
    ]);
  });

  it("refuses to run once there are purchases, unless forced", async () => {
    const db = database([at("2026-11-02T08:00:00Z", "old")], 1);
    const say = log();

    await expect(
      grandfatherChronicles(
        db,
        { before: new Date(BEFORE), force: false },
        say,
      ),
    ).rejects.toThrow(/--force/);
    expect(db.asked.some((q) => q.text.startsWith("UPDATE"))).toBe(false);
    expect(db.chronicles[0].grandfathered).toBe(false);

    expect(
      await grandfatherChronicles(
        db,
        { before: new Date(BEFORE), force: true },
        say,
      ),
    ).toBe(1);
    expect(db.chronicles[0].grandfathered).toBe(true);
  });

  it("marks nothing twice", async () => {
    const db = database([at("2026-11-02T08:00:00Z", "old")]);
    const options = { before: new Date(BEFORE), force: false };
    expect(await grandfatherChronicles(db, options, log())).toBe(1);
    expect(await grandfatherChronicles(db, options, log())).toBe(0);
  });
});
