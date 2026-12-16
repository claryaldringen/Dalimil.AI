import { describe, expect, it } from "vitest";
import { liveChapter, normalizeChapter } from "../chapter-text";

describe("normalizeChapter", () => {
  it("makes the output one chapter under the requested heading", () => {
    expect(
      normalizeChapter(
        "Zde je kapitola:\n\n# úvod\n\nText.\n\n# Další\n\nX",
        "Úvod",
      ),
    ).toBe("# Úvod\n\nText.\n\n## Další\n\nX");
  });

  it("adds the heading to text that has none", () => {
    expect(normalizeChapter("Jen text.", "Úvod")).toBe("# Úvod\n\nJen text.");
  });

  it("keeps a subchapter the model started with", () => {
    expect(normalizeChapter("## Volby\n\nVýsledky.", "Úvod")).toBe(
      "# Úvod\n\n## Volby\n\nVýsledky.",
    );
  });

  it("takes the chapter out of a code fence around the whole output", () => {
    expect(
      normalizeChapter("```markdown\n# Úvod\n\nText.\n```\n", "Úvod"),
    ).toBe("# Úvod\n\nText.");
    expect(normalizeChapter("```\n# Úvod\n\nText.\n```", "Úvod")).toBe(
      "# Úvod\n\nText.",
    );
  });

  it("drops a fence left open, so the chapters after it stay chapters", () => {
    expect(normalizeChapter("# Úvod\n\nText.\n```", "Úvod")).toBe(
      "# Úvod\n\nText.",
    );
  });

  it("returns null when there is no text, only headings", () => {
    expect(normalizeChapter("# Úvod\n\n## Volby\n", "Úvod")).toBeNull();
    expect(normalizeChapter("  ", "Úvod")).toBeNull();
  });

  it("leaves out a subchapter with nothing under it, heading and all", () => {
    const output = [
      "# Úvod",
      "",
      "Rok byl klidný.",
      "",
      "## Hlavní události v kraji",
      "",
      "## Volby",
      "",
      "Volilo 95 lidí.",
      "",
      "## Různé",
    ].join("\n");
    expect(normalizeChapter(output, "Úvod")).toBe(
      [
        "# Úvod",
        "",
        "Rok byl klidný.",
        "",
        "## Volby",
        "",
        "Volilo 95 lidí.",
      ].join("\n"),
    );
  });

  it("keeps a subchapter whose text is under deeper headings", () => {
    const output = [
      "# Veřejný život",
      "",
      "## Spolky",
      "",
      "### Hasiči",
      "",
      "Hasiči vyjeli třikrát.",
      "",
      "### Myslivci",
    ].join("\n");
    expect(normalizeChapter(output, "Veřejný život")).toBe(
      [
        "# Veřejný život",
        "",
        "## Spolky",
        "",
        "### Hasiči",
        "",
        "Hasiči vyjeli třikrát.",
      ].join("\n"),
    );
  });
});

describe("liveChapter", () => {
  const TEXT = "# A\n\nStarý text.\n\n# B\n\nText B.";

  it("puts the text written so far in place of its chapter", () => {
    expect(liveChapter(TEXT, "A", "# A\n\nNový")).toEqual({
      before: "",
      live: "# A\n\nNový",
      after: "# B\n\nText B.",
    });
  });

  it("shows the heading before the first words come", () => {
    expect(liveChapter(TEXT, "B", "")).toEqual({
      before: "# A\n\nStarý text.",
      live: "# B",
      after: "",
    });
  });

  it("adds the heading to text that has none yet", () => {
    expect(liveChapter(TEXT, "B", "Začátek").live).toBe("# B\n\nZačátek");
  });

  it("puts a chapter the text does not have at its end", () => {
    expect(liveChapter(TEXT, "C", "# C\n\nNový")).toEqual({
      before: TEXT,
      live: "# C\n\nNový",
      after: "",
    });
  });

  it("replaces the chapter, not a subchapter of the same name", () => {
    const text = "# X\n\n## A\n\nPod.\n\n# A\n\nStarý.";
    expect(liveChapter(text, "A", "# A\n\nNový")).toEqual({
      before: "# X\n\n## A\n\nPod.",
      live: "# A\n\nNový",
      after: "",
    });
  });
});
