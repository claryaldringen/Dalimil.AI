import { sessionUser } from "@/app/api/_lib/session";
import { stopSetupTurn } from "@/application/use-cases/run-setup-chat";

/**
 * The Stop button: ends Dalimil's answer in the user's new-chronicle
 * conversation. The turn keeps what it said so far; nothing running is fine
 * too.
 */
export async function POST() {
  const user = await sessionUser();
  if (!user.ok) return user.response;
  stopSetupTurn(user.userId);
  return new Response(null, { status: 204 });
}
