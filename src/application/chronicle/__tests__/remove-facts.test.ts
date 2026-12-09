import { describe, it, expect, vi } from "vitest";
import type { KnowledgeItem } from "@/domain/entities";
import { removeFacts } from "../remove-facts";

const fact = (over: Partial<KnowledgeItem>): KnowledgeItem =>
  ({
    id: "k1",
    municipalityId: "m1",
    title: "Fakt",
    sourceType: "web",
    ...over,
  }) as KnowledgeItem;

function deps(items: KnowledgeItem[]) {
  return {
    knowledgeItemRepository: {
      findById: vi.fn(
        async (id: string) => items.find((i) => i.id === id) ?? null,
      ),
      deleteMany: vi.fn(async () => {}),
    },
  };
}

describe("removeFacts", () => {
  it("removes a fact Dalimil found on the internet right away", async () => {
    const d = deps([fact({ id: "k1", title: "Srážka u Bohumína" })]);
    const result = await removeFacts(d, {
      municipalityId: "m1",
      ids: ["k1"],
      userAsked: false,
    });
    expect(d.knowledgeItemRepository.deleteMany).toHaveBeenCalledWith("m1", [
      "k1",
    ]);
    expect(result).toEqual({
      ok: true,
      removed: ["Srážka u Bohumína"],
      refused: [],
    });
  });

  it("leaves the user's fact until the user asks", async () => {
    const d = deps([
      fact({ id: "k1", sourceType: "manual", title: "Pouť" }),
      fact({ id: "k2", sourceType: "question", title: "Starosta" }),
    ]);
    const result = await removeFacts(d, {
      municipalityId: "m1",
      ids: ["k1", "k2"],
      userAsked: false,
    });
    expect(d.knowledgeItemRepository.deleteMany).not.toHaveBeenCalled();
    expect(result.removed).toEqual([]);
    expect(result.refused).toEqual([
      { id: "k1", error: expect.stringContaining("user") },
      { id: "k2", error: expect.stringContaining("user") },
    ]);
  });

  it("removes the user's fact when they asked", async () => {
    const d = deps([fact({ id: "k1", sourceType: "manual", title: "Pouť" })]);
    const result = await removeFacts(d, {
      municipalityId: "m1",
      ids: ["k1"],
      userAsked: true,
    });
    expect(result.removed).toEqual(["Pouť"]);
  });

  it("never removes materials from files, the website or public data", async () => {
    const d = deps([
      fact({ id: "k1", sourceType: "upload" }),
      fact({ id: "k2", sourceType: "crawl" }),
      fact({ id: "k3", sourceType: "api" }),
    ]);
    const result = await removeFacts(d, {
      municipalityId: "m1",
      ids: ["k1", "k2", "k3"],
      userAsked: true,
    });
    expect(d.knowledgeItemRepository.deleteMany).not.toHaveBeenCalled();
    expect(result.refused.map((r) => r.id)).toEqual(["k1", "k2", "k3"]);
  });

  it("does not touch another municipality's facts", async () => {
    const d = deps([fact({ id: "k1", municipalityId: "m2" })]);
    const result = await removeFacts(d, {
      municipalityId: "m1",
      ids: ["k1", "missing"],
      userAsked: true,
    });
    expect(d.knowledgeItemRepository.deleteMany).not.toHaveBeenCalled();
    expect(result.refused).toEqual([
      { id: "k1", error: "Not found." },
      { id: "missing", error: "Not found." },
    ]);
  });
});
