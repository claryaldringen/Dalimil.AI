import type { AiService, ChroniclePlan } from "@/domain/services/ai-service";
import type { ActivityItem } from "@/lib/activity";
import type { LoadPublicDataDeps } from "../public-data/load-public-data";
import {
  loadChroniclePublicData,
  loadWritingContext,
  outlineOf,
  type WritingContextDeps,
} from "./writing-context";
import { withUsageScope } from "@/lib/usage-scope";

/**
 * Plans this year's chronicle in one call to the writing model: extra
 * chapters for what was special about the year, and per chapter the
 * information that is missing. Dalimil then asks about it one question at a
 * time (docs/plans/2026-12-08-chronicle-workflow-design.md, step 4). The
 * public data is downloaded for the call.
 */
export async function planChronicle(
  deps: WritingContextDeps &
    LoadPublicDataDeps & { aiService: Pick<AiService, "planChronicle"> },
  input: {
    entryId: string;
    municipalityId: string;
    abortSignal?: AbortSignal;
    /** Shows the public sources as they are read. */
    report?: (item: ActivityItem) => void;
  },
): Promise<
  ChroniclePlan & { materialsNote: string | null; failedSources: string[] }
> {
  const publicData = await loadChroniclePublicData(deps, input);
  const ctx = await loadWritingContext(
    deps,
    input.entryId,
    input.municipalityId,
    publicData,
  );
  const plan = await withUsageScope({ purpose: "plan" }, () =>
    deps.aiService.planChronicle(
      ctx.modelId,
      { ...ctx.prefix, outline: outlineOf(ctx.entry.content ?? "") },
      input.abortSignal,
    ),
  );
  return {
    ...plan,
    materialsNote: ctx.materialsNote,
    failedSources: ctx.failedSources,
  };
}
