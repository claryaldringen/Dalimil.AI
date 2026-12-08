import { NextResponse } from "next/server";
import { createUIMessageStreamResponse } from "ai";
import { z } from "zod";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import {
  loadChronicleConversation,
  runChronicleChat,
} from "@/application/use-cases/run-chronicle-chat";
import { NotFoundError } from "@/domain/errors";
import { InvalidChatMessageError } from "@/application/chat/merge-incoming-message";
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

/** The stored conversation, to show messages written elsewhere. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await auth();
  if (!session?.user?.municipalityId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await params;
  const container = getContainer();
  const entry = await container.chronicleEntryRepository.findById(id);
  if (!entry || entry.municipalityId !== session.user.municipalityId) {
    return NextResponse.json({ error: "Kronika nenalezena" }, { status: 404 });
  }
  const messages = await loadChronicleConversation(container, id);
  return NextResponse.json({ messages });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await auth();
  if (!session?.user?.municipalityId) {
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

  const { id } = await params;
  try {
    const stream = await runChronicleChat(getContainer(), {
      entryId: id,
      municipalityId: session.user.municipalityId,
      userId: session.user.id,
      message: parsed.data.message as unknown as ChronicleUIMessage,
      abortSignal: request.signal,
    });
    return createUIMessageStreamResponse({ stream });
  } catch (error) {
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
