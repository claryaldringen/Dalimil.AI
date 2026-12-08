import type { AiService } from "@/domain/services/ai-service";
import type { ChronicleEvent } from "@/lib/chronicle-chat";
import { applyOutline, listChapters } from "@/lib/chronicle-outline";
import { normalizeHeading, replaceSection } from "@/lib/markdown-sections";
import { templateChapters } from "./template";
import {
  loadWritingContext,
  outlineOf,
  type WritingContextDeps,
} from "./writing-context";

/**
 * Writes the chronicle chapter by chapter: each chapter is one call to the
 * municipality's writing model with all materials, the guide and the text so
 * far (docs/plans/2026-12-08-chronicle-workflow-design.md, writer (b)).
 * "Write the chronicle" fills the chapters without text; a chapter with text
 * is rewritten only when named. Every save re-reads the text and replaces only
 * its own chapter, so changes made elsewhere meanwhile stay.
 */

export interface WriteChronicleInput {
  entryId: string;
  municipalityId: string;
  /** Chapters to (re)write; omitted = every chapter without text. */
  chapters?: string[];
  /** The user's wishes, in Czech. */
  instructions?: string;
  abortSignal: AbortSignal;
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
}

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

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export async function writeChronicle(
  deps: WritingContextDeps & { aiService: Pick<AiService, "streamChapter"> },
  input: WriteChronicleInput,
  emit: (event: ChronicleEvent) => void,
): Promise<WriteChronicleResult> {
  const ctx = await loadWritingContext(
    deps,
    input.entryId,
    input.municipalityId,
  );
  const result: WriteChronicleResult = {
    written: [],
    empty: [],
    skippedWithText: [],
    failed: [],
    aborted: false,
    materialsNote: ctx.materialsNote,
  };

  const currentText = async () =>
    (await deps.chronicleEntryRepository.findById(input.entryId))?.content ??
    "";
  const save = async (content: string) => {
    await deps.chronicleEntryRepository.update(input.entryId, { content });
    emit({ kind: "content-updated", content });
  };

  let text = ctx.entry.content ?? "";
  if (listChapters(text).length === 0) {
    text = applyOutline(
      text,
      templateChapters(ctx.municipality.chronicleStyleText),
    ).content;
    await save(text);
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

  const writeOne = async (heading: string): Promise<string> => {
    const fresh = await currentText();
    const { textStream, finalResult } = deps.aiService.streamChapter(
      ctx.modelId,
      {
        ...ctx.prefix,
        outline: outlineOf(fresh),
        currentText: fresh,
        chapter: heading,
        instructions: input.instructions,
      },
      input.abortSignal,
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

  emit({
    kind: "generation-started",
    sectionIds: input.chapters?.length ? input.chapters : null,
  });

  for (const heading of toWrite) {
    if (input.abortSignal.aborted) break;
    emit({
      kind: "generation-step",
      label: `Píšu kapitolu „${heading}“`,
      totalSteps: toWrite.length,
    });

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
    const fresh = await currentText();
    await save(
      replaceSection(fresh, heading, chapter, { level: 1 }) ??
        (fresh.trim() ? `${fresh.trim()}\n\n${chapter}` : chapter),
    );
    result.written.push(heading);
  }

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
}
