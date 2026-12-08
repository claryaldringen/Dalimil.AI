import { z } from "zod";
import { findHeadings, normalizeHeading } from "./markdown-sections";

/**
 * Writes an agreed chapter outline into the chronicle text as headings
 * (`#` chapters, `##` subchapters). Text is never lost: a chapter keeps its
 * text wherever the outline moves it, and a chapter with text that is not
 * in the outline stays (after the outline) and is reported. Only empty
 * headings missing from the outline are removed.
 */

export interface OutlineChapter {
  heading: string;
  children?: OutlineChapter[];
}

interface Node {
  heading: string;
  body: string[];
  children: Node[];
}

function trimBlank(lines: string[]): string[] {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start].trim() === "") start++;
  while (end > start && lines[end - 1].trim() === "") end--;
  return lines.slice(start, end);
}

function parse(markdown: string): { preamble: string[]; nodes: Node[] } {
  const lines = markdown.split("\n");
  const headings = findHeadings(lines).filter((h) => h.level <= 2);
  const firstChapter = headings.findIndex((h) => h.level === 1);
  if (firstChapter === -1) return { preamble: trimBlank(lines), nodes: [] };

  const preamble = trimBlank(lines.slice(0, headings[firstChapter].line));
  const nodes: Node[] = [];
  for (let i = firstChapter; i < headings.length; i++) {
    const h = headings[i];
    const end = i + 1 < headings.length ? headings[i + 1].line : lines.length;
    const node: Node = {
      heading: h.heading,
      body: trimBlank(lines.slice(h.line + 1, end)),
      children: [],
    };
    if (h.level === 1) nodes.push(node);
    else nodes[nodes.length - 1].children.push(node);
  }
  return { preamble, nodes };
}

function hasText(node: Node): boolean {
  return node.body.length > 0 || node.children.some(hasText);
}

function render(node: Node, level: number): string {
  const parts = [`${"#".repeat(level)} ${node.heading}`];
  if (node.body.length > 0) parts.push(node.body.join("\n"));
  for (const child of node.children) parts.push(render(child, level + 1));
  return parts.join("\n\n");
}

export function applyOutline(
  markdown: string,
  outline: OutlineChapter[],
): { content: string; keptWithText: string[] } {
  const { preamble, nodes } = parse(markdown);
  const allChildren = nodes.flatMap((n) => n.children);
  const used = new Set<Node>();
  const keptWithText: string[] = [];

  const take = (heading: string, ...pools: Node[][]): Node | undefined => {
    const wanted = normalizeHeading(heading);
    for (const pool of pools) {
      const found = pool.find(
        (n) => !used.has(n) && normalizeHeading(n.heading) === wanted,
      );
      if (found) {
        used.add(found);
        return found;
      }
    }
    return undefined;
  };

  // First every chapter and subchapter of the outline takes its text, so a
  // subchapter can move anywhere – also to a chapter later in the outline.
  const placed = outline.map((chapter) => {
    const existing = take(chapter.heading, nodes, allChildren);
    const children = (chapter.children ?? []).map((child) => ({
      heading: child.heading,
      found: take(child.heading, existing?.children ?? [], nodes, allChildren),
    }));
    return { heading: chapter.heading, existing, children };
  });

  // Then the subchapters the outline does not place stay in their chapter
  // when they have text.
  const leftovers = (existing: Node | undefined): Node[] =>
    (existing?.children ?? []).filter((c) => {
      if (used.has(c) || !hasText(c)) return false;
      used.add(c);
      keptWithText.push(c.heading);
      return true;
    });

  const chapters: Node[] = placed.map(({ heading, existing, children }) => ({
    heading,
    body: existing?.body ?? [],
    children: [
      ...children.map((child) => ({
        heading: child.heading,
        body: child.found?.body ?? [],
        // A chapter moved under another one keeps its unplaced subchapters.
        children: child.found?.children.filter((c) => !used.has(c)) ?? [],
      })),
      ...leftovers(existing),
    ],
  }));

  for (const node of nodes) {
    if (used.has(node)) continue;
    const rest = {
      ...node,
      children: node.children.filter((c) => !used.has(c)),
    };
    if (!hasText(rest)) continue;
    used.add(node);
    keptWithText.push(node.heading);
    chapters.push(rest);
  }

  const blocks = [
    ...(preamble.length > 0 ? [preamble.join("\n")] : []),
    ...chapters.map((c) => render(c, 1)),
  ];
  return { content: blocks.join("\n\n"), keptWithText };
}

/** The chapters (`#`) of a chronicle text, in order, and whether each has text. */
export function listChapters(
  markdown: string,
): { heading: string; hasText: boolean }[] {
  return parse(markdown).nodes.map((node) => ({
    heading: node.heading,
    hasText: hasText(node),
  }));
}

const outlineHeading = z.string().trim().min(1).max(120);

/** An agreed outline as tools receive it: chapters with subchapters, in order. */
export const outlineInputSchema = z
  .array(
    z.object({
      heading: outlineHeading,
      children: z.array(z.object({ heading: outlineHeading })).optional(),
    }),
  )
  .min(1)
  .max(40);
