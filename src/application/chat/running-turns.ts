/**
 * Which conversations Dalimil is answering right now. A turn can take
 * minutes (reading documents, writing the chronicle) and goes on when the
 * page closes; a page opened meanwhile must wait for it instead of asking
 * again, or the same message is answered – and its work done – twice.
 * Per server process, which is where the app runs.
 */

/** Thrown when a conversation gets a new turn while one is running. */
export class TurnInProgressError extends Error {
  constructor() {
    super("Dalimil is still answering the previous message.");
    this.name = "TurnInProgressError";
  }
}

export interface TurnRegistry {
  /** Marks a turn as running; null when one runs already. Returns its end. */
  begin(key: string): (() => void) | null;
  isRunning(key: string): boolean;
}

export function createTurnRegistry(
  options: { maxMs?: number; now?: () => number } = {},
): TurnRegistry {
  // A turn that never said it ended (a crashed stream) frees its
  // conversation after the longest a turn may run.
  const maxMs = options.maxMs ?? 60 * 60 * 1000;
  const now = options.now ?? Date.now;
  const started = new Map<string, { at: number }>();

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
      const turn = { at: now() };
      started.set(key, turn);
      return () => {
        // Only this turn's end frees the conversation.
        if (started.get(key) === turn) started.delete(key);
      };
    },
    isRunning,
  };
}
