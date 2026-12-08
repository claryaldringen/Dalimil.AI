import { describe, it, expect } from "vitest";
import { applyOutline, type OutlineChapter } from "../chronicle-outline";

const outline: OutlineChapter[] = [
  { heading: "Úvod", children: [{ heading: "Volby" }] },
  { heading: "Obecní samospráva" },
  { heading: "Povodeň v září" },
  { heading: "Počasí" },
];

describe("applyOutline", () => {
  it("writes the headings into an empty chronicle", () => {
    const { content, keptWithText } = applyOutline("", outline);
    expect(content).toBe(
      "# Úvod\n\n## Volby\n\n# Obecní samospráva\n\n# Povodeň v září\n\n# Počasí",
    );
    expect(keptWithText).toEqual([]);
  });

  it("keeps the text of a chapter and moves it to its place in the outline", () => {
    const md = "# Počasí\n\nLéto bylo suché.\n\n# Úvod\n\nRok 2025 byl klidný.";
    const { content } = applyOutline(md, outline);
    expect(content).toBe(
      "# Úvod\n\nRok 2025 byl klidný.\n\n## Volby\n\n# Obecní samospráva\n\n# Povodeň v září\n\n# Počasí\n\nLéto bylo suché.",
    );
  });

  it("matches headings regardless of case and spacing", () => {
    const md = "#   úvod  \n\nText úvodu.";
    expect(applyOutline(md, outline).content).toContain(
      "# Úvod\n\nText úvodu.",
    );
  });

  it("drops an empty chapter that is not in the outline", () => {
    const md = "# Úvod\n\nText.\n\n# Různé\n";
    const { content, keptWithText } = applyOutline(md, outline);
    expect(content).not.toContain("Různé");
    expect(keptWithText).toEqual([]);
  });

  it("keeps a chapter with text that is not in the outline and reports it", () => {
    const md = "# Úvod\n\nText.\n\n# Sport\n\nFotbalisté postoupili.";
    const { content, keptWithText } = applyOutline(md, outline);
    expect(content.endsWith("# Sport\n\nFotbalisté postoupili.")).toBe(true);
    expect(keptWithText).toEqual(["Sport"]);
  });

  it("keeps a subchapter with text that is not in the outline", () => {
    const md = "# Úvod\n\n## Kraj\n\nKrajské volby.";
    const { content, keptWithText } = applyOutline(md, outline);
    expect(content).toContain("## Volby\n\n## Kraj\n\nKrajské volby.");
    expect(keptWithText).toEqual(["Kraj"]);
  });

  it("moves a chapter with text under another chapter", () => {
    const md = "# Volby\n\nVolby do Poslanecké sněmovny.";
    const { content, keptWithText } = applyOutline(md, outline);
    expect(
      content.startsWith("# Úvod\n\n## Volby\n\nVolby do Poslanecké sněmovny."),
    ).toBe(true);
    expect(keptWithText).toEqual([]);
  });

  it("keeps text before the first chapter at the top", () => {
    const md = "Kronika obce Dolní Lhota\n\n# Úvod\n\nText.";
    expect(
      applyOutline(md, outline).content.startsWith(
        "Kronika obce Dolní Lhota\n\n# Úvod",
      ),
    ).toBe(true);
  });

  it("is idempotent", () => {
    const md =
      "Předmluva.\n\n# Sport\n\nFotbal.\n\n# Úvod\n\n## Kraj\n\nText.\n\n# Různé";
    const once = applyOutline(md, outline).content;
    expect(applyOutline(once, outline).content).toBe(once);
  });

  it("ignores headings inside code blocks", () => {
    const md = "# Úvod\n\n```\n# Není nadpis\n```";
    const { content, keptWithText } = applyOutline(md, outline);
    expect(
      content.startsWith("# Úvod\n\n```\n# Není nadpis\n```\n\n## Volby"),
    ).toBe(true);
    expect(keptWithText).toEqual([]);
  });
});
