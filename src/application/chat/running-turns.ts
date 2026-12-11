/**
 * Which conversations Dalimil is answering right now. A turn can take
 * minutes (reading documents, writing the chronicle) and goes on when the
 * page closes – only the user's Stop ends it early; a page opened meanwhile
 * must wait for it instead of asking again, or the same message is answered
 * – and its work done – twice.
 * Per server process, which is where the app runs.
 */

import { consumeStream } from "ai";

/** Thrown when a conversation gets a new turn while one is running. */
export class TurnInProgressError extends Error {
  constructor() {
    super("Dalimil is still answering the previous message.");
    this.name = "TurnInProgressError";
  }
}

export interface RunningTurn {
  /** Aborted when the user stops the turn – never when the page closes. */
  signal: AbortSignal;
  /** Frees the conversation; only this turn's end does. */
  end(): void;
}

export interface TurnRegistry {
  /** Marks a turn as running; null when one runs already. */
  begin(key: string): RunningTurn | null;
  isRunning(key: string): boolean;
  /**
   * Stops the running turn; it keeps the conversation until it has wound
   * down and saved what it said. False when no turn runs.
   */
  stop(key: string): boolean;
}

export function createTurnRegistry(
  options: { maxMs?: number; now?: () => number } = {},
): TurnRegistry {
  // A turn that never said it ended (a crashed stream) frees its
  // conversation after the longest a turn may run.
  const maxMs = options.maxMs ?? 60 * 60 * 1000;
  const now = options.now ?? Date.now;
  const started = new Map<
    string,
    { at: number; controller: AbortController }
  >();

  const isRunning = (key: string) => {
    const turn = started.get(key);
    if (!turn) return false;
    if (now() - turn.at > maxMs) {
      started.delete(key);
      return false;
    }
    return true;
  };

  return {
    begin(key) {
      if (isRunning(key)) return null;
      const turn = { at: now(), controller: new AbortController() };
      started.set(key, turn);
      return {
        signal: turn.controller.signal,
        end: () => {
          // Only this turn's end frees the conversation.
          if (started.get(key) === turn) started.delete(key);
        },
      };
    },
    isRunning,
    stop(key) {
      if (!isRunning(key)) return false;
      started.get(key)!.controller.abort();
      return true;
    },
  };
}

/** A turn's answer: the stream for the page, and the turn's end. */
export interface ChatTurn {
  /** For the page; the turn does not depend on anyone reading it. */
  stream: ReadableStream;
  /** Settles when the turn has ended and its conversation is saved. */
  done: Promise<void>;
}

/**
 * Hands the turn's stream to the page while the server reads it to its end
 * too: the stream runs (and saves the conversation when it finishes) also
 * after the page has stopped reading – closed, reloaded or left.
 */
export function readToEnd(stream: ReadableStream): ChatTurn {
  const [forPage, forServer] = stream.tee();
  const done = consumeStream({
    stream: forServer,
    onError: (error) => console.error("[chat turn] stream failed", error),
  });
  return { stream: forPage, done };
}
