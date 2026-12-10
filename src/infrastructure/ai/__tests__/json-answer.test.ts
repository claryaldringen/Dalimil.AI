import { describe, expect, it } from "vitest";
import { z } from "zod";
import { parseJsonAnswer } from "../json-answer";

const schema = z.object({
  items: z.array(z.string()).transform((items) => items.slice(0, 2)),
});

describe("parseJsonAnswer", () => {
  it("parses a JSON object and returns the schema's output", () => {
    expect(parseJsonAnswer('{"items": ["a", "b", "c"]}', schema)).toEqual({
      items: ["a", "b"],
    });
  });

  it("strips a surrounding json fence", () => {
    expect(parseJsonAnswer('```json\n{"items": ["a"]}\n```', schema)).toEqual({
      items: ["a"],
    });
    expect(parseJsonAnswer('```\n{"items": []}\n```\n', schema)).toEqual({
      items: [],
    });
  });

  it("takes the outermost object out of the text around it", () => {
    expect(
      parseJsonAnswer(
        'Tady je kontrola:\n{"items": ["{a}"], "x": {"y": 1}}\nHotovo.',
        schema,
      ),
    ).toEqual({ items: ["{a}"] });
  });

  it("throws when the text has no JSON object", () => {
    expect(() => parseJsonAnswer("Nic jsem nenašel.", schema)).toThrow();
    expect(() => parseJsonAnswer("", schema)).toThrow();
  });

  it("throws when the JSON is broken", () => {
    expect(() => parseJsonAnswer('{"items": ["a",', schema)).toThrow();
    expect(() => parseJsonAnswer('{"items": ["a"}', schema)).toThrow();
  });

  it("throws when the object does not match the schema", () => {
    expect(() => parseJsonAnswer('{"items": "a"}', schema)).toThrow();
  });
});
