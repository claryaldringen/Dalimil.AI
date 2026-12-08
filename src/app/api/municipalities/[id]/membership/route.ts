import { NextResponse } from "next/server";
import { sessionUser } from "@/app/api/_lib/session";
import { getContainer } from "@/container";
import { leaveMunicipality } from "@/application/use-cases/leave-municipality";
import { LastMemberError, NotFoundError } from "@/domain/errors";

/**
 * The signed-in user leaves the municipality. The last member's leaving
 * deletes it with everything under it when the body says they agreed
 * (`{ deleteIfLast: true }`); otherwise 409 says what would be deleted.
 */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const user = await sessionUser();
  if (!user.ok) return user.response;
  const body: unknown = await request.json().catch(() => null);
  const deleteIfLast =
    typeof body === "object" &&
    body !== null &&
    (body as { deleteIfLast?: unknown }).deleteIfLast === true;
  try {
    const result = await leaveMunicipality(getContainer(), user.userId, id, {
      deleteIfLast,
    });
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof LastMemberError) {
      return NextResponse.json(
        {
          error: "Jste v obci poslední, takže by se smazala.",
          lastMember: true,
          summary: e.summary,
        },
        { status: 409 },
      );
    }
    if (e instanceof NotFoundError) {
      return NextResponse.json({ error: "Obec nenalezena" }, { status: 404 });
    }
    throw e;
  }
}
