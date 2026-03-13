import { streamText, convertToModelMessages } from "ai";
import type { UIMessage } from "ai";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { registry } from "@/infrastructure/ai/provider-registry";
import { buildDataAgentSystemPrompt } from "@/infrastructure/ai/prompts/data-agent-system";
import { resolveSections } from "@/infrastructure/ai/prompts/chronicle-draft";
import { DEFAULT_AI_MODEL_ID } from "@/lib/constants";

/**
 * Chat endpoint for Phase 2 (interactive data collection).
 * Phase 1 (auto-fetch) is handled by /api/chronicle/prepare/auto-fetch.
 *
 * This endpoint does NOT use AI tool calling — the model only converses.
 * User-provided data is saved as knowledge items by the onFinish callback.
 */
export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.municipalityId) {
    return new Response("Unauthorized", { status: 401 });
  }

  const container = getContainer();
  const municipalityId = session.user.municipalityId;

  const municipality =
    await container.municipalityRepository.findById(municipalityId);
  if (!municipality) {
    return new Response("Municipality not found", { status: 404 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return new Response("Invalid request body", { status: 400 });
  }
  const {
    messages: uiMessages,
    preparationId: prepId,
    year,
    coverageContext,
  }: {
    messages: UIMessage[];
    preparationId: string;
    year: number;
    coverageContext?: string;
  } = body;

  if (!prepId) {
    return new Response("preparationId is required", { status: 400 });
  }

  const modelId = municipality.aiModelId ?? DEFAULT_AI_MODEL_ID;

  const sections = resolveSections(
    municipality.chronicleStyleText ?? undefined,
  );
  let systemPrompt = buildDataAgentSystemPrompt({
    municipalityName: municipality.name,
    year,
    sections: sections.map((s) => ({
      id: s.id,
      name: s.name,
      description: s.description,
    })),
    styleProfile: municipality.chronicleStyleText ?? undefined,
  });

  // Append coverage context from auto-fetch phase
  if (coverageContext) {
    systemPrompt += `\n\n## Auto-fetch results (Phase 1 already completed)\n\n${coverageContext}`;
  }

  const modelMessages = await convertToModelMessages(uiMessages);

  const result = streamText({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    model: registry.languageModel(modelId as any),
    system: systemPrompt,
    messages: modelMessages,
    maxRetries: 2,
    onFinish: async ({ response }) => {
      // Save chat history
      await container.chroniclePreparationRepository.update(prepId, {
        chatHistory: [...uiMessages, ...response.messages],
      });
    },
  });

  return result.toUIMessageStreamResponse({
    headers: { "X-Preparation-Id": prepId },
  });
}
