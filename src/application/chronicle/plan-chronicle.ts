import type { AiService, ChroniclePlan } from "@/domain/services/ai-service";
import {
  loadWritingContext,
  outlineOf,
  type WritingContextDeps,
} from "./writing-context";

/**
 * Plans this year's chronicle in one call to the writing model: extra
 * chapters for what was special about the year, and per chapter the
 * information that is missing. Dalimil then asks about it one question at a
 * time (docs/plans/2026-12-08-chronicle-workflow-design.md, step 4).
 */
export async function planChronicle(
  deps: WritingContextDeps & { aiService: Pick<AiService, "planChronicle"> },
  input: { entryId: string; municipalityId: string; abortSignal?: AbortSignal },
): Promise<ChroniclePlan & { materialsNote: string | null }> {
  const ctx = await loadWritingContext(
    deps,
    input.entryId,
    input.municipalityId,
  );
  const plan = await deps.aiService.planChronicle(
    ctx.modelId,
    { ...ctx.prefix, outline: outlineOf(ctx.entry.content ?? "") },
    input.abortSignal,
  );
  return { ...plan, materialsNote: ctx.materialsNote };
}
