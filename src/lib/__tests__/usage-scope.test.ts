// @vitest-environment node
import { describe, it, expect } from "vitest";
import {
  currentUsageScope,
  inUsageScope,
  withUsageScope,
} from "../usage-scope";

const turn = {
  userId: "u1",
  municipalityId: "m1",
  chronicleEntryId: "c1",
  purpose: "chat" as const,
};

describe("usage scope", () => {
  it("is empty outside any scope", () => {
    expect(currentUsageScope()).toEqual({
      userId: null,
      municipalityId: null,
      chronicleEntryId: null,
      purpose: "other",
    });
    expect(inUsageScope()).toBe(false);
  });

  it("returns what the function returns", async () => {
    expect(withUsageScope(turn, () => 42)).toBe(42);
    await expect(withUsageScope(turn, async () => "done")).resolves.toBe(
      "done",
    );
  });

  it("fills what an outer scope does not set with nulls and 'other'", () => {
    withUsageScope({ userId: "u1" }, () => {
      expect(currentUsageScope()).toEqual({
        userId: "u1",
        municipalityId: null,
        chronicleEntryId: null,
        purpose: "other",
      });
      expect(inUsageScope()).toBe(true);
    });
  });

  it("merges an inner scope into the outer one", () => {
    withUsageScope(turn, () => {
      withUsageScope({ purpose: "write" }, () => {
        expect(currentUsageScope()).toEqual({ ...turn, purpose: "write" });
      });
      expect(currentUsageScope()).toEqual(turn);
    });
    expect(inUsageScope()).toBe(false);
  });

  it("lets an inner scope clear an id with null but not with undefined", () => {
    withUsageScope(turn, () => {
      withUsageScope({ chronicleEntryId: undefined, userId: null }, () => {
        expect(currentUsageScope()).toEqual({ ...turn, userId: null });
      });
    });
  });

  it("survives await and setTimeout", async () => {
    const seen = await withUsageScope(turn, async () => {
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 5));
      return new Promise((resolve) =>
        setTimeout(() => resolve(currentUsageScope()), 5),
      );
    });
    expect(seen).toEqual(turn);
  });

  it("stays with a promise started inside and awaited outside", async () => {
    const started = withUsageScope(turn, () =>
      (async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        return currentUsageScope();
      })(),
    );
    expect(currentUsageScope().purpose).toBe("other");
    await expect(started).resolves.toEqual(turn);
  });

  it("keeps parallel scopes apart", async () => {
    const read = (purpose: "write" | "review") =>
      withUsageScope({ purpose }, async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        return currentUsageScope().purpose;
      });
    await expect(Promise.all([read("write"), read("review")])).resolves.toEqual(
      ["write", "review"],
    );
  });
});
