import { NextResponse } from "next/server";
import { sessionMember } from "@/app/api/_lib/session";
import { getContainer } from "@/container";
import { deleteUpload } from "@/application/use-cases/delete-upload";
import { NotFoundError, ValidationError } from "@/domain/errors";

/** Deletes an uploaded file with the materials read from it. */
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string; uploadId: string }> },
) {
  const { id, uploadId } = await params;
  const access = await sessionMember(id);
  if (!access.ok) return access.response;
  try {
    await deleteUpload(getContainer(), id, uploadId);
    return NextResponse.json({ ok: true });
  } catch (e) {
    if (e instanceof NotFoundError) {
      return NextResponse.json({ error: "Soubor nenalezen" }, { status: 404 });
    }
    if (e instanceof ValidationError) {
      return NextResponse.json({ error: e.message }, { status: 409 });
    }
    throw e;
  }
}
