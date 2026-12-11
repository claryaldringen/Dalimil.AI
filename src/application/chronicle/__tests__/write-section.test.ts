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

function setup() {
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
          content: "# Úvod\n\nNový úvod.",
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
});
