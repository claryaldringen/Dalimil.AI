import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  ChapterReview,
  ReviewChapterInput,
  WriteChapterInput,
} from "@/domain/services/ai-service";
import { fetchByTitle } from "@/infrastructure/wikipedia/wikipedia-client";
import { clearPublicDataCache } from "../../public-data/load-public-data";
import { PUBLIC_SOURCE_LABELS } from "../../public-data/types";
import { fakePublicDataDeps } from "../../public-data/__tests__/fake-public-data";
import { draftSection } from "../write-section";

vi.mock("@/infrastructure/wikipedia/wikipedia-client", () => ({
  fetchByTitle: vi.fn(async () => null),
}));

beforeEach(() => {
  clearPublicDataCache();
  vi.mocked(fetchByTitle).mockReset().mockResolvedValue(null);
});

function setup(written = "# Úvod\n\nNový úvod.") {
  const entry = {
    id: "e1",
    municipalityId: "m1",
    content: "# Úvod\n\nStarý úvod.",
    year: 2025,
    period: null,
  };
  const deps = {
    ...fakePublicDataDeps(),
    chronicleEntryRepository: {
      findById: vi.fn(async () => ({ ...entry })),
      update: vi.fn(),
    },
    municipalityRepository: {
      findById: vi.fn(async () => ({
        id: "m1",
        name: "Testov",
        aiModelId: null,
        chronicleStyleText: null,
        context: null,
      })),
    },
    knowledgeItemRepository: {
      findByMunicipality: vi.fn(async () => [
        {
          id: "w1",
          title: "Hasičské cvičení",
          content: "Cvičení na hřišti.",
          type: "event",
          category: "kultura",
          sourceType: "crawl",
          date: new Date(2025, 4, 1),
        },
      ]),
    },
    aiService: {
      streamChapter: vi.fn((_modelId: string, _input: WriteChapterInput) => ({
        textStream: (async function* () {})(),
        finalResult: Promise.resolve({
          content: written,
          tokensUsed: 0,
          model: "m",
          durationMs: 0,
        }),
      })),
      reviewChapter: vi.fn(
        async (
          _modelId: string,
          _input: ReviewChapterInput,
        ): Promise<ChapterReview> => ({ fixes: [], questions: [] }),
      ),
    },
  };
  return deps;
}

const input = {
  entryId: "e1",
  municipalityId: "m1",
  heading: "Úvod",
  instructions: "Zkrať",
};

describe("draftSection", () => {
  it("gives the writer and the reviewer the website and the public data", async () => {
    const deps = setup();
    await draftSection(deps as never, input);
    const [, written] = deps.aiService.streamChapter.mock.calls[0];
    const [, reviewed] = deps.aiService.reviewChapter.mock.calls[0];
    expect(written.website).toContain("[w1]");
    expect(written.publicData).toContain(
      `## ${PUBLIC_SOURCE_LABELS.wikipedia}: pro rok 2025 nic`,
    );
    expect(reviewed.website).toBe(written.website);
    expect(reviewed.publicData).toBe(written.publicData);
  });

  it("names the public sources it could not download", async () => {
    const deps = setup();
    vi.mocked(fetchByTitle).mockRejectedValue(new Error("Wikipedie mlčí"));
    const drafted = await draftSection(deps as never, input);
    expect(drafted.text).toBe("# Úvod\n\nNový úvod.");
    expect(drafted.failedSources).toEqual([PUBLIC_SOURCE_LABELS.wikipedia]);
  });

  it("reports no failed source when every source answers", async () => {
    const drafted = await draftSection(setup() as never, input);
    expect(drafted.failedSources).toEqual([]);
  });

  it("takes a text without its heading as the section", async () => {
    const drafted = await draftSection(setup("Nový úvod.") as never, input);
    expect(drafted.text).toBe("# Úvod\n\nNový úvod.");
  });

  it("keeps the section's own subsections", async () => {
    const written = "# Úvod\n\nNový úvod.\n\n## Poloha obce\n\nNa kopci.";
    const drafted = await draftSection(setup(written) as never, input);
    expect(drafted.text).toBe(written);
  });

  it("refuses a text that starts with another section, saving nothing", async () => {
    // The writer wrote the whole chronicle instead of the section.
    const deps = setup(
      "# Kronika obce Testov\n\n# Úvod\n\nNový úvod.\n\n# Hospodaření\n\nRozpočet.",
    );
    await expect(draftSection(deps as never, input)).rejects.toThrow(
      /Kronika obce Testov/,
    );
    expect(deps.aiService.reviewChapter).not.toHaveBeenCalled();
    expect(deps.chronicleEntryRepository.update).not.toHaveBeenCalled();
  });

  it("refuses a text that goes on into the next section", async () => {
    const deps = setup("# Úvod\n\nNový úvod.\n\n# Hospodaření\n\nRozpočet.");
    await expect(draftSection(deps as never, input)).rejects.toThrow(
      /Hospodaření/,
    );
    expect(deps.aiService.reviewChapter).not.toHaveBeenCalled();
  });

  it("refuses a heading-less text that goes on into another section", async () => {
    const deps = setup("Nový úvod.\n\n# Hospodaření\n\nRozpočet.");
    await expect(draftSection(deps as never, input)).rejects.toThrow(
      /Hospodaření/,
    );
  });
});
