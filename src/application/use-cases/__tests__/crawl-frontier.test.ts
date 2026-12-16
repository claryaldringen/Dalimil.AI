import { describe, expect, it } from "vitest";
import { createFrontier } from "../crawl-frontier";

function drain(frontier: ReturnType<typeof createFrontier>): string[] {
  const urls: string[] = [];
  for (let page = frontier.next(); page; page = frontier.next()) {
    urls.push(page.url);
  }
  return urls;
}

describe("createFrontier", () => {
  it("gives the pages in the order found", () => {
    const frontier = createFrontier("https://obec.cz/");
    frontier.add("https://obec.cz/a", 1);
    frontier.add("https://obec.cz/b", 1);
    expect(frontier.size).toBe(3);
    expect(drain(frontier)).toEqual([
      "https://obec.cz/",
      "https://obec.cz/a",
      "https://obec.cz/b",
    ]);
  });

  it("leaves other views of a queued page for last", () => {
    const frontier = createFrontier("https://obec.cz/");
    frontier.add("https://obec.cz/akce", 1);
    frontier.add("https://obec.cz/akce?month=2026-11", 1);
    frontier.add("https://obec.cz/?iccaldate=2026-12-1", 1);
    frontier.add("https://obec.cz/hasici", 1);
    expect(drain(frontier)).toEqual([
      "https://obec.cz/",
      "https://obec.cz/akce",
      "https://obec.cz/hasici",
      "https://obec.cz/akce?month=2026-11",
      "https://obec.cz/?iccaldate=2026-12-1",
    ]);
  });

  it("reads a page known only by an address with a query in its turn", () => {
    const frontier = createFrontier("https://obec.cz/");
    frontier.add("https://obec.cz/index.php?id=5", 1);
    frontier.add("https://obec.cz/kontakt", 1);
    frontier.add("https://obec.cz/index.php?id=6", 1);
    expect(drain(frontier)).toEqual([
      "https://obec.cz/",
      "https://obec.cz/index.php?id=5",
      "https://obec.cz/kontakt",
      "https://obec.cz/index.php?id=6",
    ]);
  });
});
