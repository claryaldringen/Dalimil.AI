import { NextResponse } from "next/server";
import { sessionUser } from "@/app/api/_lib/session";
import { getContainer } from "@/container";
import { acceptInvite } from "@/application/use-cases/accept-invite";
import { INVITE_NO_LONGER_VALID } from "@/lib/invites";

/** The signed-in user joins the municipality the invitation is for. */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  const user = await sessionUser();
  if (!user.ok) return user.response;
  const result = await acceptInvite(getContainer(), user.userId, token);
  if (!result.ok) {
    return NextResponse.json(
      { error: INVITE_NO_LONGER_VALID },
      { status: result.reason === "not-found" ? 404 : 410 },
    );
  }
  return NextResponse.json({ municipalityId: result.municipalityId });
}
