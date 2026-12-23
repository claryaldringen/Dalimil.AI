import type {
  AiService,
  ChapterTopic,
  ReviewFix,
  ReviewPass,
  WritingPrefix,
} from "@/domain/services/ai-service";
import { czechPlural, type ActivityItem } from "@/lib/activity";
import { REVIEW_MODEL_ID } from "@/lib/constants";
import { reviewTimeoutMs } from "@/lib/ai-models";
import { withUsageScope } from "@/lib/usage-scope";

const TABLE_ROW = /^\s*\|/;

/** Each run of pipe-table rows, as the number of cells in each row. */
function tableShape(lines: string[]): number[][] {
  const tables: number[][] = [];
  let inTable = false;
  for (const line of lines) {
    const isRow = TABLE_ROW.test(line);
    if (isRow) {
      if (!inTable) tables.push([]);
      tables.at(-1)!.push(line.trim().replace(/\\\|/g, "").split("|").length);
    }
    inTable = isRow;
  }
  return tables;
}

/** Table rows next to a line of text, with no blank line between them. */
function tableEdgesWithoutBlankLine(text: string): number {
  const lines = text.split("\n");
  return lines.filter(
    (line, i) =>
      i > 0 &&
      line.trim() &&
      lines[i - 1].trim() &&
      TABLE_ROW.test(line) !== TABLE_ROW.test(lines[i - 1]),
  ).length;
}

/**
 * Whether a fix leaves the tables it touches as they were: the same rows
 * with the same cells in the lines it changes, and a blank line around them.
 * Lines turned into a table are a table more, which is fine.
 */
function keepsTables(
  text: string,
  at: number,
  quote: string,
  replacement: string,
): boolean {
  const start = text.lastIndexOf("\n", at - 1) + 1;
  const lineEnd = text.indexOf("\n", at + quote.length);
  const end = lineEnd === -1 ? text.length : lineEnd;
  const fixed =
    text.slice(start, at) + replacement + text.slice(at + quote.length, end);
  const before = tableShape(text.slice(start, end).split("\n"));
  if (
    before.length > 0 &&
    JSON.stringify(before) !== JSON.stringify(tableShape(fixed.split("\n")))
  ) {
    return false;
  }
  const result = text.slice(0, start) + fixed + text.slice(end);
  return tableEdgesWithoutBlankLine(result) <= tableEdgesWithoutBlankLine(text);
}

/**
 * The text around a passage that is removed, without what the removal would
 * leave hanging: a comma before the sentence's end ("…připravovala, .") or
 * two spaces in a row. A passage that is replaced keeps its surroundings.
 */
function mended(
  before: string,
  replacement: string,
  after: string,
): [string, string] {
  if (replacement !== "") return [before, after];
  if (/^[ \t]*[.!?;]/.test(after)) {
    return [
      before.replace(/[ \t]*,?[ \t]*$/, ""),
      after.replace(/^[ \t]+/, ""),
    ];
  }
  if (/[ \t]$/.test(before) && /^[ \t]/.test(after)) {
    return [before, after.replace(/^[ \t]+/, "")];
  }
  return [before, after];
}

/**
 * Applies the reviewer's fixes in order, each on the text left by the
 * previous ones. A fix is skipped when its passage is empty, does not change,
 * is not found exactly once, touches the heading (the first line and its
 * line break), or would take a table apart (`keepsTables`). A removed passage
 * leaves no hanging comma or double space behind (`mended`).
 */
export function applyReviewFixes(
  chapterText: string,
  fixes: ReviewFix[],
): { text: string; applied: ReviewFix[] } {
  let text = chapterText;
  const applied: ReviewFix[] = [];
  for (const fix of fixes) {
    let { quote, replacement } = fix;
    // A quote cut with the line break after it is not in a chapter's last line.
    if (quote && !text.includes(quote) && text.includes(quote.trim())) {
      quote = quote.trim();
      replacement = replacement.trim();
    }
    if (!quote || quote === replacement) continue;
    const at = text.indexOf(quote);
    if (at === -1 || text.indexOf(quote, at + 1) !== -1) continue;
    const headingEnd = text.indexOf("\n");
    if (headingEnd === -1 || at <= headingEnd) continue;
    if (!keepsTables(text, at, quote, replacement)) continue;
    const [before, after] = mended(
      text.slice(0, at),
      replacement,
      text.slice(at + quote.length),
    );
    text = before + replacement + after;
    applied.push(fix);
  }
  // A removed paragraph leaves its empty lines behind.
  if (applied.length > 0) text = text.replace(/\n{3,}/g, "\n\n");
  return { text, applied };
}

export interface ChapterReviewOutcome {
  chapter: string;
  reviewed: boolean;
  /** The chapter with the applied fixes (the writer's text when none). */
  text: string;
  /** The applied fixes, to apply again to a text edited meanwhile. */
  applied: ReviewFix[];
  /** Reasons of the applied fixes, in Czech. */
  fixes: string[];
  /** Questions for the user, in Czech. */
  questions: string[];
}

const PASSES: ReviewPass[] = ["edit", "read"];

/**
 * Has Sonnet read a written chapter twice and applies the clear fixes: first
 * as its editor, who only takes out what a chronicle leaves out, then – on
 * the edited text – as its second reader, who fixes mistakes and adds what
 * the chapter's own matters lack. They are two calls, so that the reader's
 * fixes do not use up the editor's. A reading that fails or runs out of time
 * is not repeated and the other still counts: the chapter stays as it was
 * before it. Only the caller's own abort is thrown.
 */
export async function reviewChapter(
  deps: { aiService: Pick<AiService, "reviewChapter"> },
  input: {
    prefix: WritingPrefix;
    chapter: string;
    chapterText: string;
    chronicleText: string;
    instructions?: string;
    facts?: string[];
    /** The year's matters as given to chapters (assign-topics.ts). */
    topics?: ChapterTopic[];
    abortSignal?: AbortSignal;
    /** For each of the two readings. Default: reviewTimeoutMs(). */
    timeoutMs?: number;
    report?: (item: ActivityItem) => void;
  },
): Promise<ChapterReviewOutcome> {
  const { chapter, chapterText, report } = input;
  const label = `Kontrola: ${chapter}`;
  report?.({ label, state: "running" });

  let text = chapterText;
  let reviewed = false;
  const applied: ReviewFix[] = [];
  const questions: string[] = [];
  for (const pass of PASSES) {
    const signals = [AbortSignal.timeout(input.timeoutMs ?? reviewTimeoutMs())];
    if (input.abortSignal) signals.push(input.abortSignal);
    try {
      const review = await withUsageScope({ purpose: "review" }, () =>
        deps.aiService.reviewChapter(
          REVIEW_MODEL_ID,
          {
            ...input.prefix,
            chapter,
            chapterText: text,
            // The reader sees the chronicle as the editor left it.
            chronicleText: input.chronicleText.replace(chapterText, () => text),
            instructions: input.instructions,
            facts: input.facts,
            topics: input.topics,
            pass,
            ...(pass === "read" && reviewed
              ? {
                  edited: {
                    cut: applied.map((f) => f.quote),
                    asked: [...questions],
                  },
                }
              : {}),
          },
          AbortSignal.any(signals),
        ),
      );
      const fixed = applyReviewFixes(text, review.fixes);
      text = fixed.text;
      applied.push(...fixed.applied);
      for (const { question } of review.questions) {
        if (!questions.includes(question)) questions.push(question);
      }
      reviewed = true;
    } catch (error) {
      if (input.abortSignal?.aborted) throw error;
      console.warn(`Review (${pass}) of chapter "${chapter}" failed`, error);
    }
  }

  if (!reviewed) {
    report?.({ label, state: "failed", note: "nepodařilo se" });
    return { chapter, reviewed, text, applied, fixes: [], questions };
  }
  const fixes = applied.map((f) => f.reason);
  const counts = [
    fixes.length > 0 && czechPlural(fixes.length, "oprava", "opravy", "oprav"),
    questions.length > 0 &&
      czechPlural(questions.length, "otázka", "otázky", "otázek"),
  ].filter(Boolean);
  report?.({
    label,
    state: "done",
    note: counts.length > 0 ? counts.join(", ") : "bez připomínek",
  });
  return { chapter, reviewed, text, applied, fixes, questions };
}
