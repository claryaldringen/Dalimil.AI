import { NextResponse } from "next/server";
import { sessionChronicle } from "@/app/api/_lib/session";
import { stoppedMessageId } from "@/app/api/_lib/stopped-message";
import { stopChronicleTurn } from "@/application/use-cases/run-chronicle-chat";

/**
 * The Stop button: ends Dalimil's answer in the chronicle's conversation.
 * The turn keeps what it said so far; nothing running is fine too. Answers
 * what it did (`{ stopped }`, a `StopOutcome`).
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const access = await sessionChronicle(id);
  if (!access.ok) return access.response;
  const stopped = stopChronicleTurn(id, await stoppedMessageId(request));
  return NextResponse.json({ stopped });
}
