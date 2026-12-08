import { describe, it, expect } from "vitest";
import { planMessageSave } from "../plan-message-save";

const at = (id: string, position: number) => ({ id, position });

describe("planMessageSave", () => {
  it("updates known ids in place", () => {
    const plan = planMessageSave(
      [at("a", 0), at("b", 1)],
      [{ id: "a" }, { id: "b" }],
      [],
    );
    expect(plan).toEqual({ updates: ["a", "b"], inserts: [], deletes: [] });
  });

  it("appends new ids after the highest position in the given order", () => {
    // "x" was appended by someone else (Claude Code) during the turn.
    const plan = planMessageSave(
      [at("a", 0), at("x", 1)],
      [{ id: "a" }, { id: "c" }, { id: "d" }],
      [],
    );
    expect(plan.updates).toEqual(["a"]);
    expect(plan.inserts).toEqual([at("c", 2), at("d", 3)]);
    expect(plan.deletes).toEqual([]);
  });

  it("deletes only the ids it is told to", () => {
    const plan = planMessageSave(
      [at("a", 0), at("b", 1), at("x", 2)],
      [{ id: "a" }],
      ["b"],
    );
    expect(plan.deletes).toEqual(["b"]);
    expect(plan.updates).toEqual(["a"]);
  });

  it("starts at position 0 in an empty conversation", () => {
    const plan = planMessageSave([], [{ id: "a" }, { id: "b" }], []);
    expect(plan.inserts).toEqual([at("a", 0), at("b", 1)]);
  });

  it("does not insert an id it was asked to delete", () => {
    const plan = planMessageSave([at("a", 0)], [{ id: "b" }], ["b"]);
    expect(plan.inserts).toEqual([]);
    expect(plan.deletes).toEqual([]);
  });
});
