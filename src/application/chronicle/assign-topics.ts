import type {
  AiService,
  ChapterTopic,
  WritingPrefix,
} from "@/domain/services/ai-service";
import type { ActivityItem } from "@/lib/activity";
import { reviewTimeoutMs } from "@/lib/ai-models";
import { normalizeHeading } from "@/lib/markdown-sections";
import { withUsageScope } from "@/lib/usage-scope";

/**
 * Before a chronicle is written chapter by chapter, one call to the writing
 * model gives each of the year's matters (a building work with its grant and
 * the council's decisions, an event, a dispute) to the one chapter that tells
 * it whole. Each chapter's writer then gets the list, so a matter is not told
 * in pieces by the kind of source, and the last read of the whole chronicle
 * knows which chapter keeps what. A failed or timed-out call is not repeated:
 * the chapters are written without the list. Only the caller's own abort is
 * thrown.
 */
export async function assignTopics(
  deps: { aiService: Pick<AiService, "assignTopics"> },
  input: {
    modelId: string;
    prefix: WritingPrefix;
    /** Headings of all chapters of the chronicle. */
    chapters: string[];
    currentText: string;
    instructions?: string;
    abortSignal?: AbortSignal;
    /** Default: reviewTimeoutMs(). */
    timeoutMs?: number;
    report?: (item: ActivityItem) => void;
  },
): Promise<ChapterTopic[]> {
  const { report } = input;
  const label = "Rozvržení roku do kapitol";
  report?.({ label, state: "running" });

  const signals = [AbortSignal.timeout(input.timeoutMs ?? reviewTimeoutMs())];
  if (input.abortSignal) signals.push(input.abortSignal);

  try {
    const { topics } = await withUsageScope({ purpose: "assign-topics" }, () =>
      deps.aiService.assignTopics(
        input.modelId,
        {
          ...input.prefix,
          chapters: input.chapters,
          currentText: input.currentText,
          instructions: input.instructions,
        },
        AbortSignal.any(signals),
      ),
    );
    // Only chapters the chronicle has, under their own headings.
    const assigned = topics.flatMap((t) => {
      const chapter = input.chapters.find(
        (c) => normalizeHeading(c) === normalizeHeading(t.chapter),
      );
      return chapter && t.topic.trim()
        ? [{ topic: t.topic.trim(), chapter }]
        : [];
    });
    report?.({ label, state: "done" });
    return assigned;
  } catch (error) {
    if (input.abortSignal?.aborted) throw error;
    console.warn("Assigning the year's matters to chapters failed", error);
    report?.({ label, state: "failed", note: "nepodařilo se" });
    return [];
  }
}
