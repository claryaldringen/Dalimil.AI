import { describe, it, expect } from "vitest";
import {
  listSections,
  getSection,
  replaceSection,
  mergeSections,
} from "../markdown-sections";

const DOC = [
  "# Úvod",
  "",
  "Úvodní text.",
  "",
  "## Volby",
  "",
  "Volby proběhly.",
  "",
  "### Leden",
  "- něco",
  "",
  "# Obecní záležitosti",
  "",
  "Zastupitelstvo zasedalo.",
  "",
  "# Různé",
  "",
  "Nic dalšího.",
].join("\n");

describe("listSections", () => {
  it("lists headings with levels in document order", () => {
    expect(listSections(DOC)).toEqual([
      { heading: "Úvod", level: 1 },
      { heading: "Volby", level: 2 },
      { heading: "Leden", level: 3 },
      { heading: "Obecní záležitosti", level: 1 },
      { heading: "Různé", level: 1 },
    ]);
  });

  it("ignores hash lines inside fenced code blocks", () => {
    const md = "# A\n\n```\n# not a heading\n```\n\n# B";
    expect(listSections(md).map((s) => s.heading)).toEqual(["A", "B"]);
  });

  it("returns empty list for empty input", () => {
    expect(listSections("")).toEqual([]);
  });
});

describe("getSection", () => {
  it("returns heading and body up to next heading of same or higher level", () => {
    expect(getSection(DOC, "Volby")).toBe(
      "## Volby\n\nVolby proběhly.\n\n### Leden\n- něco",
    );
  });

  it("includes nested subsections of a top-level section", () => {
    const section = getSection(DOC, "Úvod");
    expect(section).toContain("## Volby");
    expect(section).not.toContain("Obecní záležitosti");
  });

  it("matches headings case- and whitespace-insensitively", () => {
    expect(getSection(DOC, "  obecní   ZÁLEŽITOSTI ")).toBe(
      "# Obecní záležitosti\n\nZastupitelstvo zasedalo.",
    );
  });

  it("returns null when the heading does not exist", () => {
    expect(getSection(DOC, "Neexistuje")).toBeNull();
  });

  it("matches only headings of the given level", () => {
    expect(getSection(DOC, "Volby", { level: 1 })).toBeNull();
    expect(getSection(DOC, "Volby", { level: 2 })).toContain("## Volby");
  });
});

describe("replaceSection", () => {
  it("replaces a section and keeps the rest intact", () => {
    const result = replaceSection(
      DOC,
      "Obecní záležitosti",
      "# Obecní záležitosti\n\nNový text.",
    );
    expect(result).toContain("# Obecní záležitosti\n\nNový text.");
    expect(result).not.toContain("Zastupitelstvo zasedalo.");
    expect(result).toContain("# Úvod");
    expect(result).toContain("# Různé\n\nNic dalšího.");
  });

  it("keeps the original heading when new content has none", () => {
    const result = replaceSection(DOC, "Různé", "Jen tělo sekce.");
    expect(result).toContain("# Různé\n\nJen tělo sekce.");
  });

  it("returns null when the heading does not exist", () => {
    expect(replaceSection(DOC, "Neexistuje", "x")).toBeNull();
  });

  it("replaces a nested section without touching its parent's other parts", () => {
    const result = replaceSection(DOC, "Volby", "## Volby\n\nNové volby.")!;
    expect(result).toContain("Úvodní text.");
    expect(result).toContain("## Volby\n\nNové volby.");
    expect(result).not.toContain("### Leden");
    expect(result).toContain("# Obecní záležitosti");
  });
});

describe("mergeSections", () => {
  it("returns generated content when existing is empty", () => {
    expect(mergeSections("", "# A\n\ntext")).toBe("# A\n\ntext");
    expect(mergeSections("   \n", "# A\n\ntext")).toBe("# A\n\ntext");
  });

  it("replaces matching sections and keeps the others", () => {
    const merged = mergeSections(DOC, "# Různé\n\nAktualizováno.");
    expect(merged).toContain("# Různé\n\nAktualizováno.");
    expect(merged).not.toContain("Nic dalšího.");
    expect(merged).toContain("Zastupitelstvo zasedalo.");
  });

  it("replaces several sections from one generated block", () => {
    const merged = mergeSections(
      DOC,
      "# Úvod\n\nNový úvod.\n\n# Různé\n\nNové různé.",
    );
    expect(merged).toContain("Nový úvod.");
    expect(merged).not.toContain("Volby proběhly.");
    expect(merged).toContain("Nové různé.");
    expect(merged).toContain("Zastupitelstvo zasedalo.");
  });

  it("appends sections that do not exist yet", () => {
    const merged = mergeSections(DOC, "# Kultura\n\nPouť.");
    expect(merged.endsWith("# Kultura\n\nPouť.")).toBe(true);
    expect(merged).toContain("# Různé");
  });

  it("merges a child-level section into its existing place", () => {
    const merged = mergeSections(DOC, "## Volby\n\nJiné výsledky.");
    expect(merged).toContain("Úvodní text.");
    expect(merged).toContain("## Volby\n\nJiné výsledky.");
    expect(merged.indexOf("## Volby")).toBeLessThan(
      merged.indexOf("# Obecní záležitosti"),
    );
  });

  it("appends generated text without headings", () => {
    expect(mergeSections("# A\n\nx", "volný text")).toBe(
      "# A\n\nx\n\nvolný text",
    );
  });
});
