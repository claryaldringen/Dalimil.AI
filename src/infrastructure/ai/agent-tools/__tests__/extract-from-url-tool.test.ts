import { describe, it, expect, vi } from "vitest";
import type { ToolContext } from "../index";
import { createExtractFromUrlTool } from "../extract-from-url-tool";

const PAGE = `<html><head><title>Pouť</title></head><body><main><p>${"Pouť ke sv. Anně se konala 26. července 2024 na návsi. ".repeat(5)}</p></main></body></html>`;

describe("extractFromUrl", () => {
  it("saves what the page says as materials from the link and returns it", async () => {
    const createMany = vi.fn(async (items: unknown[]) => items);
    const ctx = {
      municipalityId: "m1",
      userId: "u1",
      crawlerService: {
        fetchPage: vi.fn(async () => ({ html: PAGE, httpStatus: 200 })),
        fetchFile: vi.fn(async () => null),
        computeHash: () => "h",
      },
      documentExtractorService: {},
      documentProcessorService: {
        processDocument: vi.fn(async () => ({
          documentType: "článek",
          items: [
            {
              title: "Pouť ke sv. Anně",
              content: "Konala se 26. července.",
              date: new Date(2024, 6, 26),
              metadata: {},
            },
          ],
        })),
      },
      knowledgeItemRepository: {
        findByMunicipality: vi.fn(async () => []),
        deleteMany: vi.fn(),
        createMany,
      },
    } as unknown as ToolContext;

    const tool = createExtractFromUrlTool(ctx);
    const result = await tool.execute!(
      { url: "https://farnost.cz/pout" },
      { toolCallId: "t1", messages: [] },
    );
    expect(createMany).toHaveBeenCalledWith([
      expect.objectContaining({
        sourceType: "external",
        sourceUrl: "https://farnost.cz/pout",
      }),
    ]);
    expect(result).toEqual({
      success: true,
      title: "Pouť",
      itemsCreated: 1,
      items: [
        {
          title: "Pouť ke sv. Anně",
          date: "2024-07-26",
          content: "Konala se 26. července.",
        },
      ],
    });
  });
});
