import type { JSONContent } from "@tiptap/core";
import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  type ParagraphChild,
} from "docx";
import { withoutEmptyChapters } from "@/lib/chapter-text";
import { parseChronicleMarkdown } from "@/lib/chronicle-markdown";

/**
 * The chronicle for download as plain text and as a Word document. Both read
 * the Markdown as the editor does (`parseChronicleMarkdown`), so what the
 * user saw is what they get: a table is a table – columns in the text, a
 * real table in Word – and headings, lists and bold text lose their marks.
 */

type Align = "left" | "right" | "center" | null;

const children = (node: JSONContent): JSONContent[] => node.content ?? [];

const isBlankParagraph = (node: JSONContent) =>
  node.type === "paragraph" &&
  children(node).every((n) => n.type === "text" && !n.text?.trim());

/** Characters as a reader counts them, for aligning columns. */
const width = (text: string) => [...text].length;

function linkOf(node: JSONContent): string | undefined {
  const href = node.marks?.find((m) => m.type === "link")?.attrs?.href;
  return typeof href === "string" && href ? href : undefined;
}

// ---------------------------------------------------------------------------
// Plain text
// ---------------------------------------------------------------------------

function inlineText(nodes: JSONContent[]): string {
  return nodes
    .map((node) => {
      if (node.type === "hardBreak") return "\n";
      const text = node.text ?? "";
      const href = linkOf(node);
      return href && href !== text ? `${text} (${href})` : text;
    })
    .join("");
}

function pad(text: string, size: number, align: Align): string {
  const space = size - width(text);
  if (align === "right") return " ".repeat(space) + text;
  if (align === "center") {
    const left = Math.floor(space / 2);
    return " ".repeat(left) + text + " ".repeat(space - left);
  }
  return text + " ".repeat(space);
}

/** A table in aligned columns: "a | b", a rule under the header row. */
function textTable(table: JSONContent): string {
  const rows = children(table).map((row) =>
    children(row).map((cell) => ({
      text: textBlocks(children(cell))
        .join(" ")
        .replace(/\s*\n\s*/g, " "),
      align: (cell.attrs?.align ?? null) as Align,
      header: cell.type === "tableHeader",
    })),
  );
  const columns = Math.max(0, ...rows.map((row) => row.length));
  const sizes = Array.from({ length: columns }, (_, i) =>
    Math.max(...rows.map((row) => width(row[i]?.text ?? ""))),
  );
  const aligns = Array.from(
    { length: columns },
    (_, i) => rows.find((row) => row[i]?.align)?.[i].align ?? null,
  );
  const lines = rows.map((row) =>
    sizes
      .map((size, i) => pad(row[i]?.text ?? "", size, aligns[i]))
      .join(" | ")
      .trimEnd(),
  );
  if (rows[0]?.some((cell) => cell.header)) {
    lines.splice(1, 0, sizes.map((size) => "-".repeat(size)).join("-+-"));
  }
  return lines.join("\n");
}

function textListItem(item: JSONContent, marker: string): string {
  const indent = " ".repeat(width(marker));
  return textBlocks(children(item))
    .join("\n")
    .split("\n")
    .map((line, i) => (i === 0 ? marker : indent) + line)
    .join("\n");
}

function textBlock(node: JSONContent): string {
  const content = children(node);
  switch (node.type) {
    case "heading": {
      const text = inlineText(content);
      const level = Number(node.attrs?.level ?? 1);
      if (level === 1) return `${text}\n${"=".repeat(width(text))}`;
      if (level === 2) return `${text}\n${"-".repeat(width(text))}`;
      return text;
    }
    case "bulletList":
      return content.map((item) => textListItem(item, "• ")).join("\n");
    case "orderedList": {
      const start = Number(node.attrs?.start ?? 1);
      return content
        .map((item, i) => textListItem(item, `${start + i}. `))
        .join("\n");
    }
    case "table":
      return textTable(node);
    case "blockquote":
      return textBlocks(content)
        .join("\n\n")
        .split("\n")
        .map((line) => `> ${line}`)
        .join("\n");
    case "horizontalRule":
      return "* * *";
    default:
      return content.some((n) => n.type === "text" || n.type === "hardBreak")
        ? inlineText(content)
        : textBlocks(content).join("\n\n");
  }
}

function textBlocks(nodes: JSONContent[]): string[] {
  return nodes
    .filter((node) => !isBlankParagraph(node))
    .map(textBlock)
    .filter((block) => block.trim());
}

/** The chronicle's Markdown as plain text. */
export function chronicleAsText(markdown: string): string {
  const blocks = textBlocks(
    children(parseChronicleMarkdown(withoutEmptyChapters(markdown))),
  );
  return blocks.length > 0 ? `${blocks.join("\n\n")}\n` : "";
}

// ---------------------------------------------------------------------------
// Word
// ---------------------------------------------------------------------------

const HEADINGS = [
  HeadingLevel.HEADING_1,
  HeadingLevel.HEADING_2,
  HeadingLevel.HEADING_3,
  HeadingLevel.HEADING_4,
  HeadingLevel.HEADING_5,
  HeadingLevel.HEADING_6,
];

const ALIGNMENTS = {
  left: AlignmentType.LEFT,
  right: AlignmentType.RIGHT,
  center: AlignmentType.CENTER,
} as const;

/** The text width of the default page (A4, margins of one inch), in twips. */
const TEXT_WIDTH = 9026;
const INDENT = 720;
const MONOSPACE = "Courier New";

interface WordContext {
  /** Nesting of lists, 0 outside them. */
  list: number;
  /** Left indent in twips (quotes). */
  indent: number;
  /** Header cells are bold. */
  bold?: boolean;
  align?: Align;
}

const TOP: WordContext = { list: 0, indent: 0 };

/**
 * The paragraph's text as runs. A line break inside a text node (the editor
 * shows it as one) becomes a Word line break: a run's text cannot hold it.
 */
function runs(nodes: JSONContent[], ctx: WordContext): ParagraphChild[] {
  return nodes.flatMap((node): ParagraphChild[] => {
    if (node.type === "hardBreak") return [new TextRun({ text: "", break: 1 })];
    if (!node.text) return [];
    const marks = new Set(node.marks?.map((m) => m.type));
    const lines = (style?: string) =>
      node.text!.split("\n").map(
        (line, i) =>
          new TextRun({
            text: line,
            break: i > 0 ? 1 : undefined,
            bold: ctx.bold || marks.has("bold") || undefined,
            italics: marks.has("italic") || undefined,
            strike: marks.has("strike") || undefined,
            font: marks.has("code") ? MONOSPACE : undefined,
            style,
          }),
      );
    const href = linkOf(node);
    return href
      ? [new ExternalHyperlink({ link: href, children: lines("Hyperlink") })]
      : lines();
  });
}

function paragraph(
  childRuns: ParagraphChild[],
  ctx: WordContext,
  indent?: { left: number; hanging?: number },
): Paragraph {
  return new Paragraph({
    children: childRuns,
    alignment: ctx.align ? ALIGNMENTS[ctx.align] : undefined,
    indent: indent ?? (ctx.indent ? { left: ctx.indent } : undefined),
  });
}

/** A list item: its first paragraph carries the marker, the rest indented. */
function wordListItem(
  item: JSONContent,
  ctx: WordContext,
  first: (childRuns: ParagraphChild[]) => Paragraph,
): (Paragraph | Table)[] {
  const [head, ...rest] = children(item);
  const nested = { ...ctx, list: ctx.list + 1 };
  const indent = { left: ctx.indent + INDENT * (ctx.list + 1) };
  const firstBlocks =
    head?.type === "paragraph"
      ? [first(runs(children(head), ctx))]
      : wordBlocks(head ? [head] : [], nested);
  return [
    ...firstBlocks,
    ...rest.flatMap((node) =>
      node.type === "paragraph" && !isBlankParagraph(node)
        ? [paragraph(runs(children(node), ctx), ctx, indent)]
        : wordBlocks([node], nested),
    ),
  ];
}

function wordTable(table: JSONContent): Table {
  const rows = children(table);
  const columns = Math.max(1, ...rows.map((row) => children(row).length));
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    columnWidths: Array.from({ length: columns }, () =>
      Math.floor(TEXT_WIDTH / columns),
    ),
    rows: rows.map((row) => {
      const cells = children(row);
      const header = cells.some((cell) => cell.type === "tableHeader");
      return new TableRow({
        tableHeader: header || undefined,
        children: cells.map((cell) => {
          const blocks = wordBlocks(children(cell), {
            ...TOP,
            bold: header,
            align: (cell.attrs?.align ?? null) as Align,
          });
          // A cell holds at least one paragraph.
          return new TableCell({
            children: blocks.length > 0 ? blocks : [new Paragraph({})],
          });
        }),
      });
    }),
  });
}

function wordBlock(node: JSONContent, ctx: WordContext): (Paragraph | Table)[] {
  const content = children(node);
  switch (node.type) {
    case "heading": {
      const level = Math.min(Math.max(Number(node.attrs?.level ?? 1), 1), 6);
      return [
        new Paragraph({
          heading: HEADINGS[level - 1],
          children: runs(content, ctx),
        }),
      ];
    }
    case "paragraph":
      return isBlankParagraph(node) ? [] : [paragraph(runs(content, ctx), ctx)];
    case "bulletList":
      return content.flatMap((item) =>
        wordListItem(
          item,
          ctx,
          (childRuns) =>
            new Paragraph({ children: childRuns, bullet: { level: ctx.list } }),
        ),
      );
    case "orderedList": {
      const start = Number(node.attrs?.start ?? 1);
      return content.flatMap((item, i) =>
        wordListItem(item, ctx, (childRuns) =>
          paragraph([new TextRun(`${start + i}. `), ...childRuns], ctx, {
            left: ctx.indent + INDENT * (ctx.list + 1),
            hanging: INDENT / 2,
          }),
        ),
      );
    }
    case "table":
      return [wordTable(node)];
    case "blockquote":
      return wordBlocks(content, { ...ctx, indent: ctx.indent + INDENT });
    case "codeBlock":
      return [
        paragraph(
          inlineText(content)
            .split("\n")
            .map(
              (line, i) =>
                new TextRun({
                  text: line,
                  font: MONOSPACE,
                  break: i > 0 ? 1 : undefined,
                }),
            ),
          ctx,
        ),
      ];
    case "horizontalRule":
      return [
        new Paragraph({
          border: {
            bottom: {
              style: BorderStyle.SINGLE,
              size: 6,
              color: "auto",
              space: 1,
            },
          },
        }),
      ];
    default:
      return content.some((n) => n.type === "text" || n.type === "hardBreak")
        ? [paragraph(runs(content, ctx), ctx)]
        : wordBlocks(content, ctx);
  }
}

function wordBlocks(
  nodes: JSONContent[],
  ctx: WordContext,
): (Paragraph | Table)[] {
  return nodes.flatMap((node) => wordBlock(node, ctx));
}

/** The chronicle as a Word document: its title, a subtitle, then the text. */
export async function chronicleAsDocx(input: {
  title: string;
  subtitle: string;
  markdown: string;
}): Promise<Buffer> {
  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({ text: input.title, heading: HeadingLevel.TITLE }),
          new Paragraph({
            children: [new TextRun({ text: input.subtitle, italics: true })],
          }),
          new Paragraph({}),
          ...wordBlocks(
            children(
              parseChronicleMarkdown(withoutEmptyChapters(input.markdown)),
            ),
            TOP,
          ),
        ],
      },
    ],
  });
  return Packer.toBuffer(doc);
}
