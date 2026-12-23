import type {
  AiService,
  ChapterTopic,
  ChronicleReadFix,
  WritingPrefix,
} from "@/domain/services/ai-service";
import { czechPlural, type ActivityItem } from "@/lib/activity";
import { normalizeChapter } from "@/lib/chapter-text";
import { REVIEW_MODEL_ID } from "@/lib/constants";
import { reviewTimeoutMs } from "@/lib/ai-models";
import {
  getSection,
  normalizeHeading,
  replaceSection,
} from "@/lib/markdown-sections";
import { applyReviewFixes } from "./review-chapter";
import { withUsageScope } from "@/lib/usage-scope";

/**
 * The last read of a chronicle written chapter by chapter: one reader
 * (Sonnet) reads the whole text and removes or shortens what several
 * chapters tell, so each thing stays in the chapter it belongs to. The
 * chapters are written one after another and each sees only those before it,
 * so the writer alone cannot keep a thing in one place.
 */

export interface WholeReadFix {
  chapter: string;
  /** Why, in Czech. */
  reason: string;
}

const TABLE_ROW = /^\s*\|/;

/** Without the gaps a removed passage leaves behind. */
function tidy(chapter: string): string {
  return chapter
    .split("\n")
    .map((line) =>
      TABLE_ROW.test(line)
        ? line
        : line.replace(/(\S) {2,}(?=\S)/g, "$1 ").trimEnd(),
    )
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");
}

/**
 * Applies the reader's fixes to the chapters named in `chapters`, each as
 * `applyReviewFixes` does (a passage found exactly once, no heading, no
 * broken table). A subchapter left without text goes with its heading; a
 * chapter left without text keeps only its heading.
 */
export function applyWholeReadFixes(
  text: string,
  fixes: ChronicleReadFix[],
  chapters: string[],
): { text: string; applied: WholeReadFix[] } {
  const applied: WholeReadFix[] = [];
  let result = text;
  for (const heading of chapters) {
    const own = fixes.filter(
      (f) => normalizeHeading(f.chapter) === normalizeHeading(heading),
    );
    if (own.length === 0) continue;
    const chapter = getSection(result, heading, { level: 1 });
    if (chapter === null) continue;
    const revised = applyReviewFixes(chapter, own);
    if (revised.applied.length === 0) continue;
    const next = replaceSection(
      result,
      heading,
      normalizeChapter(tidy(revised.text), heading) ?? `# ${heading}`,
      { level: 1 },
    );
    if (next === null) continue;
    result = next;
    applied.push(
      ...revised.applied.map((f) => ({ chapter: heading, reason: f.reason })),
    );
  }
  return { text: result, applied };
}

/**
 * Has the reader read the whole chronicle. A failed or timed-out read is not
 * repeated: null, and the chronicle stays as written. Only the caller's own
 * abort is thrown.
 */
export async function readWholeChronicle(
  deps: { aiService: Pick<AiService, "readChronicle"> },
  input: {
    prefix: WritingPrefix;
    chronicleText: string;
    /** Chapters the reader may change. */
    chapters: string[];
    /** Which chapter was to tell which matter, when the writers were told. */
    topics?: ChapterTopic[];
    instructions?: string;
    abortSignal?: AbortSignal;
    /** Default: twice reviewTimeoutMs() – it reads and answers for all chapters. */
    timeoutMs?: number;
    report?: (item: ActivityItem) => void;
    /** Saves the fixes; returns those that were still in place. */
    save: (fixes: ChronicleReadFix[]) => Promise<WholeReadFix[]>;
  },
): Promise<WholeReadFix[] | null> {
  const { report } = input;
  const label = "Čtení celé kroniky";
  report?.({ label, state: "running" });

  const signals = [
    AbortSignal.timeout(input.timeoutMs ?? 2 * reviewTimeoutMs()),
  ];
  if (input.abortSignal) signals.push(input.abortSignal);

  try {
    const read = await withUsageScope({ purpose: "read-whole" }, () =>
      deps.aiService.readChronicle(
        REVIEW_MODEL_ID,
        {
          ...input.prefix,
          chronicleText: input.chronicleText,
          chapters: input.chapters,
          topics: input.topics,
          instructions: input.instructions,
        },
        AbortSignal.any(signals),
      ),
    );
    const applied = await input.save(read.fixes);
    report?.({
      label,
      state: "done",
      note:
        applied.length > 0
          ? czechPlural(applied.length, "úprava", "úpravy", "úprav")
          : "nic se neopakuje",
    });
    return applied;
  } catch (error) {
    if (input.abortSignal?.aborted) throw error;
    console.warn("Reading the whole chronicle failed", error);
    report?.({ label, state: "failed", note: "nepodařilo se" });
    return null;
  }
}
