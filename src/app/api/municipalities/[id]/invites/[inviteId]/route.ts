import { NextResponse } from "next/server";
import { sessionMember } from "@/app/api/_lib/session";
import { getContainer } from "@/container";

/** Cancels an invitation of the municipality. */
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string; inviteId: string }> },
) {
  const { id, inviteId } = await params;
  const access = await sessionMember(id);
  if (!access.ok) return access.response;
  const invites = getContainer().inviteRepository;
  const invite = await invites.findById(inviteId);
  if (!invite || invite.municipalityId !== id) {
    return NextResponse.json({ error: "Pozvánka nenalezena" }, { status: 404 });
  }
  await invites.delete(inviteId);
  return NextResponse.json({ ok: true });
}
