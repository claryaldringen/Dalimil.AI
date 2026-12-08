import { describe, expect, it, vi } from "vitest";
import type { ChroniclePlan } from "@/domain/services/ai-service";
import { resolveWritingModelId } from "@/lib/ai-models";
import { planChronicle } from "../plan-chronicle";

function setup(plan: ChroniclePlan = { extraChapters: [], missing: [] }) {
  const entry = {
    id: "e1",
    municipalityId: "m1",
    content: "# Úvod\n\n# Různé",
    year: 2025,
    period: null,
  };
  const deps = {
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
          sourceType: "crawl",
          date: new Date(2025, 6, 1),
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
  });
});
