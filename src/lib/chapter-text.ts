/**
 * A chapter's text as the writing model returns it, made fit for the
 * chronicle – both when it is saved and while it is still being written.
 */
import { splitAtSection } from "./markdown-sections";

const HEADING = /^(#{1,6})\s+\S/;
const CHAPTER_HEADING = /^#\s+\S/;

const FENCE = /^\s*(```|~~~)/;

/**
 * Models sometimes wrap Markdown in a code fence. A fence around the whole
 * output goes, and so does one left open: in the chronicle it would turn
 * every chapter after it into code.
 */
function withoutFences(lines: string[]): string[] {
  const result = [...lines];
  const firstText = result.findIndex((line) => line.trim());
  if (firstText !== -1 && FENCE.test(result[firstText])) {
    result.splice(firstText, 1);
  }
  const lastText = result.findLastIndex((line) => line.trim());
  if (lastText !== -1 && FENCE.test(result[lastText])) {
    result.splice(lastText, 1);
  }
  const fences = result.flatMap((line, i) => (FENCE.test(line) ? [i] : []));
  if (fences.length % 2 === 1) result.splice(fences.at(-1)!, 1);
  return result;
}

/**
 * The model's output as one chapter under `heading`: text before its first
 * chapter heading goes, that heading becomes `# heading`, later chapter
 * headings become subchapters. Null when there is no text, only headings.
 */
export function normalizeChapter(
  output: string,
  heading: string,
): string | null {
  const lines = withoutFences(output.split("\n"));
  const first = lines.findIndex((line) => CHAPTER_HEADING.test(line));
  const body = (first === -1 ? lines : lines.slice(first + 1)).map((line) =>
    CHAPTER_HEADING.test(line) ? `#${line}` : line,
  );
  const hasText = body.some((line) => line.trim() && !HEADING.test(line));
  if (!hasText) return null;
  let start = 0;
  let end = body.length;
  while (start < end && !body[start].trim()) start++;
  while (end > start && !body[end - 1].trim()) end--;
  return [`# ${heading}`, "", ...body.slice(start, end)].join("\n");
}

/**
 * The chronicle while `chapter` is being written: the text before the
 * chapter, the chapter as written so far, and the text after it. A chapter
 * the text does not have goes at its end, where it will be saved.
 */
export function liveChapter(
  content: string,
  chapter: string,
  written: string,
): { before: string; live: string; after: string } {
  const live = normalizeChapter(written, chapter) ?? `# ${chapter}`;
  const around = splitAtSection(content, chapter, { level: 1 });
  return around
    ? { ...around, live }
    : { before: content.trim(), live, after: "" };
}
