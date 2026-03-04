import { describe, it, expect } from "vitest";
import { createKnowledgeItemSchema } from "./knowledge-item";

describe("createKnowledgeItemSchema", () => {
  it("should validate a minimal event item", () => {
    const result = createKnowledgeItemSchema.safeParse({
      title: "Slavnosti vína",
      type: "event",
    });
    expect(result.success).toBe(true);
  });

  it("should reject empty title", () => {
    const result = createKnowledgeItemSchema.safeParse({
      title: "",
      type: "event",
    });
    expect(result.success).toBe(false);
  });

  it("should reject invalid type", () => {
    const result = createKnowledgeItemSchema.safeParse({
      title: "Test",
      type: "invalid_type",
    });
    expect(result.success).toBe(false);
  });

  it("should accept full item with all fields", () => {
    const result = createKnowledgeItemSchema.safeParse({
      title: "Rekonstrukce chodníku",
      content: "Oprava chodníku v ulici Hlavní",
      type: "event",
      category: "stavby",
      date: "2025-06-15",
      dateEnd: "2025-08-30",
    });
    expect(result.success).toBe(true);
  });
});
