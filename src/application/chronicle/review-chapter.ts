import type {
  AiService,
  ReviewFix,
  WritingPrefix,
} from "@/domain/services/ai-service";
import { czechPlural, type ActivityItem } from "@/lib/activity";
import { REVIEW_MODEL_ID } from "@/lib/constants";
import { reviewTimeoutMs } from "@/lib/ai-models";

/**
 * Applies the reviewer's fixes in order, each on the text left by the
 * previous ones. A fix is skipped when its passage is empty, does not change,
 * is not found exactly once, or touches the heading (the first line and its
 * line break).
 */
export function applyReviewFixes(
  chapterText: string,
  fixes: ReviewFix[],
): { text: string; applied: ReviewFix[] } {
  let text = chapterText;
  const applied: ReviewFix[] = [];
  for (const fix of fixes) {
    const { quote, replacement } = fix;
    if (!quote || quote === replacement) continue;
    const at = text.indexOf(quote);
    if (at === -1 || text.indexOf(quote, at + 1) !== -1) continue;
    const headingEnd = text.indexOf("\n");
    if (headingEnd === -1 || at <= headingEnd) continue;
    text = text.slice(0, at) + replacement + text.slice(at + quote.length);
    applied.push(fix);
  }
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

/**
 * Has the second reader (Sonnet) review a written chapter and applies the
 * clear fixes. A failed or timed-out review is not repeated: the chapter
 * stays as written. Only the caller's own abort is thrown.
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
    abortSignal?: AbortSignal;
    /** Default: reviewTimeoutMs(). */
    timeoutMs?: number;
    report?: (item: ActivityItem) => void;
  },
): Promise<ChapterReviewOutcome> {
  const { chapter, chapterText, report } = input;
  const label = `Kontrola: ${chapter}`;
  report?.({ label, state: "running" });

  const signals = [AbortSignal.timeout(input.timeoutMs ?? reviewTimeoutMs())];
  if (input.abortSignal) signals.push(input.abortSignal);

  try {
    const review = await deps.aiService.reviewChapter(
      REVIEW_MODEL_ID,
      {
        ...input.prefix,
        chapter,
        chapterText,
        chronicleText: input.chronicleText,
        instructions: input.instructions,
        facts: input.facts,
      },
      AbortSignal.any(signals),
    );
    const { text, applied } = applyReviewFixes(chapterText, review.fixes);
    const fixes = applied.map((f) => f.reason);
    const questions = review.questions.map((q) => q.question);
    const counts = [
      fixes.length > 0 &&
        czechPlural(fixes.length, "oprava", "opravy", "oprav"),
      questions.length > 0 &&
        czechPlural(questions.length, "otázka", "otázky", "otázek"),
    ].filter(Boolean);
    report?.({
      label,
      state: "done",
      note: counts.length > 0 ? counts.join(", ") : "bez připomínek",
    });
    return { chapter, reviewed: true, text, applied, fixes, questions };
  } catch (error) {
    if (input.abortSignal?.aborted) throw error;
    console.warn(`Review of chapter "${chapter}" failed`, error);
    report?.({ label, state: "failed", note: "nepodařilo se" });
    return {
      chapter,
      reviewed: false,
      text: chapterText,
      applied: [],
      fixes: [],
      questions: [],
    };
  }
}
