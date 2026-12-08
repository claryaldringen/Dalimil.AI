import { NextResponse } from "next/server";
import { sessionMember } from "@/app/api/_lib/session";
import { getContainer } from "@/container";

/**
 * Removes another person from the municipality. Only the membership goes:
 * the account belongs to its owner and may be in other municipalities.
 */
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string; userId: string }> },
) {
  const { id, userId } = await params;
  const access = await sessionMember(id);
  if (!access.ok) return access.response;
  if (userId === access.userId) {
    return NextResponse.json(
      { error: "Sami sebe odeberete tlačítkem Opustit obec." },
      { status: 400 },
    );
  }
  const members = getContainer().municipalityMemberRepository;
  if (!(await members.isMember(userId, id))) {
    return NextResponse.json({ error: "Člověk nenalezen" }, { status: 404 });
  }
  await members.remove(userId, id);
  return NextResponse.json({ ok: true });
}
