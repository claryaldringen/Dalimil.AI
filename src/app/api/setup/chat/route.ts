import { NextResponse } from "next/server";
import { createUIMessageStreamResponse } from "ai";
import { z } from "zod";
import { keepAlive } from "@/app/api/_lib/keep-alive";
import { sessionUser } from "@/app/api/_lib/session";
import { turnRunningResponse } from "@/app/api/_lib/turn-running";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { env } from "@/lib/env";
import { NotFoundError } from "@/domain/errors";
import {
  AiNotConfiguredError,
  SetupLimitError,
  isSetupTurnRunning,
  loadSetupConversation,
  runSetupChat,
  setupConversationMovedTo,
} from "@/application/use-cases/run-setup-chat";
import { InvalidChatMessageError } from "@/application/chat/merge-incoming-message";
import { TurnInProgressError } from "@/application/chat/running-turns";
import type { SetupUIMessage } from "@/lib/setup-chat";

// Confirming a new municipality or its website starts background work that
// keeps the function alive (context discovery, website crawl).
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

function limitMessage(): string {
  const base = "Rozhovor o nové kronice je příliš dlouhý.";
  return env.SUPPORT_EMAIL
    ? `${base} Napište prosím na ${env.SUPPORT_EMAIL}.`
    : `${base} Obraťte se prosím na správce aplikace.`;
}

/**
 * The stored conversation and whether Dalimil is still answering, for a page
 * that waits for his turn; `movedTo` is the chronicle that turn moved the
 * conversation into (created or opened), where the page goes next.
 */
export async function GET() {
  const user = await sessionUser();
  if (!user.ok) return user.response;
  // Asked before loading the messages: a turn that ends in between has its
  // reply stored already, so it never looks broken off.
  const turnRunning = isSetupTurnRunning(user.userId);
  const messages = await loadSetupConversation(getContainer(), user.userId);
  return NextResponse.json({
    messages,
    turnRunning,
    movedTo: turnRunning ? null : setupConversationMovedTo(user.userId),
  });
}

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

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
    // The turn is not tied to this request: it runs on when the page
    // closes, and only the Stop button (`chat/stop`) ends it early.
    const turn = await runSetupChat(getContainer(), {
      userId: session.user.id,
      message: parsed.data.message as unknown as SetupUIMessage,
      // Background work starts now and keeps the function alive after the
      // response: a callback for after the response would not run if the
      // response closed while the turn went on.
      scheduleBackground: (task) =>
        keepAlive(
          task().catch((e) =>
            console.error("[setup chat] background work failed", e),
          ),
        ),
    });
    keepAlive(turn.done);
    return createUIMessageStreamResponse({ stream: turn.stream });
  } catch (error) {
    if (error instanceof TurnInProgressError) return turnRunningResponse();
    if (error instanceof SetupLimitError) {
      return NextResponse.json({ error: limitMessage() }, { status: 429 });
    }
    if (error instanceof AiNotConfiguredError) {
      return NextResponse.json(
        {
          error:
            "AI zatím není nastavená. Obraťte se prosím na správce aplikace.",
        },
        { status: 503 },
      );
    }
    if (error instanceof InvalidChatMessageError) {
      return NextResponse.json({ error: "Neplatná zpráva" }, { status: 400 });
    }
    if (error instanceof NotFoundError) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    throw error;
  }
}
