import { describe, it, expect } from "vitest";
import {
  parseEventsJson,
  formatMonthListMarkdown,
  formatElectionsMarkdown,
  buildYearEventsPrompt,
  parseYearEventsResponse,
  buildSectionDraftPrompt,
} from "../chronicle-draft";
import type { ElectionsData } from "../chronicle-draft";

// ---------------------------------------------------------------------------
// parseEventsJson
// ---------------------------------------------------------------------------

describe("parseEventsJson", () => {
  it("parses valid JSON array of events", () => {
    const input = JSON.stringify([
      { date: "2024-03-15", text: "Světový den spotřebitelů." },
      { date: "2024-03-28", text: "Velikonoční svátky." },
    ]);
    const result = parseEventsJson(input);
    expect(result).toEqual([
      { date: "2024-03-15", text: "Světový den spotřebitelů." },
      { date: "2024-03-28", text: "Velikonoční svátky." },
    ]);
  });

  it("strips markdown code blocks", () => {
    const input = '```json\n[{"date":"2024-01-01","text":"Nový rok."}]\n```';
    const result = parseEventsJson(input);
    expect(result).toEqual([{ date: "2024-01-01", text: "Nový rok." }]);
  });

  it("filters out invalid entries", () => {
    const input = JSON.stringify([
      { date: "2024-01-01", text: "Valid." },
      { date: 123, text: "Invalid date type." },
      { text: "Missing date." },
      { date: "2024-02-01" },
      "not an object",
      null,
    ]);
    const result = parseEventsJson(input);
    expect(result).toEqual([{ date: "2024-01-01", text: "Valid." }]);
  });

  it("returns empty array for non-array JSON", () => {
    expect(parseEventsJson('{"date":"2024-01-01"}')).toEqual([]);
  });

  it("returns empty array for invalid JSON", () => {
    expect(parseEventsJson("this is not json")).toEqual([]);
  });

  it("handles empty array", () => {
    expect(parseEventsJson("[]")).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// formatMonthListMarkdown
// ---------------------------------------------------------------------------

describe("formatMonthListMarkdown", () => {
  it("formats months in correct order with heading", () => {
    const result = formatMonthListMarkdown("Světové události", [
      {
        monthIndex: 2, // March
        events: [{ date: "2024-03-15", text: "Událost v březnu." }],
      },
      {
        monthIndex: 0, // January
        events: [{ date: "2024-01-10", text: "Událost v lednu." }],
      },
    ]);

    expect(result).toContain("## Světové události");
    // January should come before March (sorted by monthIndex)
    const januaryPos = result.indexOf("### Leden");
    const marchPos = result.indexOf("### Březen");
    expect(januaryPos).toBeLessThan(marchPos);
    expect(result).toContain("**10. ledna** Událost v lednu.");
    expect(result).toContain("**15. března** Událost v březnu.");
  });

  it("skips months with no events", () => {
    const result = formatMonthListMarkdown("Test", [
      { monthIndex: 0, events: [] },
      {
        monthIndex: 5,
        events: [{ date: "2024-06-01", text: "Červnová událost." }],
      },
    ]);

    expect(result).not.toContain("### Leden");
    expect(result).toContain("### Červen");
  });

  it("handles multiple events in one month", () => {
    const result = formatMonthListMarkdown("Test", [
      {
        monthIndex: 0,
        events: [
          { date: "2024-01-05", text: "První událost." },
          { date: "2024-01-20", text: "Druhá událost." },
        ],
      },
    ]);

    expect(result).toContain("**5. ledna** První událost.");
    expect(result).toContain("**20. ledna** Druhá událost.");
  });

  it("returns only heading when all months are empty", () => {
    const result = formatMonthListMarkdown("Prázdné", [
      { monthIndex: 0, events: [] },
      { monthIndex: 1, events: [] },
    ]);

    expect(result).toBe("## Prázdné\n");
  });
});

// ---------------------------------------------------------------------------
// formatElectionsMarkdown
// ---------------------------------------------------------------------------

describe("formatElectionsMarkdown", () => {
  it("formats full election data with results table", () => {
    const data: ElectionsData = {
      general: "V roce 2024 se konaly volby do Evropského parlamentu.",
      elections: [
        {
          title: "Volby do Evropského parlamentu 2024",
          participation:
            "Volební účast byla 1234 osob tj. 45.6% oprávněných voličů.",
          results: [
            { name: "SPOLU", votes: 500, percentage: 40.52 },
            { name: "ANO", votes: 350, percentage: 28.37 },
          ],
        },
      ],
    };

    const result = formatElectionsMarkdown("Volby", data);

    expect(result).toContain("## Volby");
    expect(result).toContain(
      "V roce 2024 se konaly volby do Evropského parlamentu.",
    );
    expect(result).toContain("### Volby do Evropského parlamentu 2024");
    expect(result).toContain("45.6% oprávněných voličů");
    expect(result).toContain("| Strana | Hlasy | % |");
    expect(result).toContain("| SPOLU |");
    expect(result).toContain("40.52%");
    expect(result).toContain("28.37%");
  });

  it("handles election without results", () => {
    const data: ElectionsData = {
      general: "Volby se konaly.",
      elections: [
        {
          title: "Senátní volby",
          participation: null,
          results: null,
        },
      ],
    };

    const result = formatElectionsMarkdown("Volby", data);

    expect(result).toContain("### Senátní volby");
    expect(result).not.toContain("| Strana");
  });

  it("handles empty general text", () => {
    const data: ElectionsData = {
      general: "",
      elections: [],
    };

    const result = formatElectionsMarkdown("Volby", data);

    expect(result).toBe("## Volby\n");
  });

  it("formats multiple elections", () => {
    const data: ElectionsData = {
      general: "Supervolební rok.",
      elections: [
        {
          title: "Krajské volby",
          participation: "Účast 50%.",
          results: [{ name: "ANO", votes: 1000, percentage: 35.0 }],
        },
        {
          title: "Senátní volby",
          participation: "Účast 30%.",
          results: null,
        },
      ],
    };

    const result = formatElectionsMarkdown("Volby", data);

    const krajPos = result.indexOf("### Krajské volby");
    const senatPos = result.indexOf("### Senátní volby");
    expect(krajPos).toBeLessThan(senatPos);
    expect(result).toContain("35.00%");
  });

  it("uses custom heading", () => {
    const data: ElectionsData = {
      general: "Text.",
      elections: [],
    };

    const result = formatElectionsMarkdown("Volby v obci", data);
    expect(result).toContain("## Volby v obci");
  });
});

// ---------------------------------------------------------------------------
// buildYearEventsPrompt
// ---------------------------------------------------------------------------

describe("buildYearEventsPrompt", () => {
  it("includes all months in the prompt", () => {
    const prompt = buildYearEventsPrompt(2024, "Světové události", [
      {
        monthIndex: 0,
        monthName: "leden",
        items: [{ title: "Event A", date: "2024-01-15" }],
      },
      {
        monthIndex: 5,
        monthName: "červen",
        items: [{ title: "Event B", date: "2024-06-10" }],
      },
    ]);
    expect(prompt).toContain("### leden");
    expect(prompt).toContain("### červen");
    expect(prompt).toContain("Event A");
    expect(prompt).toContain("Event B");
    expect(prompt).toContain("2024");
  });

  it("includes day number when date is available", () => {
    const prompt = buildYearEventsPrompt(2024, "Test", [
      {
        monthIndex: 2,
        monthName: "březen",
        items: [{ title: "March event", date: "2024-03-25" }],
      },
    ]);
    expect(prompt).toContain("25.");
  });

  it("handles items without dates", () => {
    const prompt = buildYearEventsPrompt(2024, "Test", [
      {
        monthIndex: 0,
        monthName: "leden",
        items: [{ title: "No date event", date: null }],
      },
    ]);
    expect(prompt).toContain("No date event");
    expect(prompt).not.toContain("undefined");
  });
});

// ---------------------------------------------------------------------------
// parseYearEventsResponse
// ---------------------------------------------------------------------------

describe("parseYearEventsResponse", () => {
  it("parses valid JSON array grouped by month", () => {
    const input = JSON.stringify([
      {
        month: 0,
        events: [{ date: "2024-01-15", text: "January event." }],
      },
      {
        month: 5,
        events: [{ date: "2024-06-10", text: "June event." }],
      },
    ]);
    const result = parseYearEventsResponse(input);
    expect(result).toHaveLength(2);
    expect(result[0].month).toBe(0);
    expect(result[0].events).toHaveLength(1);
    expect(result[1].month).toBe(5);
  });

  it("strips markdown code block wrapper", () => {
    const input =
      "```json\n" + JSON.stringify([{ month: 0, events: [] }]) + "\n```";
    const result = parseYearEventsResponse(input);
    expect(result).toHaveLength(1);
  });

  it("returns empty array for malformed JSON", () => {
    expect(parseYearEventsResponse("not json")).toEqual([]);
  });

  it("returns empty array for non-array JSON", () => {
    expect(parseYearEventsResponse('{"month": 0}')).toEqual([]);
  });

  it("filters out entries with missing month", () => {
    const input = JSON.stringify([
      { events: [{ date: "2024-01-01", text: "Test" }] },
      { month: 3, events: [{ date: "2024-04-01", text: "April" }] },
    ]);
    const result = parseYearEventsResponse(input);
    expect(result).toHaveLength(1);
    expect(result[0].month).toBe(3);
  });

  it("filters out invalid events within a month", () => {
    const input = JSON.stringify([
      {
        month: 0,
        events: [
          { date: "2024-01-15", text: "Valid" },
          { date: 123, text: "Invalid date type" },
          { date: "2024-01-20" },
        ],
      },
    ]);
    const result = parseYearEventsResponse(input);
    expect(result[0].events).toHaveLength(1);
    expect(result[0].events[0].text).toBe("Valid");
  });
});

// ---------------------------------------------------------------------------
// buildSectionDraftPrompt — organizeByMonths
// ---------------------------------------------------------------------------

describe("buildSectionDraftPrompt organizeByMonths", () => {
  const baseInput = {
    municipalityName: "Testovice",
    year: 2024,
    period: null,
    sectionName: "Počasí",
    sectionDescription: "Přehled počasí",
    items: [
      {
        title: "Teplo",
        content: "Bylo teplo",
        type: "weather",
        date: null,
        category: null,
      },
    ],
  };

  it("includes month organization instruction when organizeByMonths is true", () => {
    const prompt = buildSectionDraftPrompt({
      ...baseInput,
      organizeByMonths: true,
    });
    expect(prompt).toContain("chronologicky po měsících");
  });

  it("does not include month instruction when organizeByMonths is false/undefined", () => {
    const prompt = buildSectionDraftPrompt({ ...baseInput });
    expect(prompt).not.toContain("chronologicky po měsících");

    const prompt2 = buildSectionDraftPrompt({
      ...baseInput,
      organizeByMonths: false,
    });
    expect(prompt2).not.toContain("chronologicky po měsících");
  });
});
