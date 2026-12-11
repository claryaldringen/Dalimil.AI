/**
 * Which conversations Dalimil is answering right now. A turn can take
 * minutes (reading documents, writing the chronicle) and goes on when the
 * page closes – only the user's Stop ends it early; a page opened meanwhile
 * must wait for it instead of asking again, or the same message is answered
 * – and its work done – twice.
 * Per server process, which is where the app runs.
 */

import { consumeStream } from "ai";
import { PENDING_STOP_MS, type StopOutcome } from "@/lib/turn-running";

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
  /**
   * Marks a turn as running; null when one runs already. `messageId` is the
   * message it answers: a Stop that came for it first starts it stopped.
   */
  begin(key: string, messageId?: string): RunningTurn | null;
  isRunning(key: string): boolean;
  /**
   * Stops the running turn when it answers `messageId`, or whatever turn
   * runs when no message is named (a page waiting for the turn); the turn
   * keeps the conversation until it has wound down and saved what it said.
   * Otherwise a stop for `messageId` waits a little for that message's turn:
   * the Stop button can be pressed while the message is still on its way to
   * the server (`early`), and another message's turn may still be running
   * (`other-turn`: it goes on, and the message then gets a 409).
   */
  stop(key: string, messageId?: string): StopOutcome;
}

export function createTurnRegistry(
  options: { maxMs?: number; pendingStopMs?: number; now?: () => number } = {},
): TurnRegistry {
  // A turn that never said it ended (a crashed stream) frees its
  // conversation after the longest a turn may run.
  const maxMs = options.maxMs ?? 60 * 60 * 1000;
  const pendingStopMs = options.pendingStopMs ?? PENDING_STOP_MS;
  const now = options.now ?? Date.now;
  const started = new Map<
    string,
    { at: number; controller: AbortController; messageId?: string }
  >();
  /** Stops that came before their message's turn began, by conversation. */
  const earlyStops = new Map<string, { messageId: string; at: number }>();

  /** Whether a stop for this message came first (and is still fresh). */
  const stoppedEarly = (key: string, messageId?: string) => {
    const early = earlyStops.get(key);
    earlyStops.delete(key);
    return (
      early !== undefined &&
      early.messageId === messageId &&
      now() - early.at <= pendingStopMs
    );
  };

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
    begin(key, messageId) {
      if (isRunning(key)) return null;
      const turn = { at: now(), controller: new AbortController(), messageId };
      if (stoppedEarly(key, messageId)) turn.controller.abort();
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
    stop(key, messageId) {
      const running = isRunning(key) ? started.get(key) : undefined;
      if (running && (!messageId || running.messageId === messageId)) {
        running.controller.abort();
        return "turn";
      }
      if (!messageId) return "none";
      earlyStops.set(key, { messageId, at: now() });
      return running ? "other-turn" : "early";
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
 * after the page has stopped reading – closed, reloaded or left. `onEnd`
 * runs once the stream is over, also when it failed: the turn's `end`, so a
 * stream that broke before saving does not hold its conversation.
 */
export function readToEnd(
  stream: ReadableStream,
  onEnd?: () => void,
): ChatTurn {
  const [forPage, forServer] = stream.tee();
  const done = consumeStream({
    stream: forServer,
    onError: (error) => console.error("[chat turn] stream failed", error),
  }).finally(() => onEnd?.());
  return { stream: forPage, done };
}
