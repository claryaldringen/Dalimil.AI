import { describe, it, expect } from "vitest";
import { activityOf, mergeActivity, type ActivityItem } from "../activity";

describe("mergeActivity", () => {
  it("updates an item when the same source reports again", () => {
    const running: ActivityItem = {
      label: "Počasí (ČHMÚ)",
      href: "https://www.chmi.cz/",
      state: "running",
    };
    const done: ActivityItem = {
      ...running,
      state: "done",
      note: "12 položek",
    };
    expect(mergeActivity([running], done)).toEqual([done]);
  });

  it("keeps two pages that share a title", () => {
    const first: ActivityItem = {
      label: "Fotogalerie",
      href: "https://www.kaliste.cz/fotogalerie/2024",
      state: "done",
    };
    const second: ActivityItem = {
      ...first,
      href: "https://www.kaliste.cz/fotogalerie/2025",
    };
    expect(mergeActivity([first], second)).toEqual([first, second]);
  });
});

describe("activityOf", () => {
  it("shows the page Dalimil read", () => {
    expect(
      activityOf({
        type: "web_fetch_result",
        url: "https://www.irozhlas.cz/zpravy/povodne",
        retrievedAt: null,
        content: {
          type: "document",
          title: "Povodně 2024",
          source: { type: "text", mediaType: "text/plain", data: "…" },
        },
      }),
    ).toEqual([
      {
        label: "Povodně 2024",
        href: "https://www.irozhlas.cz/zpravy/povodne",
        state: "done",
      },
    ]);
  });

  it("lists the pages a web search found", () => {
    expect(
      activityOf([
        {
          type: "web_search_result",
          url: "https://cs.wikipedia.org/wiki/2024",
          title: "2024 – Wikipedie",
          pageAge: null,
          encryptedContent: "x",
        },
        {
          type: "web_search_result",
          url: "https://www.irozhlas.cz/zpravy/povodne",
          title: null,
          pageAge: null,
          encryptedContent: "y",
        },
      ]),
    ).toEqual([
      {
        label: "2024 – Wikipedie",
        href: "https://cs.wikipedia.org/wiki/2024",
        state: "done",
      },
      {
        label: "www.irozhlas.cz",
        href: "https://www.irozhlas.cz/zpravy/povodne",
        state: "done",
      },
    ]);
  });
});
