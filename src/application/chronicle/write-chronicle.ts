import type {
  AiService,
  ChapterTopic,
  ChronicleReadFix,
  ReviewFix,
} from "@/domain/services/ai-service";
import type { ActivityItem } from "@/lib/activity";
import type { ChronicleEvent } from "@/lib/chronicle-chat";
import { applyOutline, listChapters } from "@/lib/chronicle-outline";
import { normalizeChapter } from "@/lib/chapter-text";
import {
  getSection,
  normalizeHeading,
  replaceSection,
} from "@/lib/markdown-sections";
import type {
  LoadPublicDataDeps,
  PublicData,
} from "../public-data/load-public-data";
import { assignTopics } from "./assign-topics";
import {
  applyWholeReadFixes,
  readWholeChronicle,
  type WholeReadFix,
} from "./read-whole-chronicle";
import { applyReviewFixes, reviewChapter } from "./review-chapter";
import { templateChapters } from "./template";
import {
  loadChroniclePublicData,
  loadWritingContext,
  outlineOf,
  type WritingContextDeps,
} from "./writing-context";
import { withUsageScope } from "@/lib/usage-scope";

/**
 * Writes the chronicle chapter by chapter: each chapter is one call to the
 * municipality's writing model with what the user gave, the municipality's
 * website, the public data, the guide and the text so far
 * (docs/plans/2026-12-08-chronicle-workflow-design.md, writer (b)). The public
 * data is downloaded once per run, so every chapter and every review shares
 * one cached prefix (docs/plans/2026-12-10-public-data-at-write-time-design.md).
 * "Write the chronicle" fills the chapters without text; a chapter with text
 * is rewritten only when named. Every save re-reads the text and replaces only
 * its own chapter, so changes made elsewhere meanwhile stay.
 *
 * A second reader reviews each saved chapter while the next one is written
 * (docs/plans/2026-12-10-chapter-review-design.md); its fixes are applied to
 * the chapter as it is then. Saves run one at a time, so a chapter's fixes and
 * the next chapter never overwrite each other.
 *
 * When more than one chapter is to be written, the year's matters are first
 * given each to one chapter (assign-topics.ts), and every chapter's writer
 * gets the list: a building work is told with its grant and the council's
 * decisions in one place, not in pieces by the kind of source.
 *
 * When more than one chapter was written, the whole chronicle is read once
 * more at the end (read-whole-chronicle.ts): what several chapters tell stays
 * in the one it belongs to. Only the chapters written in this run change.
 */

export interface WriteChronicleInput {
  entryId: string;
  municipalityId: string;
  /** Chapters to (re)write; omitted = every chapter without text. */
  chapters?: string[];
  /** The user's wishes, in Czech. */
  instructions?: string;
  abortSignal: AbortSignal;
  /** Shows the public sources being read and the chapters' reviews in the chat. */
  report?: (item: ActivityItem) => void;
}

export interface ChapterReviewResult {
  chapter: string;
  /** False: the review failed or timed out; the chapter stays as written. */
  reviewed: boolean;
  /** Reasons of the fixes saved in the chapter, in Czech. */
  fixes: string[];
  /** Questions for the user, in Czech. */
  questions: string[];
}

export interface WriteChronicleResult {
  written: string[];
  /** The model wrote no text – no materials for the chapter. */
  empty: string[];
  /** Chapters with text that were left as they are. */
  skippedWithText: string[];
  failed: { chapter: string; error: string }[];
  aborted: boolean;
  materialsNote: string | null;
  /** Labels of the public sources that could not be downloaded for this run. */
  failedSources: string[];
  /** The reviews of the written chapters, in their order. */
  reviews: ChapterReviewResult[];
  /**
   * The read of the whole chronicle after the writing: what it removed or
   * shortened because another chapter tells it. Null: there was no read (one
   * chapter, an abort) or it failed.
   */
  wholeRead: { fixes: WholeReadFix[] } | null;
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Waits until all `promises` settle, or the signal aborts. */
async function settledOrAborted(
  promises: Promise<unknown>[],
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted) return;
  let onAbort = () => {};
  const aborted = new Promise<void>((resolve) => {
    onAbort = resolve;
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    await Promise.race([Promise.allSettled(promises), aborted]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

export async function writeChronicle(
  deps: WritingContextDeps &
    LoadPublicDataDeps & {
      aiService: Pick<
        AiService,
        "streamChapter" | "reviewChapter" | "readChronicle" | "assignTopics"
      >;
    },
  input: WriteChronicleInput,
  emit: (event: ChronicleEvent) => void,
): Promise<WriteChronicleResult> {
  const result: WriteChronicleResult = {
    written: [],
    empty: [],
    skippedWithText: [],
    failed: [],
    aborted: false,
    materialsNote: null,
    failedSources: [],
    reviews: [],
    wholeRead: null,
  };
  const finish = (): WriteChronicleResult => {
    result.aborted = input.abortSignal.aborted;
    const ok = result.failed.length === 0 && !result.aborted;
    emit({
      kind: "generation-finished",
      ok,
      ...(ok
        ? {}
        : {
            error: result.aborted
              ? "Psaní bylo přerušeno."
              : `Nepodařilo se napsat: ${result.failed.map((f) => f.chapter).join(", ")}`,
          }),
    });
    return result;
  };

  let publicData: PublicData;
  try {
    publicData = await loadChroniclePublicData(deps, input);
  } catch (e) {
    // Aborted while downloading: nothing is written or reviewed.
    if (input.abortSignal.aborted) return finish();
    throw e;
  }
  const ctx = await loadWritingContext(
    deps,
    input.entryId,
    input.municipalityId,
    publicData,
  );
  result.materialsNote = ctx.materialsNote;
  result.failedSources = ctx.failedSources;

  const currentText = async () =>
    (await deps.chronicleEntryRepository.findById(input.entryId))?.content ??
    "";
  const save = async (
    content: string,
    kind: "content-updated" | "content-revised" = "content-updated",
  ) => {
    await deps.chronicleEntryRepository.update(input.entryId, { content });
    emit({ kind, content });
  };

  // Every save runs after the previous one; a failed save does not stop the
  // later ones.
  let saving: Promise<unknown> = Promise.resolve();
  const locked = <T>(task: () => Promise<T>): Promise<T> => {
    const run = saving.then(task);
    saving = run.catch(() => {});
    return run;
  };

  let text = ctx.entry.content ?? "";
  if (listChapters(text).length === 0) {
    text = applyOutline(
      text,
      templateChapters(
        ctx.municipality.chronicleStyleText,
        ctx.municipality.name,
      ),
    ).content;
    await locked(() => save(text));
  }

  const chapters = listChapters(text);
  let toWrite: string[];
  if (input.chapters?.length) {
    const wanted = new Set<string>();
    for (const name of input.chapters) {
      const found = chapters.find(
        (c) => normalizeHeading(c.heading) === normalizeHeading(name),
      );
      if (found) wanted.add(found.heading);
      else {
        result.failed.push({
          chapter: name,
          error: `Kapitola „${name}“ v textu není – nejdřív ji přidejte do osnovy.`,
        });
      }
    }
    toWrite = chapters.map((c) => c.heading).filter((h) => wanted.has(h));
  } else {
    toWrite = chapters.filter((c) => !c.hasText).map((c) => c.heading);
    result.skippedWithText = chapters
      .filter((c) => c.hasText)
      .map((c) => c.heading);
  }

  let topics: ChapterTopic[] = [];
  if (toWrite.length > 1 && !input.abortSignal.aborted) {
    topics = await assignTopics(deps, {
      modelId: ctx.modelId,
      prefix: ctx.prefix,
      chapters: chapters.map((c) => c.heading),
      currentText: text,
      instructions: input.instructions,
      abortSignal: input.abortSignal,
      report: input.report,
    })
      // Only the abort is thrown: the loop below then writes nothing.
      .catch(() => []);
  }

  const writeOne = async (heading: string): Promise<string> => {
    // Announced on every try: the text of a failed try starts again.
    emit({
      kind: "generation-step",
      chapter: heading,
      totalSteps: toWrite.length,
    });
    const fresh = await currentText();
    const { textStream, finalResult } = withUsageScope(
      { purpose: "write" },
      () =>
        deps.aiService.streamChapter(
          ctx.modelId,
          {
            ...ctx.prefix,
            outline: outlineOf(fresh),
            currentText: fresh,
            chapter: heading,
            instructions: input.instructions,
            topics,
          },
          input.abortSignal,
        ),
    );
    try {
      for await (const chunk of textStream) {
        emit({ kind: "generation-text", text: chunk });
      }
    } catch {
      // The final result carries the error.
    }
    return (await finalResult).content;
  };

  /** Applies a review's fixes to the chapter as it is now; their reasons. */
  const saveFixes = async (
    heading: string,
    fixes: ReviewFix[],
  ): Promise<string[]> => {
    if (fixes.length === 0) return [];
    try {
      return await locked(async () => {
        const fresh = await currentText();
        // Dropped with the writing.
        if (input.abortSignal.aborted) return [];
        const chapter = getSection(fresh, heading, { level: 1 });
        // The user removed the chapter meanwhile.
        if (chapter === null) return [];
        // The user may have edited the chapter: only fixes still in place.
        const { text: revised, applied } = applyReviewFixes(chapter, fixes);
        if (applied.length === 0) return [];
        await save(
          replaceSection(fresh, heading, revised, { level: 1 }) ?? fresh,
          "content-revised",
        );
        return applied.map((f) => f.reason);
      });
    } catch (e) {
      console.warn(`Saving the review of chapter "${heading}" failed`, e);
      return [];
    }
  };

  // Each settles once its fixes are saved; never rejects.
  const reviews: Promise<void>[] = [];
  const reviewResults: (ChapterReviewResult | undefined)[] = [];
  const startReview = (
    heading: string,
    chapterText: string,
    chronicleText: string,
  ) => {
    const index = reviews.length;
    const review = reviewChapter(deps, {
      prefix: ctx.prefix,
      chapter: heading,
      chapterText,
      chronicleText,
      instructions: input.instructions,
      topics,
      abortSignal: input.abortSignal,
      report: input.report,
    })
      // Only the abort is thrown: the review is dropped with the writing.
      .catch(() => null);
    reviews.push(
      review.then(async (outcome) => {
        if (!outcome) return;
        reviewResults[index] = {
          chapter: heading,
          reviewed: outcome.reviewed,
          fixes: await saveFixes(heading, outcome.applied),
          questions: outcome.questions,
        };
      }),
    );
  };

  emit({
    kind: "generation-started",
    sectionIds: input.chapters?.length ? input.chapters : null,
  });

  for (const heading of toWrite) {
    if (input.abortSignal.aborted) break;

    let output: string | null = null;
    let lastError = "";
    for (let attempt = 0; attempt < 2 && output === null; attempt++) {
      try {
        output = await writeOne(heading);
      } catch (e) {
        if (input.abortSignal.aborted) break;
        lastError = errorMessage(e);
      }
    }
    if (input.abortSignal.aborted) break;
    if (output === null) {
      result.failed.push({ chapter: heading, error: lastError });
      continue;
    }

    const chapter = normalizeChapter(output, heading);
    if (!chapter) {
      result.empty.push(heading);
      continue;
    }
    const saved = await locked(async () => {
      const fresh = await currentText();
      const content =
        replaceSection(fresh, heading, chapter, { level: 1 }) ??
        (fresh.trim() ? `${fresh.trim()}\n\n${chapter}` : chapter);
      await save(content);
      return content;
    });
    result.written.push(heading);
    // Aborted during the save: a review would show its progress forever.
    if (input.abortSignal.aborted) break;
    startReview(heading, chapter, saved);
  }

  // The fixes of the last chapters are saved before the writing ends; an
  // abort drops the reviews still running.
  await settledOrAborted(reviews, input.abortSignal);
  result.reviews = reviewResults.filter((r) => r !== undefined);

  if (result.written.length > 1 && !input.abortSignal.aborted) {
    const saveWholeRead = (fixes: ChronicleReadFix[]) =>
      locked(async () => {
        const fresh = await currentText();
        if (input.abortSignal.aborted) return [];
        // The user may have edited meanwhile: only fixes still in place.
        const { text: revised, applied } = applyWholeReadFixes(
          fresh,
          fixes,
          result.written,
        );
        if (applied.length > 0) await save(revised, "content-revised");
        return applied;
      });
    const fixes = await readWholeChronicle(deps, {
      prefix: ctx.prefix,
      chronicleText: await currentText(),
      chapters: result.written,
      topics,
      instructions: input.instructions,
      abortSignal: input.abortSignal,
      report: input.report,
      save: saveWholeRead,
    })
      // Only the abort is thrown: the read is dropped with the writing.
      .catch(() => null);
    result.wholeRead = fixes && { fixes };
  }
  return finish();
}
