import { NextResponse } from "next/server";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { generateDraftSchema } from "@/application/validators/chronicle-entry";
import {
  executeChronicleGeneration,
  type ProgressEvent,
} from "@/application/use-cases/execute-chronicle-generation";

// Allow long-running generation (a whole chronicle can take many minutes)
export const maxDuration = 3600; // 1 hour

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!session.user.municipalityId) {
    return NextResponse.json(
      { error: "No municipality assigned" },
      { status: 403 },
    );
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
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const emit = (event: ProgressEvent) => {
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(event)}\n\n`),
        );
      };

      try {
        await executeChronicleGeneration(
          {
            chronicleEntryRepository: container.chronicleEntryRepository,
            knowledgeItemRepository: container.knowledgeItemRepository,
            municipalityRepository: container.municipalityRepository,
            aiGenerationRepository: container.aiGenerationRepository,
            chroniclePreparationRepository:
              container.chroniclePreparationRepository,
            municipalitySourceRepository:
              container.municipalitySourceRepository,
            userRepository: container.userRepository,
            aiService: container.aiService,
            chmuService: container.chmuService,
          },
          {
            municipalityId: session.user.municipalityId!,
            userId: session.user.id,
            ...parsed.data,
          },
          emit,
          request.signal,
        );
      } catch (error) {
        // AbortError = client disconnected — use case already cleaned up
        if (!(error instanceof DOMException && error.name === "AbortError")) {
          emit({
            error:
              error instanceof Error ? error.message : "Generování selhalo",
          });
        }
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
