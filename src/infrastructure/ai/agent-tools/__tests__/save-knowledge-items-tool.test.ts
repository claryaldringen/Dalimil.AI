import { describe, expect, it, vi } from "vitest";
import type { ToolExecutionOptions } from "ai";
import { createSaveKnowledgeItemsTool } from "../save-knowledge-items-tool";
import type { ToolContext } from "../index";

function setup() {
  const createMany = vi.fn(async (items: object[]) =>
    items.map((item, n) => ({ ...item, id: `k${n + 1}` })),
  );
  const ctx = {
    municipalityId: "m1",
    year: 2024,
    userId: "u1",
    knowledgeItemRepository: { createMany },
  } as unknown as ToolContext;
  return { tool: createSaveKnowledgeItemsTool(ctx), createMany };
}

const options = { toolCallId: "t1", messages: [] } as ToolExecutionOptions;

describe("saveFacts", () => {
  it("saves a fact found on the internet with its page", async () => {
    const { tool, createMany } = setup();
    await tool.execute!(
      {
        items: [
          {
            title: "Česko vyhrálo MS v hokeji",
            content: "Finále se hrálo 26. května v Praze.",
            type: "event",
            category: "sport",
            date: "2024-05-26",
            sourceUrl: "https://cs.wikipedia.org/wiki/2024",
          },
        ],
      },
      options,
    );
    expect(createMany.mock.calls[0][0][0]).toMatchObject({
      sourceType: "web",
      sourceUrl: "https://cs.wikipedia.org/wiki/2024",
      tags: ["web"],
    });
  });

  it("marks saved facts with the chronicle year", async () => {
    const { tool, createMany } = setup();
    await tool.execute!(
      {
        items: [
          {
            title: "Kronikářem je Jan Novák",
            content: "Kroniku vede od roku 2019.",
            type: "fact",
            category: "ostatni",
          },
        ],
      },
      options,
    );
    expect(createMany.mock.calls[0][0][0]).toMatchObject({
      date: null,
      metadata: { year: 2024 },
    });
  });

  it("returns the ids of the saved facts, to remove one that proves wrong", async () => {
    const { tool } = setup();
    const result = await tool.execute!(
      {
        items: [
          { title: "A", content: "a", type: "fact", category: "ostatni" },
          { title: "B", content: "b", type: "fact", category: "ostatni" },
        ],
      },
      options,
    );
    expect(result).toEqual({ success: true, created: 2, ids: ["k1", "k2"] });
  });

  it("saves what the user said as theirs", async () => {
    const { tool, createMany } = setup();
    await tool.execute!(
      {
        items: [
          {
            title: "Pouť",
            content: "Pouť ke sv. Anně byla 26. července.",
            type: "event",
            category: "kultura",
          },
        ],
      },
      options,
    );
    expect(createMany.mock.calls[0][0][0]).toMatchObject({
      sourceType: "manual",
      sourceUrl: null,
      tags: ["manual"],
    });
  });
});
