import { describe, it, expect } from "vitest";
import { createTurnRegistry, readToEnd } from "../running-turns";

describe("turn registry", () => {
  it("lets one turn run at a time for a conversation", () => {
    const turns = createTurnRegistry();
    const turn = turns.begin("e1");
    expect(turn).not.toBeNull();
    expect(turns.isRunning("e1")).toBe(true);
    expect(turns.begin("e1")).toBeNull();
    // Another conversation is free.
    expect(turns.begin("e2")).not.toBeNull();

    turn!.end();
    expect(turns.isRunning("e1")).toBe(false);
    expect(turns.begin("e1")).not.toBeNull();
  });

  it("does not let a released turn end the next one", () => {
    const turns = createTurnRegistry();
    const first = turns.begin("e1")!;
    first.end();
    turns.begin("e1");
    first.end();
    expect(turns.isRunning("e1")).toBe(true);
  });

  it("forgets a turn that never ended after the longest a turn may run", () => {
    let now = 0;
    const turns = createTurnRegistry({ maxMs: 1000, now: () => now });
    turns.begin("e1");
    now = 999;
    expect(turns.isRunning("e1")).toBe(true);
    now = 1001;
    expect(turns.isRunning("e1")).toBe(false);
    expect(turns.begin("e1")).not.toBeNull();
  });

  it("stops the running turn of a conversation, which then ends itself", () => {
    const turns = createTurnRegistry();
    const turn = turns.begin("e1")!;
    const other = turns.begin("e2")!;
    expect(turn.signal.aborted).toBe(false);

    expect(turns.stop("e1")).toBe(true);
    expect(turn.signal.aborted).toBe(true);
    expect(other.signal.aborted).toBe(false);
    // Stopped, it still holds the conversation until it has wound down
    // (and saved what it said).
    expect(turns.isRunning("e1")).toBe(true);

    turn.end();
    expect(turns.isRunning("e1")).toBe(false);
  });

  it("stops nothing when no turn runs", () => {
    const turns = createTurnRegistry();
    expect(turns.stop("e1")).toBe(false);

    const ended = turns.begin("e1")!;
    ended.end();
    expect(turns.stop("e1")).toBe(false);
    expect(ended.signal.aborted).toBe(false);
  });

  it("does not stop the next turn with a stop meant for none", () => {
    const turns = createTurnRegistry();
    turns.stop("e1");
    expect(turns.begin("e1")!.signal.aborted).toBe(false);
  });
});

describe("readToEnd", () => {
  /** A stream that sends `count` chunks, one per pull, then closes. */
  function source(count: number) {
    let sent = 0;
    let closed = false;
    const stream = new ReadableStream<number>({
      pull(controller) {
        if (sent === count) {
          closed = true;
          controller.close();
          return;
        }
        controller.enqueue(sent++);
      },
    });
    return { stream, sent: () => sent, closed: () => closed };
  }

  it("passes the whole stream on to the page", async () => {
    const { stream } = source(3);
    const turn = readToEnd(stream);
    const read: number[] = [];
    const reader = turn.stream.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      read.push(value as number);
    }
    expect(read).toEqual([0, 1, 2]);
    await turn.done;
  });

  it("reads the stream to its end when the page stops reading", async () => {
    const src = source(50);
    const turn = readToEnd(src.stream);

    await turn.stream.cancel();
    await turn.done;

    expect(src.sent()).toBe(50);
    expect(src.closed()).toBe(true);
  });

  it("reads the stream to its end when nobody reads the page's stream", async () => {
    const src = source(5);
    const turn = readToEnd(src.stream);
    await turn.done;
    expect(src.closed()).toBe(true);
  });
});
