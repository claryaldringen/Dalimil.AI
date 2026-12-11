import { sessionChronicle } from "@/app/api/_lib/session";
import { stopChronicleTurn } from "@/application/use-cases/run-chronicle-chat";

/**
 * The Stop button: ends Dalimil's answer in the chronicle's conversation.
 * The turn keeps what it said so far; nothing running is fine too.
 */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const access = await sessionChronicle(id);
  if (!access.ok) return access.response;
  stopChronicleTurn(id);
  return new Response(null, { status: 204 });
}
