import { NextResponse, after } from "next/server";
import { createUIMessageStreamResponse } from "ai";
import { z } from "zod";
import { auth } from "@/infrastructure/auth/auth";
import { getContainer } from "@/container";
import { env } from "@/lib/env";
import { NotFoundError } from "@/domain/errors";
import {
  AiNotConfiguredError,
  SetupClosedError,
  SetupLimitError,
  runSetupChat,
} from "@/application/use-cases/run-setup-chat";
import { InvalidChatMessageError } from "@/application/chat/merge-incoming-message";
import type { SetupUIMessage } from "@/lib/setup-chat";

// Creating the first chronicle starts a website crawl in `after`.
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
  const base = "Rozhovor o nastavení obce je příliš dlouhý.";
  return env.SUPPORT_EMAIL
    ? `${base} Napište prosím na ${env.SUPPORT_EMAIL}.`
    : `${base} Obraťte se prosím na správce aplikace.`;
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
    const stream = await runSetupChat(getContainer(), {
      userId: session.user.id,
      message: parsed.data.message as unknown as SetupUIMessage,
      abortSignal: request.signal,
      scheduleBackground: (task) => after(task),
    });
    return createUIMessageStreamResponse({ stream });
  } catch (error) {
    if (error instanceof SetupClosedError) {
      return NextResponse.json(
        { error: "Nastavení obce už je hotové." },
        { status: 409 },
      );
    }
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
