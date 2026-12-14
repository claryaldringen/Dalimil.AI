// @vitest-environment node
import { describe, expect, it } from "vitest";
import mammoth from "mammoth";
import { chronicleAsDocx, chronicleAsText } from "../chronicle-export";

/** A chronicle as the writer writes it: chapters, a pipe table, lists. */
const CHRONICLE = `# Volby

Volební účast byla **67 osob**, tj. 47,52 % oprávněných voličů.

| Pořadí | Strana | Počet hlasů | Procento |
|---|---|---:|---:|
| 1. | ANO 2011 | 17 | 25,4 % |
| 2. | SPOLU – ODS, KDU-ČSL, TOP 09 | 12 | 17,9 % |

## Hospodaření obce

- Příjmy: 7 710 836 Kč
- Výdaje: 7 713 381 Kč

1. Určení ověřovatelů
2. Rozpočet`;

describe("chronicleAsText", () => {
  it("is plain text, a table in aligned columns", () => {
    expect(chronicleAsText(CHRONICLE)).toBe(`Volby
=====

Volební účast byla 67 osob, tj. 47,52 % oprávněných voličů.

Pořadí | Strana                       | Počet hlasů | Procento
-------+------------------------------+-------------+---------
1.     | ANO 2011                     |          17 |   25,4 %
2.     | SPOLU – ODS, KDU-ČSL, TOP 09 |          12 |   17,9 %

Hospodaření obce
----------------

• Příjmy: 7 710 836 Kč
• Výdaje: 7 713 381 Kč

1. Určení ověřovatelů
2. Rozpočet
`);
  });

  it("keeps a table the editor saved, its pipes escaped in a cell", () => {
    const saved =
      "| Rok  | Poznámka |\n| ---- | -------- |\n| 2024 | a \\| b    |";
    expect(chronicleAsText(saved)).toBe(
      "Rok  | Poznámka\n-----+---------\n2024 | a | b\n",
    );
  });
});

/** The rows of the document's tables, as their cells' text. */
function tableRows(html: string): string[][] {
  return [...html.matchAll(/<tr>(.*?)<\/tr>/g)].map(([, row]) =>
    [...row.matchAll(/<t[hd]>(.*?)<\/t[hd]>/g)].map(([, cell]) =>
      cell.replace(/<[^>]+>/g, ""),
    ),
  );
}

describe("chronicleAsDocx", () => {
  async function html(markdown: string): Promise<string> {
    const docx = await chronicleAsDocx({
      title: "Kronika 2024",
      subtitle: "Račice – 2024",
      markdown,
    });
    return (await mammoth.convertToHtml({ buffer: Buffer.from(docx) })).value;
  }

  it("has a real Word table with the header and the rows", async () => {
    const doc = await html(CHRONICLE);
    expect(doc).toContain("<table>");
    expect(tableRows(doc)).toEqual([
      ["Pořadí", "Strana", "Počet hlasů", "Procento"],
      ["1.", "ANO 2011", "17", "25,4 %"],
      ["2.", "SPOLU – ODS, KDU-ČSL, TOP 09", "12", "17,9 %"],
    ]);
    expect(doc).not.toContain("|");
  });

  it("keeps an empty cell and an escaped pipe in a table right after a heading", async () => {
    const doc = await html(
      "## Volby\n| Strana | Hlasy |\n|---|---|\n| ODS \\| TOP 09 |  |",
    );
    expect(doc).toContain("<h2>Volby</h2><table>");
    expect(tableRows(doc)).toEqual([
      ["Strana", "Hlasy"],
      ["ODS | TOP 09", ""],
    ]);
  });

  it("keeps a line break inside a paragraph, as the editor shows it", async () => {
    // Račice 2024: every event is "● date:" and its text on the next line.
    const doc = await html(
      "● 19. ledna:\nByla spuštěna aplikace **eDoklady**.\nA další řádek.",
    );
    expect(doc).toContain(
      "<p>● 19. ledna:<br />Byla spuštěna aplikace <strong>eDoklady</strong>.<br />A další řádek.</p>",
    );
  });

  it("has the chapters as headings and the text without Markdown marks", async () => {
    const doc = await html(CHRONICLE);
    expect(doc).toContain("Kronika 2024");
    expect(doc).toContain("Račice – 2024");
    expect(doc).toContain("<h1>Volby</h1>");
    expect(doc).toContain("<h2>Hospodaření obce</h2>");
    expect(doc).toContain("<strong>67 osob</strong>");
    expect(doc).toContain(
      "<ul><li>Příjmy: 7 710 836 Kč</li><li>Výdaje: 7 713 381 Kč</li></ul>",
    );
    expect(doc).toContain("1. Určení ověřovatelů");
    expect(doc).not.toContain("#");
    expect(doc).not.toContain("**");
  });
});
