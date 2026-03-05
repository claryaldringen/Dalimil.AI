import { describe, it, expect } from "vitest";
import {
  createEntrySchema,
  updateEntrySchema,
  generateDraftSchema,
} from "./chronicle-entry";

describe("createEntrySchema", () => {
  it("validates correct input", () => {
    const result = createEntrySchema.safeParse({
      title: "Kronika 2024",
      year: 2024,
    });
    expect(result.success).toBe(true);
  });

  it("rejects empty title", () => {
    const result = createEntrySchema.safeParse({
      title: "",
      year: 2024,
    });
    expect(result.success).toBe(false);
  });

  it("rejects year before 1900", () => {
    const result = createEntrySchema.safeParse({
      title: "Kronika",
      year: 1800,
    });
    expect(result.success).toBe(false);
  });

  it("accepts optional fields", () => {
    const result = createEntrySchema.safeParse({
      title: "Kronika 2024",
      year: 2024,
      content: "Obsah kroniky",
      period: "1. pololetí",
    });
    expect(result.success).toBe(true);
  });
});

describe("updateEntrySchema", () => {
  it("allows partial updates", () => {
    expect(updateEntrySchema.safeParse({ title: "Nový název" }).success).toBe(
      true,
    );
    expect(updateEntrySchema.safeParse({ status: "review" }).success).toBe(
      true,
    );
    expect(updateEntrySchema.safeParse({}).success).toBe(true);
  });

  it("rejects invalid status", () => {
    const result = updateEntrySchema.safeParse({ status: "invalid" });
    expect(result.success).toBe(false);
  });
});

describe("generateDraftSchema", () => {
  it("validates correct input", () => {
    const result = generateDraftSchema.safeParse({
      year: 2024,
      knowledgeItemIds: ["id1", "id2"],
    });
    expect(result.success).toBe(true);
  });

  it("rejects empty knowledgeItemIds", () => {
    const result = generateDraftSchema.safeParse({
      year: 2024,
      knowledgeItemIds: [],
    });
    expect(result.success).toBe(false);
  });

  it("accepts optional instructions", () => {
    const result = generateDraftSchema.safeParse({
      year: 2024,
      knowledgeItemIds: ["id1"],
      instructions: "Zaměř se na kulturu",
    });
    expect(result.success).toBe(true);
  });
});
