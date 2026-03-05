import { NextResponse } from "next/server";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { generateDraftSchema } from "@/application/validators/chronicle-entry";
import { prepareChronicleGeneration } from "@/application/use-cases/prepare-chronicle-generation";

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (session.user.role === "reader") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Neplatný formát požadavku" },
      { status: 400 },
    );
  }
  const parsed = generateDraftSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0].message },
      { status: 400 },
    );
  }

  const container = getContainer();

  try {
    const prepared = await prepareChronicleGeneration(
      {
        chronicleEntryRepository: container.chronicleEntryRepository,
        knowledgeItemRepository: container.knowledgeItemRepository,
        municipalityRepository: container.municipalityRepository,
      },
      {
        municipalityId: session.user.municipalityId,
        userId: session.user.id,
        ...parsed.data,
      },
    );

    // Stream the AI response as SSE
    const { textStream, finalResult } =
      container.aiService.streamDraftWithUsage(
        prepared.modelId,
        prepared.aiInput,
      );

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        // Send entryId as first event
        controller.enqueue(
          encoder.encode(
            `data: ${JSON.stringify({ entryId: prepared.entryId })}\n\n`,
          ),
        );

        // Stream text chunks
        for await (const chunk of textStream) {
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify({ text: chunk })}\n\n`),
          );
        }

        // Wait for final result with usage stats
        const result = await finalResult;

        // Save AI generation record
        await container.aiGenerationRepository.create({
          municipalityId: session.user!.municipalityId,
          chronicleEntryId: prepared.entryId,
          prompt: `Chronicle draft: ${parsed.data.year} ${parsed.data.period ?? ""}`,
          response: result.content,
          tokensUsed: result.tokensUsed,
          model: result.model,
          durationMs: result.durationMs,
          createdBy: session.user!.id,
        });

        // Update entry with full content
        await container.chronicleEntryRepository.update(prepared.entryId, {
          content: result.content,
        });

        // Link knowledge items
        await container.chronicleEntryRepository.linkKnowledgeItems(
          prepared.entryId,
          prepared.knowledgeItemIds,
        );

        // Send done event
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify({ done: true })}\n\n`),
        );

        controller.close();
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Generation failed" },
      { status: 500 },
    );
  }
}
