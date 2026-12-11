import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChroniclePlan } from "@/domain/services/ai-service";
import { resolveWritingModelId } from "@/lib/ai-models";
import { fetchByTitle } from "@/infrastructure/wikipedia/wikipedia-client";
import { clearPublicDataCache } from "../../public-data/load-public-data";
import { PUBLIC_SOURCE_LABELS } from "../../public-data/types";
import { fakePublicDataDeps } from "../../public-data/__tests__/fake-public-data";
import { planChronicle } from "../plan-chronicle";

vi.mock("@/infrastructure/wikipedia/wikipedia-client", () => ({
  fetchByTitle: vi.fn(async () => null),
}));

beforeEach(() => {
  clearPublicDataCache();
  vi.mocked(fetchByTitle).mockReset().mockResolvedValue(null);
});

function setup(plan: ChroniclePlan = { extraChapters: [], missing: [] }) {
  const entry = {
    id: "e1",
    municipalityId: "m1",
    content: "# Úvod\n\n# Různé",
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
        aiModelId: "anthropic:claude-sonnet-x",
        chronicleStyleText: null,
        context: null,
      })),
    },
    knowledgeItemRepository: {
      findByMunicipality: vi.fn(async () => [
        {
          id: "a1",
          title: "Pouť",
          content: "Pouť na návsi.",
          type: "event",
          category: "kultura",
          sourceType: "upload",
          date: new Date(2025, 6, 1),
        },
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
    aiService: { planChronicle: vi.fn(async () => plan) },
  };
  return deps;
}

describe("planChronicle", () => {
  it("asks the writing model with all materials and the current outline", async () => {
    const deps = setup();
    await planChronicle(deps as never, { entryId: "e1", municipalityId: "m1" });
    const [modelId, call] = deps.aiService.planChronicle.mock
      .calls[0] as unknown as [
      string,
      { outline: string[]; materials: string },
    ];
    expect(modelId).toBe(resolveWritingModelId("anthropic:claude-sonnet-x"));
    expect(call.outline).toEqual(["# Úvod", "# Různé"]);
    expect(call.materials).toContain("[a1]");
  });

  it("asks with the website and the public data too", async () => {
    const deps = setup();
    await planChronicle(deps as never, { entryId: "e1", municipalityId: "m1" });
    const [, call] = deps.aiService.planChronicle.mock.calls[0] as unknown as [
      string,
      { materials: string; website: string; publicData: string },
    ];
    expect(call.materials).not.toContain("[w1]");
    expect(call.website).toContain("[w1]");
    expect(call.publicData).toContain(
      `## ${PUBLIC_SOURCE_LABELS.wikipedia}: pro rok 2025 nic`,
    );
  });

  it("names the public sources it could not download", async () => {
    const deps = setup();
    deps.chmuService.fetchDailyWeather.mockRejectedValue(new Error("ČHMÚ"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const plan = await planChronicle(deps as never, {
      entryId: "e1",
      municipalityId: "m1",
    });
    warn.mockRestore();
    expect(plan.failedSources).toEqual([PUBLIC_SOURCE_LABELS.weather]);
  });

  it("returns the model's plan with the materials note", async () => {
    const deps = setup({
      extraChapters: [{ name: "Povodeň", reason: "Září", after: "Úvod" }],
      missing: [],
    });
    const plan = await planChronicle(deps as never, {
      entryId: "e1",
      municipalityId: "m1",
    });
    expect(plan.extraChapters[0].name).toBe("Povodeň");
    expect(plan.materialsNote).toBeNull();
    expect(plan.failedSources).toEqual([]);
  });
});
