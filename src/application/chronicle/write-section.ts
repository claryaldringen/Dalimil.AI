import type { AiService } from "@/domain/services/ai-service";
import type { ActivityItem } from "@/lib/activity";
import {
  listSections,
  normalizeHeading,
  replaceSection,
} from "@/lib/markdown-sections";
import type { LoadPublicDataDeps } from "../public-data/load-public-data";
import { reviewChapter, type ChapterReviewOutcome } from "./review-chapter";
import {
  loadChroniclePublicData,
  loadWritingContext,
  outlineOf,
  type WritingContextDeps,
} from "./writing-context";
import { withUsageScope } from "@/lib/usage-scope";

export interface DraftSectionInput {
  entryId: string;
  municipalityId: string;
  /** Heading of the section, without "#". */
  heading: string;
  /** What should change, in the user's terms. */
  instructions: string;
  /** Facts the text must contain (what the user told). */
  facts?: string[];
  abortSignal?: AbortSignal;
}

export interface DraftedSection {
  /** The section as it should be saved: the writer's text with the reviewer's fixes. */
  text: string;
  review: ChapterReviewOutcome;
  /** Labels of the public sources that could not be downloaded. */
  failedSources: string[];
}

/**
 * Has the municipality's writing model write one section anew – from what the
 * user gave, the website and the public data (downloaded for this call) and
 * the whole current text, like a chapter of the chronicle – and returns its
 * Markdown at the section's own heading level.
 * A second reader reviews the new section (in place in the chronicle) and its
 * clear fixes are applied; a failed review leaves the writer's text.
 * Throws when the writer fails, writes nothing, or writes something other
 * than the section (`assertOneSection`).
 */
export async function draftSection(
  deps: WritingContextDeps &
    LoadPublicDataDeps & {
      aiService: Pick<AiService, "streamChapter" | "reviewChapter">;
    },
  input: DraftSectionInput & { report?: (item: ActivityItem) => void },
): Promise<DraftedSection> {
  const publicData = await loadChroniclePublicData(deps, input);
  const ctx = await loadWritingContext(
    deps,
    input.entryId,
    input.municipalityId,
    publicData,
  );
  const current = ctx.entry.content ?? "";
  const level =
    listSections(current).find(
      (s) => normalizeHeading(s.heading) === normalizeHeading(input.heading),
    )?.level ?? 1;
  const facts = input.facts?.length
    ? `\n\nFacts the text must contain:\n${input.facts.map((f) => `- ${f}`).join("\n")}`
    : "";

  const { finalResult } = withUsageScope({ purpose: "write" }, () =>
    deps.aiService.streamChapter(
      ctx.modelId,
      {
        ...ctx.prefix,
        outline: outlineOf(current),
        currentText: current,
        chapter: input.heading,
        level,
        instructions: `${input.instructions}${facts}`,
      },
      input.abortSignal,
    ),
  );
  const generated = (await finalResult).content.trim();
  if (!generated) throw new Error("The writer returned no text.");

  const marks = "#".repeat(level);
  const section = /^#{1,6}\s/.test(generated)
    ? generated.replace(/^#{1,6}(?=\s)/, marks)
    : `${marks} ${input.heading}\n\n${generated}`;
  assertOneSection(section, input.heading, level);

  const chronicleText =
    replaceSection(current, input.heading, section) ??
    (current.trim() ? `${current.trim()}\n\n${section}` : section);
  const review = await reviewChapter(deps, {
    prefix: ctx.prefix,
    chapter: input.heading,
    chapterText: section,
    chronicleText,
    instructions: input.instructions,
    facts: input.facts,
    abortSignal: input.abortSignal,
    report: input.report,
  });
  return { text: review.text, review, failedSources: ctx.failedSources };
}

/**
 * The writer's text must be the section asked for and nothing more: a text
 * that starts with another heading, or goes on into the next section at its
 * level or above, would put other sections – up to the whole chronicle –
 * inside this one. Nothing is saved; Dalimil hears why.
 */
function assertOneSection(section: string, heading: string, level: number) {
  const [first, ...rest] = listSections(section);
  if (normalizeHeading(first.heading) !== normalizeHeading(heading)) {
    throw new Error(
      `The writer wrote "${first.heading}" instead of the section "${heading}"; nothing was saved.`,
    );
  }
  const next = rest.find((s) => s.level <= level);
  if (next) {
    throw new Error(
      `The writer went on past the section "${heading}" into "${next.heading}"; nothing was saved.`,
    );
  }
}
