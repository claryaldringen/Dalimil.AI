import { describe, it, expect, vi } from "vitest";
import type { ToolContext } from "../index";
import { createExtractFromUrlTool } from "../extract-from-url-tool";

describe("extractFromUrl", () => {
  it("saves a page the user gave as a link, not as the municipality's website", async () => {
    const createMany = vi.fn(async (items: unknown[]) => items);
    const ctx = {
      municipalityId: "m1",
      userId: "u1",
      crawlerService: {
        fetchPage: vi.fn(async () => ({ html: "<p>x</p>", title: "Pouť" })),
        computeHash: () => "h",
      },
      contentExtractorService: {
        extractItems: () => [
          {
            title: "Pouť ke sv. Anně",
            description: "Konala se 26. července.",
            type: "kultura",
            sourceUrl: "https://farnost.cz/pout",
            date: new Date("2024-07-26"),
          },
        ],
      },
      knowledgeItemRepository: { createMany },
    } as unknown as ToolContext;

    const tool = createExtractFromUrlTool(ctx);
    await tool.execute!(
      { url: "https://farnost.cz/pout" },
      { toolCallId: "t1", messages: [] },
    );
    expect(createMany).toHaveBeenCalledWith([
      expect.objectContaining({
        sourceType: "external",
        sourceUrl: "https://farnost.cz/pout",
        metadata: { extractedFrom: "https://farnost.cz/pout" },
      }),
    ]);
  });
});
