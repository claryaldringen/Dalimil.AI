import { describe, it, expect } from "vitest";
import { contentVersion } from "../content-version";

describe("contentVersion", () => {
  it("is the same for the same text", () => {
    expect(contentVersion("# Úvod\n\nText.")).toBe(
      contentVersion("# Úvod\n\nText."),
    );
  });

  it("differs for different text", () => {
    expect(contentVersion("a")).not.toBe(contentVersion("b"));
    expect(contentVersion("# Úvod\n\nText.")).not.toBe(
      contentVersion("# Úvod\n\nText!"),
    );
  });

  it("treats a missing text as empty", () => {
    expect(contentVersion(null)).toBe(contentVersion(""));
    expect(contentVersion(undefined)).toBe(contentVersion(""));
  });

  it("is short enough for a request field", () => {
    expect(contentVersion("x".repeat(100_000)).length).toBeLessThanOrEqual(32);
  });
});
