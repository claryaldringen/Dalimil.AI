/**
 * Pure helpers for working with chronicle markdown split into sections.
 *
 * A section is a heading line plus everything up to the next heading of the
 * same or higher level (lower or equal number of `#`). Headings inside fenced
 * code blocks are ignored.
 */

export interface SectionHeading {
  heading: string;
  level: number;
}

export interface HeadingLine extends SectionHeading {
  line: number;
}

const HEADING_RE = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const FENCE_RE = /^\s*(```|~~~)/;

/** Heading as compared: trimmed, single spaces, lower case, no trailing colon or dot. */
export function normalizeHeading(heading: string): string {
  return heading
    .trim()
    .replace(/[\s:.]+$/u, "")
    .replace(/\s+/g, " ")
    .toLocaleLowerCase("cs");
}

/** Heading lines of `lines` (split markdown), skipping fenced code blocks. */
export function findHeadings(lines: string[]): HeadingLine[] {
  const result: HeadingLine[] = [];
  let inFence = false;
  lines.forEach((text, line) => {
    if (FENCE_RE.test(text)) {
      inFence = !inFence;
      return;
    }
    if (inFence) return;
    const match = HEADING_RE.exec(text);
    if (match) {
      result.push({ heading: match[2], level: match[1].length, line });
    }
  });
  return result;
}

/** Line range [start, end) of the section starting at headings[index]. */
function sectionRange(
  headings: HeadingLine[],
  index: number,
  totalLines: number,
): [number, number] {
  const { level, line } = headings[index];
  const next = headings.slice(index + 1).find((h) => h.level <= level);
  return [line, next ? next.line : totalLines];
}

function locate(
  markdown: string,
  heading: string,
  level?: number,
): { lines: string[]; start: number; end: number; level: number } | null {
  const lines = markdown.split("\n");
  const headings = findHeadings(lines);
  const wanted = normalizeHeading(heading);
  const index = headings.findIndex(
    (h) =>
      normalizeHeading(h.heading) === wanted &&
      (level === undefined || h.level === level),
  );
  if (index === -1) return null;
  const [start, end] = sectionRange(headings, index, lines.length);
  return { lines, start, end, level: headings[index].level };
}

function trimBlankEdges(lines: string[]): string[] {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start].trim() === "") start++;
  while (end > start && lines[end - 1].trim() === "") end--;
  return lines.slice(start, end);
}

/** All headings in document order. */
export function listSections(markdown: string): SectionHeading[] {
  if (!markdown.trim()) return [];
  return findHeadings(markdown.split("\n")).map(({ heading, level }) => ({
    heading,
    level,
  }));
}

/**
 * Section text including its heading, or null when not found. `level`
 * matches only headings of that level.
 */
export function getSection(
  markdown: string,
  heading: string,
  options: { level?: number } = {},
): string | null {
  const found = locate(markdown, heading, options.level);
  if (!found) return null;
  return trimBlankEdges(found.lines.slice(found.start, found.end)).join("\n");
}

/**
 * Replaces the section with `heading` by `newContent`. When `newContent` does
 * not start with a heading, the original heading line is kept. Returns null
 * when the section does not exist. `level` matches only headings of that
 * level (a chapter, not a subchapter of the same name).
 */
export function replaceSection(
  markdown: string,
  heading: string,
  newContent: string,
  options: { level?: number } = {},
): string | null {
  const found = locate(markdown, heading, options.level);
  if (!found) return null;

  let replacement = trimBlankEdges(newContent.split("\n"));
  if (replacement.length === 0 || !HEADING_RE.test(replacement[0])) {
    replacement = [found.lines[found.start], "", ...replacement];
  }

  const before = trimBlankEdges(found.lines.slice(0, found.start));
  const after = trimBlankEdges(found.lines.slice(found.end));

  return [before, replacement, after]
    .filter((part) => part.length > 0)
    .map((part) => part.join("\n"))
    .join("\n\n");
}

/**
 * The text before and after the section with `heading`, or null when it does
 * not exist. `level` matches only headings of that level.
 */
export function splitAtSection(
  markdown: string,
  heading: string,
  options: { level?: number } = {},
): { before: string; after: string } | null {
  const found = locate(markdown, heading, options.level);
  if (!found) return null;
  return {
    before: trimBlankEdges(found.lines.slice(0, found.start)).join("\n"),
    after: trimBlankEdges(found.lines.slice(found.end)).join("\n"),
  };
}

/** Splits markdown into its top-level blocks (at its shallowest heading level). */
function splitTopBlocks(
  markdown: string,
): { heading: string | null; text: string }[] {
  const lines = markdown.split("\n");
  const headings = findHeadings(lines);
  if (headings.length === 0) {
    const text = markdown.trim();
    return text ? [{ heading: null, text }] : [];
  }

  const minLevel = Math.min(...headings.map((h) => h.level));
  const blocks: { heading: string | null; text: string }[] = [];

  const preamble = trimBlankEdges(lines.slice(0, headings[0].line));
  if (preamble.length > 0) {
    blocks.push({ heading: null, text: preamble.join("\n") });
  }

  headings.forEach((h, index) => {
    if (h.level !== minLevel) return;
    const [start, end] = sectionRange(headings, index, lines.length);
    blocks.push({
      heading: h.heading,
      text: trimBlankEdges(lines.slice(start, end)).join("\n"),
    });
  });

  return blocks;
}

/**
 * Merges freshly generated sections into existing chronicle text: sections
 * with a matching heading are replaced in place, new ones are appended.
 */
export function mergeSections(existing: string, generated: string): string {
  if (!existing.trim()) return generated.trim();

  let result = existing.trim();
  for (const block of splitTopBlocks(generated)) {
    const replaced =
      block.heading !== null
        ? replaceSection(result, block.heading, block.text)
        : null;
    result = replaced ?? `${result}\n\n${block.text}`;
  }
  return result;
}
