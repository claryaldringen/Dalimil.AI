"use client";

import { useEffect, useMemo, useRef, type RefObject } from "react";
import { Loader2 } from "lucide-react";
import { liveChapter } from "@/lib/chapter-text";
import { markdownToHtml } from "./chronicle-editor-extensions";
import { PAGE_CLASS, PAGE_TEXT_CLASS } from "./chronicle-editor";
import type { GenerationState } from "./generation-state";

/** One slim line above the page: what Dalimil writes and how far he is. */
export function GenerationStatus({
  generation,
}: {
  generation: GenerationState;
}) {
  const { chapter, chapters, totalSteps } = generation;
  const done = chapters.length - (chapter ? 1 : 0);
  const label = chapter
    ? `Dalimil píše kapitolu „${chapter}“`
    : chapters.length > 0
      ? "Dalimil píše kroniku…"
      : "Dalimil připravuje podklady…";

  return (
    <div
      role="status"
      aria-live="polite"
      className="bg-background/95 sticky top-0 z-10 mx-auto mb-3 w-full max-w-[44rem] overflow-hidden rounded-md border shadow-sm backdrop-blur"
    >
      <div className="flex items-center gap-2 px-3 py-2 text-sm">
        <Loader2 className="text-primary size-4 shrink-0 animate-spin" />
        <span className="min-w-0 truncate">{label}</span>
        <span className="text-muted-foreground ml-auto shrink-0 text-xs">
          <span className="hidden sm:inline">Nechte stránku otevřenou</span>
          {chapter && totalSteps ? (
            <span className="text-foreground ml-3 text-sm tabular-nums">
              {chapters.length} z {totalSteps}
            </span>
          ) : null}
        </span>
      </div>
      {totalSteps ? (
        <div className="bg-muted h-0.5">
          <div
            className="bg-primary h-full transition-[width] duration-500"
            style={{ width: `${Math.min(100, (done / totalSteps) * 100)}%` }}
          />
        </div>
      ) : null}
    </div>
  );
}

/**
 * The chronicle while Dalimil writes: the chapter grows in its place, with a
 * caret at its end, and the page follows it until the user scrolls away
 * (`followingRef` turns false; a new chapter turns it back on).
 */
export function ChronicleLiveText({
  content,
  generation,
  followingRef,
}: {
  content: string;
  generation: GenerationState;
  followingRef: RefObject<boolean>;
}) {
  const { chapter, text } = generation;
  const parts = useMemo(
    () =>
      chapter
        ? liveChapter(content, chapter, text)
        : { before: content.trim(), live: "", after: "" },
    [content, chapter, text],
  );
  const before = useMemo(() => markdownToHtml(parts.before), [parts.before]);
  const live = useMemo(() => markdownToHtml(parts.live), [parts.live]);
  const after = useMemo(() => markdownToHtml(parts.after), [parts.after]);

  useEffect(() => {
    followingRef.current = true;
  }, [chapter, followingRef]);

  const end = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (followingRef.current)
      end.current?.scrollIntoView?.({ block: "nearest" });
  }, [live, followingRef]);

  return (
    <div className={PAGE_CLASS}>
      <div className={`${PAGE_TEXT_CLASS} min-h-[70vh]`}>
        {before && (
          <div
            className="chronicle-part"
            dangerouslySetInnerHTML={{ __html: before }}
          />
        )}
        {live && (
          <div
            className="chronicle-part chronicle-live"
            dangerouslySetInnerHTML={{ __html: live }}
          />
        )}
        <span ref={end} aria-hidden />
        {after && (
          <div
            className="chronicle-part"
            dangerouslySetInnerHTML={{ __html: after }}
          />
        )}
      </div>
    </div>
  );
}
