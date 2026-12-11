import { afterEach, describe, expect, it, vi } from "vitest";
import { shortError } from "../short-error";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("shortError", () => {
  it("keeps a short message as it is", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(
      shortError("[loadPublicData]", "budget", new Error("Nedostupné.")),
    ).toBe("Nedostupné.");
    expect(shortError("[loadPublicData]", "budget", "zdroj neodpověděl")).toBe(
      "zdroj neodpověděl",
    );
    expect(log).not.toHaveBeenCalled();
  });

  it("replaces a long database error with a neutral text and logs it under the tag", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const raw = new Error(
      `Failed query: insert into "knowledge_items" ${"($1, $2), ".repeat(200)}`,
    );

    const message = shortError("[loadPublicData]", "weather", raw);

    expect(message).toBe("Technická chyba – podrobnosti jsou v logu serveru.");
    expect(message).not.toContain("insert into");
    expect(log).toHaveBeenCalledWith("[loadPublicData] weather failed:", raw);
  });
});
