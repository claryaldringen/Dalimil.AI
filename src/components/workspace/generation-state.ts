import type { ChronicleEvent } from "@/lib/chronicle-chat";

/** What the chronicle column shows while Dalimil writes. */
export interface GenerationState {
  /** Chapters started so far, in order. */
  chapters: string[];
  totalSteps?: number;
  /** The chapter being written now; null before the first and once saved. */
  chapter: string | null;
  /** The chapter's text as written so far. */
  text: string;
}

/** The writing state after `event`; null when nothing is being written. */
export function nextGeneration(
  state: GenerationState | null,
  event: ChronicleEvent,
): GenerationState | null {
  switch (event.kind) {
    case "generation-started":
      return { chapters: [], chapter: null, text: "" };
    case "generation-step":
      if (!state) return state;
      return {
        ...state,
        chapters:
          state.chapters.at(-1) === event.chapter
            ? state.chapters
            : [...state.chapters, event.chapter],
        totalSteps: event.totalSteps ?? state.totalSteps,
        chapter: event.chapter,
        text: "",
      };
    case "generation-text":
      if (!state?.chapter) return state;
      return { ...state, text: state.text + event.text };
    case "content-updated":
      if (!state) return state;
      return { ...state, chapter: null, text: "" };
    case "content-revised":
      // A reviewed chapter is corrected while the next one is written.
      return state;
    case "generation-finished":
      return null;
  }
}
