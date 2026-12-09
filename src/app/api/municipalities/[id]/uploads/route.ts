import { NextResponse } from "next/server";
import { sessionMember } from "@/app/api/_lib/session";
import { getContainer } from "@/container";

/** The municipality's uploaded files, newest first, without their text. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const access = await sessionMember(id);
  if (!access.ok) return access.response;
  const uploads = await getContainer().uploadRepository.findByMunicipality(id);
  return NextResponse.json({
    uploads: uploads
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((u) => ({
        id: u.id,
        fileName: u.fileName,
        status: u.status,
        processingStep: u.processingStep,
        itemsCreated: u.itemsCreated,
        documentType: u.documentType,
        errorMessage: u.errorMessage,
        createdAt: u.createdAt,
      })),
  });
}
