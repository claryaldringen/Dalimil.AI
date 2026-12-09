import type { AiService } from "@/domain/services/ai-service";
import { listSections, normalizeHeading } from "@/lib/markdown-sections";
import {
  loadWritingContext,
  outlineOf,
  type WritingContextDeps,
} from "./writing-context";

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

/**
 * Has the municipality's writing model write one section anew – from all the
 * year's materials and the whole current text, like a chapter of the
 * chronicle – and returns its Markdown at the section's own heading level.
 * Throws when the writer fails or writes nothing.
 */
export async function draftSection(
  deps: WritingContextDeps & { aiService: Pick<AiService, "streamChapter"> },
  input: DraftSectionInput,
): Promise<string> {
  const ctx = await loadWritingContext(
    deps,
    input.entryId,
    input.municipalityId,
  );
  const current = ctx.entry.content ?? "";
  const level =
    listSections(current).find(
      (s) => normalizeHeading(s.heading) === normalizeHeading(input.heading),
    )?.level ?? 1;
  const facts = input.facts?.length
    ? `\n\nFacts the text must contain:\n${input.facts.map((f) => `- ${f}`).join("\n")}`
    : "";

  const { finalResult } = deps.aiService.streamChapter(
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
  );
  const generated = (await finalResult).content.trim();
  if (!generated) throw new Error("The writer returned no text.");

  const marks = "#".repeat(level);
  return /^#{1,6}\s/.test(generated)
    ? generated.replace(/^#{1,6}(?=\s)/, marks)
    : `${marks} ${input.heading}\n\n${generated}`;
}
