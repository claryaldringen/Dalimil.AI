import { describe, expect, it } from "vitest";
import type { ChronicleEvent } from "@/lib/chronicle-chat";
import { nextGeneration, type GenerationState } from "../generation-state";

function run(events: ChronicleEvent[]): GenerationState | null {
  return events.reduce<GenerationState | null>(nextGeneration, null);
}

describe("nextGeneration", () => {
  it("starts with no chapter while the materials are prepared", () => {
    expect(run([{ kind: "generation-started", sectionIds: null }])).toEqual({
      chapters: [],
      chapter: null,
      text: "",
    });
  });

  it("collects the text of the chapter being written", () => {
    expect(
      run([
        { kind: "generation-started", sectionIds: null },
        { kind: "generation-step", chapter: "Úvod", totalSteps: 3 },
        { kind: "generation-text", text: "# Úvod\n\nObec " },
        { kind: "generation-text", text: "Račice" },
      ]),
    ).toEqual({
      chapters: ["Úvod"],
      totalSteps: 3,
      chapter: "Úvod",
      text: "# Úvod\n\nObec Račice",
    });
  });

  it("lets the saved chapter show once it is in the text", () => {
    expect(
      run([
        { kind: "generation-started", sectionIds: null },
        { kind: "generation-step", chapter: "Úvod", totalSteps: 3 },
        { kind: "generation-text", text: "# Úvod\n\nText" },
        { kind: "content-updated", content: "# Úvod\n\nText" },
      ]),
    ).toEqual({ chapters: ["Úvod"], totalSteps: 3, chapter: null, text: "" });
  });

  it("keeps the live chapter when the review corrects the text", () => {
    expect(
      run([
        { kind: "generation-started", sectionIds: null },
        { kind: "generation-step", chapter: "Školství", totalSteps: 2 },
        { kind: "generation-text", text: "# Školství\n\nŠkola " },
        { kind: "content-revised", content: "# Úvod\n\nOpraveno." },
      ]),
    ).toEqual({
      chapters: ["Školství"],
      totalSteps: 2,
      chapter: "Školství",
      text: "# Školství\n\nŠkola ",
    });
  });

  it("starts the text afresh when a chapter is tried once more", () => {
    expect(
      run([
        { kind: "generation-started", sectionIds: null },
        { kind: "generation-step", chapter: "Úvod", totalSteps: 2 },
        { kind: "generation-text", text: "# Úvod\n\nPřeruš" },
        { kind: "generation-step", chapter: "Úvod", totalSteps: 2 },
        { kind: "generation-text", text: "# Úvod\n\nCelý" },
      ]),
    ).toEqual({
      chapters: ["Úvod"],
      totalSteps: 2,
      chapter: "Úvod",
      text: "# Úvod\n\nCelý",
    });
  });

  it("ends with the writing", () => {
    expect(
      run([
        { kind: "generation-started", sectionIds: null },
        { kind: "generation-step", chapter: "Úvod", totalSteps: 1 },
        { kind: "generation-finished", ok: true },
      ]),
    ).toBeNull();
  });

  it("ignores text saved while nothing is being written", () => {
    expect(run([{ kind: "content-updated", content: "# Úvod" }])).toBeNull();
  });
});
