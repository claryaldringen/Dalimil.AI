import { streamText, stepCountIs } from "ai";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { registry } from "@/infrastructure/ai/provider-registry";
import { buildDataAgentSystemPrompt } from "@/infrastructure/ai/prompts/data-agent-system";
import { resolveSections } from "@/infrastructure/ai/prompts/chronicle-draft";
import { DEFAULT_AI_MODEL_ID } from "@/lib/constants";
import {
  createFetchWikipediaEventsTool,
  createFetchWeatherTool,
  createFetchElectionResultsTool,
  createAnalyzeCrawledDataTool,
  createExtractFromUrlTool,
  createSaveKnowledgeItemsTool,
  createGetSectionCoverageTool,
  type ToolContext,
} from "@/infrastructure/ai/agent-tools";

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

  const body = await request.json();
  const { messages, preparationId: existingPrepId, year } = body;
  const modelId = municipality.aiModelId ?? DEFAULT_AI_MODEL_ID;

  // Find or create preparation record
  let prepId: string = existingPrepId;
  if (!prepId) {
    const prep = await container.chroniclePreparationRepository.create({
      municipalityId,
      year,
      userId: session.user.id,
      sectionCoverage: null,
      chatHistory: null,
      status: "in_progress",
    });
    prepId = prep.id;
  }

  const sections = resolveSections(
    municipality.chronicleStyleText ?? undefined,
  );
  const systemPrompt = buildDataAgentSystemPrompt({
    municipalityName: municipality.name,
    year,
    sections: sections.map((s) => ({
      id: s.id,
      name: s.name,
      description: s.description,
    })),
    styleProfile: municipality.chronicleStyleText ?? undefined,
  });

  const toolContext: ToolContext = {
    municipalityId,
    year,
    userId: session.user.id,
    preparationId: prepId,
    knowledgeItemRepository: container.knowledgeItemRepository,
    municipalityRepository: container.municipalityRepository,
    municipalitySourceRepository: container.municipalitySourceRepository,
    userRepository: container.userRepository,
    chroniclePreparationRepository: container.chroniclePreparationRepository,
    crawlerService: container.crawlerService,
    contentExtractorService: container.contentExtractorService,
    categorizerService: container.categorizerService,
    chmuService: container.chmuService,
    documentExtractorService: container.documentExtractorService,
    documentProcessorService: container.documentProcessorService,
    fileStorageService: container.fileStorageService,
    aiService: container.aiService,
  };

  const result = streamText({
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    model: registry.languageModel(modelId as any),
    system: systemPrompt,
    messages,
    tools: {
      fetchWikipediaEvents: createFetchWikipediaEventsTool(toolContext),
      fetchWeather: createFetchWeatherTool(toolContext),
      fetchElectionResults: createFetchElectionResultsTool(toolContext),
      analyzeCrawledData: createAnalyzeCrawledDataTool(toolContext),
      extractFromUrl: createExtractFromUrlTool(toolContext),
      saveKnowledgeItems: createSaveKnowledgeItemsTool(toolContext),
      getSectionCoverage: createGetSectionCoverageTool(toolContext),
    },
    stopWhen: stepCountIs(10),
    onFinish: async ({ response }) => {
      // Save chat history for restoration after refresh
      await container.chroniclePreparationRepository.update(prepId, {
        chatHistory: [...messages, ...response.messages],
      });
    },
  });

  // toUIMessageStreamResponse provides the stream format expected by useChat
  return result.toUIMessageStreamResponse({
    headers: { "X-Preparation-Id": prepId },
  });
}
