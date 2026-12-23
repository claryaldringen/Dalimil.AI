import { NextResponse } from "next/server";
import { createUIMessageStreamResponse } from "ai";
import { z } from "zod";
import { keepAlive } from "@/app/api/_lib/keep-alive";
import { sessionChronicle } from "@/app/api/_lib/session";
import { turnRunningResponse } from "@/app/api/_lib/turn-running";
import { getContainer } from "@/container";
import {
  isChronicleTurnRunning,
  loadChronicleConversation,
  runChronicleChat,
} from "@/application/use-cases/run-chronicle-chat";
import { NotFoundError } from "@/domain/errors";
import { InvalidChatMessageError } from "@/application/chat/merge-incoming-message";
import { TurnInProgressError } from "@/application/chat/running-turns";
import {
  canChat,
  chronicleAccess,
  paymentRequired,
} from "@/application/billing/chronicle-access";
import { markPaymentContinued } from "@/application/billing/purchase-chronicle";
import { hasTrigger } from "@/lib/chat-parts";
import {
  PAYMENT_REQUIRED_CODE,
  paymentRequiredText,
  type ChronicleUIMessage,
} from "@/lib/chronicle-chat";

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
  // Asked before loading the messages: a turn that ends in between has its
  // reply stored already, so it never looks broken off.
  const turnRunning = isChronicleTurnRunning(id);
  const messages = await loadChronicleConversation(getContainer(), id);
  return NextResponse.json({ messages, turnRunning });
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
    // Asked before the turn begins: a refused message starts no turn and is
    // not saved, and a turn already running finishes whatever it spends.
    const billing = await chronicleAccess(getContainer(), id);
    if (!canChat(billing)) {
      const payment = paymentRequired(billing);
      return NextResponse.json(
        {
          error: paymentRequiredText(payment),
          code: PAYMENT_REQUIRED_CODE,
          reason: payment.reason,
          priceHaler: payment.priceHaler,
        },
        { status: 402 },
      );
    }

    // The turn is not tied to this request: it runs on when the page
    // closes, and only the Stop button (`chat/stop`) ends it early.
    const turn = await runChronicleChat(getContainer(), {
      entryId: id,
      userId: access.userId,
      message: parsed.data.message as unknown as ChronicleUIMessage,
      // The website crawl starts now (Dalimil waits for its pages in the
      // same turn) and keeps the function alive after the response.
      scheduleBackground: (task) =>
        keepAlive(
          task().catch((e) =>
            console.error("[chronicle chat] background work failed", e),
          ),
        ),
      // The chat goes on after the payment: the purchase stops saying so,
      // once the trigger is taken (not when a page merely read it). Nothing
      // left to mark, or marking failing, does not stop the turn.
      onAccepted: async (message) => {
        if (!hasTrigger([message], "payment-received")) return;
        await markPaymentContinued(getContainer(), id).catch((e) =>
          console.error("[chronicle chat] could not mark the payment", e),
        );
      },
    });
    keepAlive(turn.done);
    return createUIMessageStreamResponse({ stream: turn.stream });
  } catch (error) {
    if (error instanceof TurnInProgressError) return turnRunningResponse();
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
