import { NextResponse } from "next/server";
import { sessionUser } from "@/app/api/_lib/session";
import { getContainer } from "@/container";
import { leaveMunicipality } from "@/application/use-cases/leave-municipality";
import { NotFoundError } from "@/domain/errors";

/**
 * The signed-in user leaves the municipality; the last member's leaving
 * deletes it with everything under it.
 */
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const user = await sessionUser();
  if (!user.ok) return user.response;
  try {
    const result = await leaveMunicipality(getContainer(), user.userId, id);
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof NotFoundError) {
      return NextResponse.json({ error: "Obec nenalezena" }, { status: 404 });
    }
    throw e;
  }
}
