import { describe, it, expect } from "vitest";
import { createTurnRegistry } from "../running-turns";

describe("turn registry", () => {
  it("lets one turn run at a time for a conversation", () => {
    const turns = createTurnRegistry();
    const release = turns.begin("e1");
    expect(release).toBeTypeOf("function");
    expect(turns.isRunning("e1")).toBe(true);
    expect(turns.begin("e1")).toBeNull();
    // Another conversation is free.
    expect(turns.begin("e2")).toBeTypeOf("function");

    release!();
    expect(turns.isRunning("e1")).toBe(false);
    expect(turns.begin("e1")).toBeTypeOf("function");
  });

  it("does not let a released turn end the next one", () => {
    const turns = createTurnRegistry();
    const first = turns.begin("e1")!;
    first();
    turns.begin("e1");
    first();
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
    expect(turns.begin("e1")).toBeTypeOf("function");
  });
});
