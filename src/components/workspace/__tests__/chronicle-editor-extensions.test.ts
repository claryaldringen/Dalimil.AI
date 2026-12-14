import { afterEach, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { liveChapter } from "@/lib/chapter-text";
import {
  chronicleExtensions,
  markdownToHtml,
} from "../chronicle-editor-extensions";

/**
 * A table as the writer writes it (a Markdown pipe table, Czech numbers),
 * through the editor and back: the editor saves its own Markdown a second
 * after every change.
 */
const BUDGET = `# Hospodaření obce

Celkové příjmy obce činily 7 710 836 Kč.

| Pořadí | Položka | Částka |
|---|---|---|
| 1. | Daň z nemovitých věcí | 1 883 773 Kč |
| 2. | Neinvestiční přijaté transfery | 683 240,50 Kč |
| 3. | Podíl na DPH | 12,5 % |

Obec upravila místní poplatky.`;

const ROWS = [
  ["Pořadí", "Položka", "Částka"],
  ["1.", "Daň z nemovitých věcí", "1 883 773 Kč"],
  ["2.", "Neinvestiční přijaté transfery", "683 240,50 Kč"],
  ["3.", "Podíl na DPH", "12,5 %"],
];

/**
 * The cells of a pipe table's rows, without its delimiter row; an escaped
 * pipe (`\|`) stays in its cell.
 */
function tableRows(markdown: string): string[][] {
  return markdown
    .split("\n")
    .filter((line) => line.startsWith("|") && !/^\|[\s|:-]+\|$/.test(line))
    .map((line) =>
      line
        .slice(1, -1)
        .split(/(?<!\\)\|/)
        .map((cell) => cell.trim()),
    );
}

let editor: Editor | null = null;

function load(markdown: string): Editor {
  editor?.destroy();
  editor = new Editor({ extensions: chronicleExtensions() });
  editor.commands.setContent(markdown, { contentType: "markdown" });
  return editor;
}

/** What the chronicle editor saves (ChronicleEditor's onUpdate). */
const saved = (e: Editor) => e.getMarkdown().trimEnd();

afterEach(() => {
  editor?.destroy();
  editor = null;
});

describe("a table in the chronicle editor", () => {
  it("is saved back as the same pipe table, the text around it kept", () => {
    const text = saved(load(BUDGET));
    expect(tableRows(text)).toEqual(ROWS);
    expect(text).toContain("Celkové příjmy obce činily 7 710 836 Kč.");
    expect(text).toContain("Obec upravila místní poplatky.");
    expect(text).not.toContain("\t");
  });

  it("does not change on the next load and save", () => {
    const once = saved(load(BUDGET));
    expect(saved(load(once))).toBe(once);
  });

  it("keeps a cell the user changes in the table", () => {
    const e = load(BUDGET);
    let range: { from: number; to: number } | null = null;
    e.state.doc.descendants((node, pos) => {
      if (node.isText && node.text === "683 240,50 Kč") {
        range = { from: pos, to: pos + node.nodeSize };
      }
    });
    expect(range).not.toBeNull();
    e.commands.insertContentAt(range!, "700 000 Kč");
    expect(tableRows(saved(e))[2]).toEqual([
      "2.",
      "Neinvestiční přijaté transfery",
      "700 000 Kč",
    ]);
  });

  it("keeps a Czech number whose thousands the writer separated by non-breaking spaces", () => {
    // Public data formats numbers with Intl cs-CZ: a non-breaking space
    // between thousands, which the writer may copy. The table's serializer
    // collapses whitespace in a cell, so it is saved as a plain space – still
    // the Czech format.
    const NBSP = String.fromCharCode(0xa0);
    const text = saved(
      load(
        `| Rok | Příjmy |\n|---|---|\n| 2024 | 1${NBSP}883${NBSP}773,50 Kč |`,
      ),
    );
    expect(tableRows(text)[1]).toEqual(["2024", "1 883 773,50 Kč"]);
  });

  it("keeps empty cells", () => {
    const text = saved(
      load(
        "| Pořadí | Položka | Částka |\n|---|---|---|\n| 1. |  | 0 Kč |\n|  | Celkem |  |",
      ),
    );
    expect(tableRows(text)).toEqual([
      ["Pořadí", "Položka", "Částka"],
      ["1.", "", "0 Kč"],
      ["", "Celkem", ""],
    ]);
    expect(saved(load(text))).toBe(text);
  });

  it("keeps an escaped pipe in its cell", () => {
    const e = load("| Strana | Hlasy |\n|---|---|\n| ODS \\| TOP 09 | 12 |");
    const cells: string[] = [];
    e.state.doc.descendants((node) => {
      if (node.type.name === "tableCell") cells.push(node.textContent);
    });
    expect(cells).toEqual(["ODS | TOP 09", "12"]);
    const text = saved(e);
    expect(tableRows(text)[1]).toEqual(["ODS \\| TOP 09", "12"]);
    expect(saved(load(text))).toBe(text);
  });

  it("keeps a table right after a heading, without a blank line", () => {
    const text = saved(
      load(
        "## Volby\n| Strana | Hlasy |\n|---|---|\n| ANO 2011 | 17 |\n\nKonec.",
      ),
    );
    expect(text.startsWith("## Volby\n")).toBe(true);
    expect(tableRows(text)).toEqual([
      ["Strana", "Hlasy"],
      ["ANO 2011", "17"],
    ]);
    expect(text.endsWith("Konec.")).toBe(true);
    expect(saved(load(text))).toBe(text);
  });
});

describe("a table while Dalimil writes it", () => {
  it("shows as a table, header and cells", () => {
    const { live } = liveChapter(
      "# Úvod\n\nRok v obci.",
      "Hospodaření obce",
      BUDGET,
    );
    const html = markdownToHtml(live);
    expect(html).toContain("<table");
    expect(html).toContain("<th><p>Pořadí</p></th>");
    expect(html).toContain("<td><p>1 883 773 Kč</p></td>");
    expect(html).toContain("<td><p>683 240,50 Kč</p></td>");
  });
});
