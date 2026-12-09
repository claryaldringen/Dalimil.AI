import { NextResponse, after } from "next/server";
import { createUIMessageStreamResponse } from "ai";
import { z } from "zod";
import { sessionChronicle } from "@/app/api/_lib/session";
import { getContainer } from "@/container";
import {
  isChronicleTurnRunning,
  loadChronicleConversation,
  runChronicleChat,
} from "@/application/use-cases/run-chronicle-chat";
import { NotFoundError } from "@/domain/errors";
import { InvalidChatMessageError } from "@/application/chat/merge-incoming-message";
import { TurnInProgressError } from "@/application/chat/running-turns";
import type { ChronicleUIMessage } from "@/lib/chronicle-chat";

// Writing the whole chronicle runs inside a tool call and can take long.
export const maxDuration = 3600;

const bodySchema = z.object({
  message: z
    .object({
      id: z.string().min(1),
      role: z.enum(["user", "assistant"]),
      parts: z.array(z.unknown()).min(1),
    })
    .passthrough(),
});

/**
 * The stored conversation, to show messages written elsewhere, and whether
 * Dalimil is still answering (his reply is stored when he is done).
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const access = await sessionChronicle(id);
  if (!access.ok) return access.response;
  const messages = await loadChronicleConversation(getContainer(), id);
  return NextResponse.json({
    messages,
    turnRunning: isChronicleTurnRunning(id),
  });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const access = await sessionChronicle(id);
  if (!access.ok) return access.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Neplatný formát požadavku" },
      { status: 400 },
    );
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Chybí zpráva pro asistenta" },
      { status: 400 },
    );
  }

  try {
    const stream = await runChronicleChat(getContainer(), {
      entryId: id,
      userId: access.userId,
      message: parsed.data.message as unknown as ChronicleUIMessage,
      abortSignal: request.signal,
      // The website crawl starts now (Dalimil waits for its pages in the
      // same turn) and keeps the function alive after the response.
      scheduleBackground: (task) => {
        const running = task().catch((e) =>
          console.error("[chronicle chat] background work failed", e),
        );
        try {
          after(running);
        } catch {
          // Outside the request scope it simply runs on.
        }
      },
    });
    return createUIMessageStreamResponse({ stream });
  } catch (error) {
    if (error instanceof TurnInProgressError) {
      return NextResponse.json(
        {
          error:
            "Dalimil ještě odpovídá na předchozí zprávu. Počkejte, až ji dopíše.",
        },
        { status: 409 },
      );
    }
    if (error instanceof InvalidChatMessageError) {
      return NextResponse.json({ error: "Neplatná zpráva" }, { status: 400 });
    }
    if (error instanceof NotFoundError) {
      return NextResponse.json(
        { error: "Kronika nenalezena" },
        { status: 404 },
      );
    }
    throw error;
  }
}
