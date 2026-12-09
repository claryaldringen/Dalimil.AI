import { describe, it, expect } from "vitest";
import {
  KNOWLEDGE_ITEM_TYPES,
  KNOWLEDGE_SOURCE_TYPES,
  KNOWLEDGE_ITEM_TYPE_LABELS,
} from "./knowledge-item-type";

describe("KnowledgeItemType", () => {
  it("should have 6 item types", () => {
    expect(KNOWLEDGE_ITEM_TYPES).toHaveLength(6);
  });

  it("should have 7 source types", () => {
    expect(KNOWLEDGE_SOURCE_TYPES).toHaveLength(7);
    expect(KNOWLEDGE_SOURCE_TYPES).toContain("web");
  });

  it("should have Czech labels for all item types", () => {
    for (const type of KNOWLEDGE_ITEM_TYPES) {
      expect(KNOWLEDGE_ITEM_TYPE_LABELS[type]).toBeDefined();
      expect(typeof KNOWLEDGE_ITEM_TYPE_LABELS[type]).toBe("string");
    }
  });
});
