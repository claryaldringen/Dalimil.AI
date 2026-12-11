import { NextResponse } from "next/server";
import { sessionUser } from "@/app/api/_lib/session";
import { stoppedMessageId } from "@/app/api/_lib/stopped-message";
import { stopSetupTurn } from "@/application/use-cases/run-setup-chat";

/**
 * The Stop button: ends Dalimil's answer in the user's new-chronicle
 * conversation. The turn keeps what it said so far; nothing running is fine
 * too. Answers what it did (`{ stopped }`, a `StopOutcome`).
 */
export async function POST(request: Request) {
  const user = await sessionUser();
  if (!user.ok) return user.response;
  const stopped = stopSetupTurn(user.userId, await stoppedMessageId(request));
  return NextResponse.json({ stopped });
}
